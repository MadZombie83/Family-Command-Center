import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {transformSync} from 'esbuild';
function fixture(bridge:Record<string,unknown>|null,browser=true){
 const timers=new Map<number,()=>void>(),cancelled=new Set<number>();let timerId=0,requests=0,posts=0;
 class BrowserNotification {static permission='default';static requestPermission(){requests++;return Promise.resolve('granted');}constructor(){posts++;}}
 const window:any={FCCAndroid:bridge,setTimeout:(fn:()=>void)=>{timers.set(++timerId,fn);return timerId;},clearTimeout:(id:number)=>cancelled.add(id),dispatchEvent:()=>true};
 if(browser)window.Notification=BrowserNotification;
 const nativeModule={exports:{}};
 const nativeJs=transformSync(readFileSync('web/src/lib/native.ts','utf8'),{loader:'ts',format:'cjs',target:'es2022'}).code;
 runInNewContext(nativeJs,{module:nativeModule,exports:nativeModule.exports,window});
 const module={exports:{}};
 const js=transformSync(readFileSync('web/src/lib/notifications.ts','utf8'),{loader:'ts',format:'cjs',target:'es2022'}).code;
 runInNewContext(js,{module,exports:module.exports,require:()=>nativeModule.exports,window,Notification:BrowserNotification,Event});
 const exports:any=module.exports;
 return {api:exports,window,timers,cancelled,BrowserNotification,get browserRequests(){return requests;},get browserPosts(){return posts;}};
}

test('older Android APKs never fall back to an unsupported WebView notification API',async()=>{
 const f=fixture({changeServer(){}});assert.equal(f.api.notificationsSupported(),false);assert.equal(f.api.notificationPermission(),'unsupported');assert.equal(await f.api.requestNotifications(),'unsupported');assert.equal(f.api.showNotification('Test','Hello'),false);assert.equal(f.browserRequests,0);assert.equal(f.browserPosts,0);
});

test('Android permission requests are shared and old timeout callbacks cannot finish a later request',async()=>{
 let state='default',requests=0;
 const f=fixture({changeServer(){},notificationPermission:()=>state,requestNotifyPermission:()=>{requests++;},showNotification:()=>true});
 const first=f.api.requestNotifications();assert.equal(first,f.api.requestNotifications());assert.equal(requests,1);
 const oldTimeout=f.timers.get(1)!;state='denied';f.window.fccNotifyPermission(state);assert.equal(await first,'denied');assert.ok(f.cancelled.has(1));
 const second=f.api.requestNotifications();let settled=false;second.then(()=>{settled=true;});oldTimeout();await Promise.resolve();assert.equal(settled,false);
 state='granted';f.window.fccNotifyPermission(state);assert.equal(await second,'granted');assert.equal(requests,2);assert.ok(f.cancelled.has(2));assert.equal(f.window.fccNotifyPermission,undefined);
});

test('native refusal or bridge exceptions are reported and blocked permissions do not attempt delivery',async()=>{
 let state='granted',posts=0,settings=0;
 const f=fixture({changeServer(){},notificationPermission:()=>state,requestNotifyPermission(){},showNotification(){posts++;return false;},openNotificationSettings(){settings++;}});
 assert.equal(await f.api.requestNotifications(),'granted');assert.equal(f.api.showNotification('Test','Hello'),false);assert.equal(posts,1);
 state='denied';assert.equal(f.api.showNotification('Test','Hello'),false);assert.equal(posts,1);assert.equal(f.api.openNotificationSettings(),true);assert.equal(settings,1);
 f.window.FCCAndroid.requestNotifyPermission=()=>{throw new Error('bridge failed');};assert.equal(await f.api.requestNotifications(),'unsupported');
});

test('desktop browser permission and notification behavior remains supported',async()=>{
 const f=fixture(null);assert.equal(f.api.notificationsSupported(),true);assert.equal(await f.api.requestNotifications(),'granted');assert.equal(f.browserRequests,1);
 f.BrowserNotification.permission='granted';assert.equal(f.api.showNotification('Test','Hello'),true);assert.equal(f.browserPosts,1);assert.equal(f.api.openNotificationSettings(),false);
 f.BrowserNotification.requestPermission=()=>Promise.reject(new Error('unsupported'));assert.equal(await f.api.requestNotifications(),'unsupported');
});

import {useEffect,useState} from 'react';
import {androidBridge} from '../lib/native.js';
import {notificationPermission,notificationsSupported,openNotificationSettings,requestNotifications,showNotification,type NotifyPermission} from '../lib/notifications.js';
import {pushSupported,sendPushTest,syncPushSubscription,type PushState} from '../lib/push.js';
import {timeAgo} from '../lib/format.js';
import {useApp,useResource} from '../lib/store.js';
import {Icon} from './Icon.js';

interface SubscriptionList {
  subscriptions: {id:string;label:string;current:boolean;createdAt:string;lastSuccessAt:string|null;failureCount:number}[];
}

export function DeviceNotifications(){
  const {notify,me}=useApp();
  const [permission,setPermission]=useState<NotifyPermission>(notificationPermission);
  const [push,setPush]=useState<PushState|null>(null);
  const [busy,setBusy]=useState(false);
  const android=!!androidBridge();
  const {data:subData,refresh:refreshSubscriptions}=useResource<SubscriptionList>(
    !android&&me?'/api/push/subscriptions':null,
    [me?.id],
    {cache:false,scopes:[]},
  );
  useEffect(()=>{
    const refresh=()=>setPermission(notificationPermission());
    window.addEventListener('focus',refresh);
    window.addEventListener('fcc:notification-permission',refresh);
    document.addEventListener('visibilitychange',refresh);
    return()=>{window.removeEventListener('focus',refresh);window.removeEventListener('fcc:notification-permission',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[]);
  useEffect(()=>{
    if(android||permission!=='granted'||!pushSupported())return;
    let active=true;
    void syncPushSubscription().then(state=>{
      if(active)setPush(state);
      void refreshSubscriptions();
    });
    return()=>{active=false;};
  },[android,permission]);
  async function enable(){
    if(busy)return;
    if(!notificationsSupported()){
      notify(android?'Install the current FCC Android APK to enable native notifications. Updating the server alone does not update the Android app.':'This browser does not support device notifications. In-app reminders still work.','error');
      return;
    }
    if(android&&permission==='denied'&&openNotificationSettings())return;
    setBusy(true);
    try{
      const result=await requestNotifications();setPermission(result);
      if(result!=='granted'){
        notify(result==='denied'?'Notifications are blocked. Allow FCC notifications in your device settings.':'Notifications were not enabled. You can try again.','error');return;
      }
      if(!android){
        // Closed-app push needs a service worker and a browser push service.
        const state=await syncPushSubscription();setPush(state);
        void refreshSubscriptions();
        if(state.subscribed){
          let sent=0;
          try{sent=await sendPushTest();}catch{sent=0;}
          if(sent>0){
            notify('Push test sent. It can arrive while FCC is closed.','success');
            return;
          }
        }
      }
      // Test this device directly, independently of household permissions,
      // server streams and the first-load notification history filter.
      const accepted=showNotification('Family Command Center','This is your FCC notification test.');
      setPermission(notificationPermission());
      notify(accepted?'Test alert sent to this device. Check the notification shade.':'This device did not accept the alert. Check its notification settings. ',accepted?'success':'error');
    }catch{notify('The notification request failed. Try again or check device settings.','error');}
    finally{setBusy(false);}
  }
  const pushOff=!android&&permission==='granted'&&push!==null&&!push.subscribed;
  const pushNote=android||permission!=='granted'?''
    :push===null?' Checking closed-app push…'
    :push.subscribed?' Closed-app push is on for this browser (encrypted relay; no FCC cloud account).'
    :' Closed-app push is off for this device. Press the button to turn it on again.';
  const description=permission==='granted'?('Notifications are allowed. Send a test alert.'+pushNote)
    :permission==='denied'?(android?'Blocked in Android notification settings. Allow FCC and its Household updates category.':'Blocked by this browser. Allow notifications in its site settings.')
    :permission==='unsupported'?(android?'This Android APK needs updating for notifications.':'This browser has no notification support; in-app reminders still appear.')
    :'Allow alerts for chores, bills and events. Android will ask for permission when needed.';
  const buttonLabel=busy?'Waiting for permission…'
    :permission==='granted'&&!android&&push&&!push.subscribed?'Turn on closed-app push'
    :permission==='granted'?'Test alert'
    :android&&permission==='denied'?'Open Android settings'
    :android&&permission==='unsupported'?'Check app version'
    :'Enable';
  const subscriptions=subData?.subscriptions??[];
  return <div className="setting-block" role="group" aria-label="Device notifications" data-push-state={pushOff?'off':push?.subscribed?'on':undefined}>
    <div className="setting-row">
      <div className="setting-row__text">
        <div className="setting-row__title">Notifications</div>
        <div className="setting-row__desc">{description}{android?' Alerts arrive while FCC is open.':''}</div>
      </div>
      <div className="setting-row__control">
        <button className="btn btn--sm" disabled={busy} onClick={()=>void enable()} data-focusable>{buttonLabel}</button>
      </div>
    </div>
    {pushOff?<div className="banner banner--warn" role="status" style={{marginTop:8}}>
      <Icon name="alert" size={15}/>
      <span><strong>Closed-app push is off for this device.</strong> {push?.supported?'Press Turn on closed-app push above.':'This browser needs HTTPS and Web Push. Alerts arrive only while FCC is open.'}</span>
    </div>:null}
    {!android&&subscriptions.length>0?<div style={{marginTop:12}}>
      <div className="section-title">Subscribed devices</div>
      <ul className="app-link-list" aria-label="Subscribed devices">
        {subscriptions.map(subscription=><li key={subscription.id} className="app-link">
          <div style={{minWidth:0}}>
            <strong>{subscription.label}</strong>{' '}
            {subscription.current?<span className="pill pill--done">This device</span>:null}
            <div className="muted" style={{fontSize:12}}>
              {subscription.lastSuccessAt?`Last alert delivered ${timeAgo(subscription.lastSuccessAt)}`:'No alert delivered yet'}
              {subscription.failureCount>0?` · ${subscription.failureCount} recent failure${subscription.failureCount===1?'':'s'}`:''}
            </div>
          </div>
        </li>)}
      </ul>
    </div>:null}
  </div>;
}

import {useEffect,useState} from 'react';
import {androidBridge} from '../lib/native.js';
import {notificationPermission,notificationsSupported,openNotificationSettings,requestNotifications,showNotification,type NotifyPermission} from '../lib/notifications.js';
import {pushSupported,sendPushTest,syncPushSubscription,type PushState} from '../lib/push.js';
import {useApp} from '../lib/store.js';

export function DeviceNotifications(){
  const {notify}=useApp();
  const [permission,setPermission]=useState<NotifyPermission>(notificationPermission);
  const [push,setPush]=useState<PushState|null>(null);
  const [busy,setBusy]=useState(false);
  const android=!!androidBridge();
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
    void syncPushSubscription().then(state=>{if(active)setPush(state);});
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
  const pushNote=android||permission!=='granted'?''
    :push===null?''
    :push.subscribed?' Closed-app push is on for this browser (encrypted relay; no FCC cloud account).'
    :push.supported?' Closed-app push is not set up yet; press Enable again.'
    :' Closed-app push needs HTTPS and Web Push; alerts arrive while FCC is open.';
  const description=permission==='granted'?('Notifications are allowed. Send a test alert.'+pushNote)
    :permission==='denied'?(android?'Blocked in Android notification settings. Allow FCC and its Household updates category.':'Blocked by this browser. Allow notifications in its site settings.')
    :permission==='unsupported'?(android?'This Android APK needs updating for notifications.':'This browser has no notification support; in-app reminders still appear.')
    :'Allow alerts for chores, bills and events. Android will ask for permission when needed.';
  return <div className="setting-row" role="group" aria-label="Device notifications"><div className="setting-row__text"><div className="setting-row__title">Notifications</div><div className="setting-row__desc">{description}{android?' Alerts arrive while FCC is open.':''}</div></div><div className="setting-row__control"><button className="btn btn--sm" disabled={busy} onClick={()=>void enable()} data-focusable>{busy?'Waiting for permission…':permission==='granted'?'Test alert':android&&permission==='denied'?'Open Android settings':android&&permission==='unsupported'?'Check app version':'Enable'}</button></div></div>;
}

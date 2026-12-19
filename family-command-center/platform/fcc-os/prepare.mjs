#!/usr/bin/env node
/** Generate an image overlay. Never installs services into the development host. */
import {cp,mkdir,writeFile,readFile,lstat,readdir,symlink,chmod} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {stageLicenseMaterials} from './licensing/materials.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
export async function prepare(root,payload,{role='standalone',licenseBundle}={}){
  root=path.resolve(root);payload=path.resolve(payload);
  if(root==='/'||root===path.parse(root).root||root===payload||!['standalone','server','display'].includes(role))throw new Error('Choose a separate empty staging directory and valid role.');
  try{const info=await lstat(root);if(info.isSymbolicLink()||(await readdir(root)).length)throw new Error('The staging directory must be empty and must not be a symlink.');}catch(error){if(error.code!=='ENOENT')throw error;}
  for(const file of ['node','dist/server/index.js','dist/web/index.html','package.json'])await lstat(path.join(payload,file));
  const put=async(name,data,mode=0o644)=>{const target=path.join(root,name);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,data,{mode});};
  await mkdir(root,{recursive:true});
  const licenseDirectory=path.join(root,'usr/share/doc/fcc-os/licensing');
  await stageLicenseMaterials(licenseDirectory,{bundle:licenseBundle,payload});
  await cp(payload,path.join(root,'opt/fcc'),{recursive:true,filter:source=>{
    const relative=path.relative(payload,source).split(path.sep).join('/');
    return !['data','.env','.git','.temp','release','reelcipe'].includes(relative.split('/')[0])&&relative!=='config/fcc.config.json';
  }});
  // Preserve matching runtime notices even when reusing an older payload.
  await cp(path.join(licenseDirectory,'licenses/supplemental-for-next-build/opt/fcc/docs/licenses'),path.join(root,'opt/fcc/docs/licenses'),{recursive:true});
  await cp(path.join(licenseDirectory,'FCC-LICENSE.txt'),path.join(root,'opt/fcc/LICENSE.txt'));
  for(const name of ['ARTWORK_PROVENANCE.md','ARTWORK_USE_NOTICE.md'])await cp(path.join(licenseDirectory,name),path.join(root,'opt/fcc/docs',name));
  await cp(path.join(here,'bin'),path.join(root,'usr/lib/fcc-os/bin'),{recursive:true});
  for(const name of await readdir(path.join(root,'usr/lib/fcc-os/bin')))await chmod(path.join(root,'usr/lib/fcc-os/bin',name),0o755);
  await cp(path.join(here,'systemd'),path.join(root,'etc/systemd/system'),{recursive:true});
  await put('etc/fcc-os/platform.json',await readFile(path.join(here,'platform.json')));
  await put('etc/polkit-1/rules.d/50-fcc-os-power.rules',await readFile(path.join(here,'polkit/50-fcc-os-power.rules')));
  await put('etc/fcc-os/defaults.json',JSON.stringify({role}));
  await put('etc/hostname','fcc-os\n');
  await put('etc/hosts','127.0.0.1 localhost\n127.0.1.1 fcc-os\n::1 localhost ip6-localhost ip6-loopback\n');
  if(role!=='display')await put('etc/avahi/services/fcc.service','<?xml version="1.0"?><!DOCTYPE service-group SYSTEM "avahi-service.dtd"><service-group><name replace-wildcards="yes">FCC on %h</name><service><type>_fcc._tcp</type><port>8123</port><txt-record>path=/</txt-record></service></service-group>');
  await put('etc/fcc-os/sway.conf','xwayland disable\ndefault_border none\nfocus_follows_mouse no\noutput * bg #13202c solid_color\nfor_window [app_id="chromium"] fullscreen enable\nexec /usr/lib/fcc-os/bin/browser-session.sh\n');
  await put('etc/sysusers.d/fcc-os.conf','u fcc-server 980 "FCC household server" /var/lib/fcc /usr/sbin/nologin\nu fcc-kiosk 981 "FCC touchscreen" /var/lib/fcc-os/kiosk /usr/sbin/nologin\n');
  for(const name of ['var/lib/fcc','var/lib/fcc/backups','var/lib/fcc-os/kiosk','etc/NetworkManager/system-connections','var/lib/NetworkManager','var/lib/bluetooth'])await mkdir(path.join(root,name),{recursive:true,mode:0o700});
  await put('etc/tmpfiles.d/fcc-os.conf','d /var/lib/fcc 0700 fcc-server fcc-server -\nd /var/lib/fcc/backups 0700 fcc-server fcc-server -\nd /var/lib/fcc-os 0755 root root -\nd /var/lib/fcc-os/kiosk 0700 fcc-kiosk fcc-kiosk -\nd /var/lib/fcc-os/log 0750 fcc-kiosk fcc-kiosk -\nd /run/fcc-os 0755 root root -\n');
  await put('etc/systemd/journald.conf.d/fcc-os.conf','[Journal]\nStorage=volatile\nRuntimeMaxUse=32M\nRuntimeMaxFileSize=8M\nMaxRetentionSec=1day\n');
  await put('etc/chromium/policies/managed/fcc-os.json',JSON.stringify({BrowserSignin:0,SyncDisabled:true,PasswordManagerEnabled:false,DeveloperToolsAvailability:2,DefaultBrowserSettingEnabled:false,...role==='display'?{}:{URLBlocklist:['*'],URLAllowlist:['http://127.0.0.1:8123','http://127.0.0.1:8125']}}));
  await put('etc/NetworkManager/conf.d/fcc-os.conf','[main]\nplugins=keyfile\n[device]\nwifi.scan-rand-mac-address=yes\n');
  await put('etc/nftables.conf','#!/usr/sbin/nft -f\nflush ruleset\ntable inet fcc_os {\n chain input { type filter hook input priority 0; policy drop;\n iif lo accept\n ct state established,related accept\n ip protocol icmp accept\n ip6 nexthdr ipv6-icmp accept\n udp sport 67 udp dport 68 accept\n udp sport 547 udp dport 546 accept\n udp dport 5353 accept\n tcp dport 8123 accept\n }\n chain forward { type filter hook forward priority 0; policy drop; }\n chain output { type filter hook output priority 0; policy accept; }\n}\n');
  const link=async(name,to)=>{const target=path.join(root,name);await mkdir(path.dirname(target),{recursive:true});await symlink(to,target);};
  for(const name of ['fcc-os-storage','fcc-os-server','fcc-os-shell','fcc-os-kiosk','fcc-os-log','fcc-os-installer'])await link('etc/systemd/system/multi-user.target.wants/'+name+'.service','../'+name+'.service');
  // No desktop, shared live-user sudo access, auto-mounted internal disks or SSH.
  for(const name of ['live-config.service','ssh.service','sshd.service','display-manager.service','udisks2.service','networking.service','cups.service','cups.socket','cups.path','apt-daily.timer','apt-daily-upgrade.timer','sleep.target','suspend.target','hibernate.target','hybrid-sleep.target'])await link('etc/systemd/system/'+name,'/dev/null');
  return {root,role,application:JSON.parse(await readFile(path.join(payload,'package.json'),'utf8')).version};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2),flag=name=>args[args.indexOf(name)+1];
  if(!args.includes('--root')||!args.includes('--payload'))throw new Error('Usage: node prepare.mjs --root EMPTY_DIRECTORY --payload FCC_PACKAGE_DIRECTORY [--role standalone|server|display]');
  console.log(JSON.stringify(await prepare(flag('--root'),flag('--payload'),{role:args.includes('--role')?flag('--role'):'standalone'})));
}

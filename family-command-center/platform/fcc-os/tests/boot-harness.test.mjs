import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {copyFileSync,existsSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {MENU_ENTRIES,artworkGrid,artworkMatch,artworkSignature,assertMenuReferenceArtwork,assertNoPendingWal,boot,databaseInside,databaseReport,extractDatabase,fileSha256,gridDifference,harnessIdentity,isMenuLike,kioskPainted,menuDownCount,parseOptions,persistenceDeviceArgs,prepareRecoveryMedia,readPpm,refusalNoticeShown,selectedMenuEntry,stripAnsi,unchangedHousehold,waitForNoStartup} from './boot-harness.mjs';

const expected='0'.repeat(64);

test('boot harness chooses exact menu entries and rejects unsafe combinations',()=>{
  assert.equal(menuDownCount('persistent'),0);
  assert.equal(menuDownCount('temporary'),1);
  assert.equal(menuDownCount('recovery'),2);
  assert.throws(()=>menuDownCount('installed'),/Unsupported/);
  assert.equal(parseOptions(['--firmware','bios','--mode','persistent','--iso','candidate.iso','--persistence-image','persistence.dat','--output','boot-output','--expect-db-sha256',expected]).mode,'persistent');
  assert.throws(()=>parseOptions(['--firmware','bios','--mode','persistent','--iso','candidate.iso','--output','boot-output','--expect-db-sha256',expected]),/requires --persistence-image/);
  assert.throws(()=>parseOptions(['--firmware','bios','--mode','persistent','--iso','candidate.iso','--persistence-image','persistence.dat','--output','boot-output']),/requires --expect-db-sha256/);
  assert.throws(()=>parseOptions(['--firmware','uefi','--mode','temporary','--iso','candidate.iso','--output','boot-output','--expect-db-sha256',expected]),/no persistent database/);
  assert.throws(()=>parseOptions(['--firmware','bios','--mode','persistent','--iso','candidate.iso','--persistence-image','persistence.dat','--output','boot-output','--expect-db-sha256','not-a-hash']),/64-character/);
  assert.equal(parseOptions(['--firmware','uefi','--mode','recovery','--iso','candidate.iso','--output','boot-output']).mode,'recovery');
});

test('the refusal window is explicit, bounded and defaulted',()=>{
  const base=['--firmware','uefi','--mode','persistent','--iso','candidate.iso','--output','boot-output','--expect-startup-refusal'];
  assert.equal(parseOptions(base).refusalSettleMs,30000);
  assert.equal(parseOptions([...base,'--refusal-settle-ms','120000']).refusalSettleMs,120000);
  assert.throws(()=>parseOptions([...base,'--refusal-settle-ms','1000']),/5000 to 300000/);
  assert.throws(()=>parseOptions([...base,'--refusal-settle-ms','not-a-number']),/5000 to 300000/);
  assert.throws(()=>parseOptions(['--firmware','uefi','--mode','recovery','--iso','candidate.iso','--output','boot-output','--expect-startup-refusal']),/use --mode recovery/);
  assert.throws(()=>parseOptions(['--firmware','uefi','--mode','recovery','--iso','candidate.iso','--output','boot-output','--expect-db-sha256',expected]),/Recovery mode has no database/);
});

test('a blank kiosk frame fails while a painted page passes',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'fcc-kiosk-ppm-test-'));
  const frame=(name,fill)=>{const width=64,height=64,header=Buffer.from(`P6\n${width} ${height}\n255\n`),pixels=Buffer.alloc(width*height*3);fill(pixels,width);writeFileSync(path.join(directory,name),Buffer.concat([header,pixels]));};
  frame('blank.ppm',(pixels)=>pixels.fill(255));
  frame('page.ppm',(pixels,width)=>{for(let y=0;y<64;y++)for(let x=0;x<64;x++){const i=(y*width+x)*3;pixels[i]=x<32?19:238;pixels[i+1]=x<32?32:247;pixels[i+2]=x<32?44:245;}});
  assert.equal(kioskPainted(readPpm(path.join(directory,'blank.ppm'))),false);
  assert.equal(kioskPainted(readPpm(path.join(directory,'page.ppm'))),true);
  await rm(directory,{recursive:true,force:true});
});

test('the refusal screen must name the missing volume and Temporary live mode',()=>{
  // Lines as tesseract read them from the kiosk startup page.
  const notice='Storage needs attention\nNo fcc-persistence volume was found, so FCC has not started and\nyour saved household was not replaced. Reboot and choose\n"Temporary live mode" at the boot menu to run without saving.';
  assert.equal(refusalNoticeShown(notice),true);
  // The earlier generic wording is not an explanation of this refusal.
  assert.equal(refusalNoticeShown('Storage needs attention\nPersistent household storage was not mounted. FCC has not started; your saved household was not replaced.'),false);
  assert.equal(refusalNoticeShown('The screen is still the FCC OS splash'),false);
  assert.equal(refusalNoticeShown(''),false);
  // OCR breaks at the hyphen in a narrow text column.
  assert.equal(refusalNoticeShown('No fcc-\npersistence volume was found, so FCC has not\nstarted and choose "Temporary\nlive mode".'),true);
  // Two of the three phrases, far apart, are not the notice.
  assert.equal(refusalNoticeShown('The fcc-persistence volume was found useful. Temporary live mode is in the boot menu.'),false);
});

test('the persistence image can be attached as a non-removable Ventoy-style disk',()=>{
  const base=['--firmware','uefi','--mode','persistent','--iso','candidate.iso','--output','boot-output','--persistence-image','persist.dat','--expect-db-sha256',expected];
  assert.equal(parseOptions(base).persistenceBus,'usb');
  assert.equal(parseOptions([...base,'--persistence-bus','virtio']).persistenceBus,'virtio');
  assert.throws(()=>parseOptions([...base,'--persistence-bus','scsi']),/usb or virtio/);
  assert.throws(()=>parseOptions(['--firmware','uefi','--mode','temporary','--iso','candidate.iso','--output','boot-output','--persistence-bus','virtio']),/only describes how a persistent image is attached/);
  // The attachment must be a non-removable disk for virtio and a removable
  // stick-style device for usb; the labels 'persist' keep them distinguishable.
  const virtio=persistenceDeviceArgs('virtio','/tmp/persist.dat');
  assert.equal(virtio.includes('virtio-blk-pci,drive=persist'),true);
  assert.equal(virtio.some(value=>value.startsWith('usb-storage')),false);
  const usb=persistenceDeviceArgs('usb','/tmp/persist.dat');
  assert.equal(usb.some(value=>value.startsWith('usb-storage,drive=persist,removable=on')),true);
  assert.equal(usb.some(value=>value.startsWith('virtio-blk-pci')),false);
});

test('the shipped Ventoy example selects the backend without a prompt',async()=>{
  const config=JSON.parse(await readFile(new URL('../live/ventoy.json.example',import.meta.url),'utf8'));
  const entry=config.persistence?.[0];
  assert.ok(entry,'the example has no persistence entry');
  assert.match(entry.image,/\.iso$/);
  const backend=Array.isArray(entry.backend)?entry.backend:[entry.backend];
  assert.equal(backend.length,1);
  assert.match(backend[0],/fcc-persistence\.dat$/);
  assert.equal(entry.autosel,1);
  // A timeout keeps Ventoy's persistence prompt on screen with a countdown.
  assert.equal('timeout' in entry,false);
});

test('the persistent entry finds a Ventoy device-map disk by label',async()=>{
  const source=await readFile(new URL('../live/remaster.mjs',import.meta.url),'utf8');
  // A media filter would skip /dev/dm-*, which is how Ventoy exports the data file.
  assert.doesNotMatch(source,/persistence-media\s*=/, 'the boot options must not restrict persistence media');
  // Enabling persistence from the shared options would also make Temporary persistent.
  const common=source.split('\n').find(line=>line.startsWith("const common='"));
  assert.ok(common,'the shared boot options are missing');
  assert.doesNotMatch(common,/persistence/,'persistence belongs on the persistent entry, not the shared options');
  const entry=source.split('\n').find(line=>line.includes("['Persistent live mode'"));
  assert.ok(entry,'Persistent live mode entry is missing');
  const args=entry.slice(entry.indexOf('`')+1,entry.lastIndexOf('`')).split(' ');
  for(const token of ['persistence','persistence-label=fcc-persistence','persistence-storage=filesystem','fcc.mode=persistent']){
    assert.ok(args.includes(token),`the persistent entry is missing ${token}`);
  }
  const conf=await readFile(new URL('../live/persistence.conf',import.meta.url),'utf8');
  const paths=conf.trim().split('\n');
  assert.equal(paths.length,5);
  for(const path of paths)assert.ok(path.startsWith('/'),`${path} is not an absolute path`);
});

test('refusal evidence strips GRUB escapes and names the selected entry',async()=>{
  const ansi="\u001b[2J\u001b[005;003H*Persistent live mode\u001b[006;003H Temporary live mode - local changes are not saved\r\n\u001b[005;003H Persistent live mode\u001b[006;003H*Temporary live mode - local changes are not saved\r\nfcc-os login: ";
  const readable=stripAnsi(ansi);
  assert.equal(readable.includes('\u001b'),false);
  assert.equal(selectedMenuEntry(ansi),MENU_ENTRIES.temporary);
  assert.equal(selectedMenuEntry('fcc-os login: '),null);
  const source=await readFile(new URL('../live/remaster.mjs',import.meta.url),'utf8');
  for(const title of Object.values(MENU_ENTRIES))assert.equal(source.includes(`'${title}'`),true);
  assert.throws(()=>parseOptions(['--firmware','bios','--mode','persistent','--iso','candidate.iso','--persistence-image','persistence.dat','--output','/dev/sdb','--expect-db-sha256',expected]),/regular output/);
});

test('the boot menu paints the FCC splash and keeps the serial menu',async()=>{
  const live=new URL('../live/',import.meta.url);
  const source=await readFile(new URL('remaster.mjs',live),'utf8');
  assert.equal(source.includes('terminal_output gfxterm console'),true);
  assert.equal(source.includes('loadfont /boot/grub/fcc-menu.pf2'),true);
  assert.equal(source.includes('loadfont $prefix/unicode.pf2'),true);
  assert.equal(source.includes("'/boot/grub/fcc-menu.pf2'"),true);
  assert.equal((await readFile(new URL('boot/grub-menu.pf2',live))).length>50000,true);
  assert.equal(source.includes('background_image /boot/grub/splash.png'),true);
  assert.equal(source.includes("'/boot/grub/splash.png'"),true);
  assert.equal(source.includes("'/isolinux/splash.png'"),true);
  assert.equal(source.includes('menu vshift 1'),true);
  assert.equal(source.includes('menu tabmsgrow 28'),true);
  assert.equal(source.includes('set gfxmode=1920x1080'),true);
  // Size floors rather than hashes: Debian's stock splashes are 83 kB and 58 kB,
  // and PNG bytes vary between zlib builds even for identical pixels.
  for(const [name,width,height,minimum] of [
    ['boot/grub-splash.png',1672,941,500000],
    ['boot/isolinux-splash.png',640,480,120000],
  ]){
    const png=await readFile(new URL(name,live));
    assert.equal(png.subarray(1,4).toString(),'PNG');
    assert.equal(png.readUInt32BE(16),width);
    assert.equal(png.readUInt32BE(20),height);
    assert.equal(png.length>minimum,true,`${name} is too small to be the artwork: run platform/fcc-os/live/make-splash.py`);
  }
});

test('the OS boot keeps the FCC artwork on screen with plymouth',async()=>{
  const live=new URL('../live/',import.meta.url);
  const remaster=await readFile(new URL('remaster.mjs',live),'utf8');
  assert.equal(remaster.includes('splash plymouth.ignore-serial-consoles'),true);
  assert.equal(remaster.includes("'/live/initrd.img'"),true);
  assert.equal(remaster.includes('NEW_INITRD'),true);
  const packages=await readFile(new URL('packages.list',live),'utf8');
  assert.equal(/^plymouth$/m.test(packages),true);
  const theme=await readFile(new URL('plymouth/fcc/fcc.plymouth',live),'utf8');
  assert.equal(theme.includes('ModuleName=script'),true);
  assert.equal(theme.includes('/usr/share/plymouth/themes/fcc/fcc.script'),true);
  const script=await readFile(new URL('plymouth/fcc/fcc.script',live),'utf8');
  assert.equal(script.includes('.Scale('),true);
  assert.equal(script.includes('Plymouth.SetRefreshFunction'),true);
  assert.equal(script.includes('Window.SetBackgroundTopColor'),true);
  const png=await readFile(new URL('plymouth/fcc/splash.png',live));
  assert.equal(png.subarray(1,4).toString(),'PNG');
  assert.equal(png.readUInt32BE(16),1672);
  assert.equal(png.readUInt32BE(20),941);
  assert.equal(png.length>500000,true);
  const signature=artworkSignature();
  assert.equal(signature.width,1672);
  assert.equal(signature.height,941);
  const guest=await readFile(new URL('build-guest.sh',live),'utf8');
  assert.equal(guest.includes('plymouth-set-default-theme fcc'),true);
  assert.equal(guest.includes('update-initramfs -u'),true);
  assert.equal(guest.includes('artifacts/initrd.img-$(uname -r)'),true);
  assert.equal(guest.indexOf("cp -a /usr/lib/fcc-os/plymouth/fcc/")<guest.indexOf('mksquashfs /'),true);
  const builder=await readFile(new URL('build-live.sh',live),'utf8');
  assert.equal(builder.includes('initrd.img-$kver'),true);
  assert.equal(builder.includes('FCC_BUILD_ACCEL'),true);
  const overlay=await readFile(new URL('builder-overlay.mjs',live),'utf8');
  assert.equal(overlay.includes("'plymouth'"),true);
  const kiosk=await readFile(new URL('../systemd/fcc-os-kiosk.service',live),'utf8');
  assert.equal(kiosk.includes('plymouth-quit.service'),true);
  // Old appliance graphics chips drop the picture when they composite, so the
  // session and the browser draw in software.
  assert.equal(/^Environment=WLR_RENDERER=pixman$/m.test(kiosk),true);
  assert.equal(/^Environment=WLR_NO_HARDWARE_CURSORS=1$/m.test(kiosk),true);
  assert.equal(/^Environment=LIBGL_ALWAYS_SOFTWARE=1$/m.test(kiosk),true);
  const session=await readFile(new URL('../bin/browser-session.sh',live),'utf8');
  // The bare flag, not the longer --disable-gpu-... forms.
  assert.equal(/--disable-gpu(?!-)/.test(session),true);
  assert.equal(/--disable-gpu-compositing(?!-)/.test(session),true);
  assert.equal(/--disable-accelerated-2d-canvas(?!-)/.test(session),true);
  assert.equal(/^set -eu$/m.test(session),true);
  // kiosk.log must rotate like the other session logs.
  assert.equal(/rotate "\$LOG_DIR\/kiosk\.log"/.test(session),true);
  // The install entry starts the disk installer, not a placeholder message.
  assert.equal(remaster.includes("['Install FCC OS to a disk - erases the disk',"),true);
  assert.equal(remaster.includes('fcc.mode=install'),true);
  const installer=await readFile(new URL('../bin/installer.sh',live),'utf8');
  for(const token of ['sfdisk','mkfs.vfat','mkfs.ext4','unsquashfs','grub-install --target=i386-pc','grub-install --target=x86_64-efi','update-initramfs','update-grub','read -r answer <"$TTY"']){
    assert.equal(installer.includes(token),true,`the installer is missing ${token}`);
  }
  // The live stick must not be a candidate: its disk is found and skipped.
  assert.equal(installer.includes('live_disk'),true);
  assert.equal(installer.includes('iso9660'),true);
  const installerUnit=await readFile(new URL('../systemd/fcc-os-installer.service',live),'utf8');
  assert.equal(installerUnit.includes('ConditionKernelCommandLine=fcc.mode=install'),true);
  for(const name of ['dosfstools','efibootmgr','grub-common','grub2-common','grub-pc-bin','grub-efi-amd64-bin']){
    assert.equal(packages.split('\n').includes(name),true,`packages.list is missing ${name}`);
  }
  // Household data is its own partition so it can grow into free disk space.
  assert.equal(installer.includes('name="FCC data"'),true);
  assert.equal(installer.includes('UUID=$data_uuid /var/lib/fcc ext4 defaults 0 2'),true);
  assert.equal(installer.includes('mkfs.ext4 -q -F -L fcc-data'),true);
  for(const token of ['removable','= usb']){
    assert.equal(installer.includes(token),true,`the installer is missing the internal-disk check ${token}`);
  }
  const grow=await readFile(new URL('../bin/grow-data.sh',live),'utf8');
  for(const token of ['sfdisk -q --no-reread --force -N','partx -u','resize2fs','boot=live','not the last partition','blockdev --getsz']){
    assert.equal(grow.includes(token),true,`grow-data.sh is missing ${token}`);
  }
  const growUnit=await readFile(new URL('../systemd/fcc-os-grow.service',live),'utf8');
  assert.equal(growUnit.includes('/usr/lib/fcc-os/bin/grow-data.sh'),true);
  const polkit=await readFile(new URL('../polkit/50-fcc-os-power.rules',live),'utf8');
  assert.equal(polkit.includes("action.lookup('unit') === 'fcc-os-grow.service'"),true);
  const harness=await readFile(new URL('boot-harness.mjs',import.meta.url),'utf8');
  assert.equal(harness.includes('MENU_MAX_DIFFERENCE'),true);
  assert.equal(harness.includes('menuLikeFrames'),true);
  assert.equal(harness.includes('menuReferenceMatchedArtwork'),true);
  assert.equal(harness.includes('assertMenuReferenceArtwork'),true);
  assert.equal(harness.includes('maxGapMs'),true);
  assert.equal(harness.includes('waitForMenuArtwork'),true);
  assert.equal(harness.includes("'menu.ppm'"),true);
});

function artworkFrame(signature,width=640,height=480){
  const pixels=Buffer.alloc(width*height*3);
  const scale=Math.min(width/signature.width,height/signature.height);
  const artWidth=Math.round(signature.width*scale),artHeight=Math.round(signature.height*scale);
  const left=Math.floor((width-artWidth)/2),top=Math.floor((height-artHeight)/2);
  for(let y=0;y<artHeight;y++){
    for(let x=0;x<artWidth;x++){
      const cell=signature.grid[Math.floor(y*8/artHeight)][Math.floor(x*8/artWidth)];
      const offset=((top+y)*width+left+x)*3;
      pixels[offset]=cell[0];pixels[offset+1]=cell[1];pixels[offset+2]=cell[2];
    }
  }
  return {width,height,pixels,left,top,artWidth,artHeight};
}

test('the menu-reference guard fails closed without the theme',()=>{
  assert.throws(()=>assertMenuReferenceArtwork(false),/theme did not paint/);
  assert.doesNotThrow(()=>assertMenuReferenceArtwork(true));
});

test('a boot-menu frame cannot pass as splash evidence',()=>{
  const signature=artworkSignature();
  const {width,height,left,top,artWidth,pixels:splash}=artworkFrame(signature);
  // A menu box and its text live in the top band of the artwork rectangle.
  const menu=Buffer.from(splash);
  for(let y=top+10;y<top+50;y++){
    for(let x=left+20;x<left+artWidth-20;x++){
      const offset=(y*width+x)*3;
      menu[offset]=235;menu[offset+1]=235;menu[offset+2]=235;
    }
  }
  const menuGrid=artworkGrid({width,height,pixels:menu},signature,16).grid;
  const same=gridDifference(artworkGrid({width,height,pixels:menu},signature,16).grid,menuGrid);
  assert.equal(same.max,0);
  // A loading line changes one cell but not the mean: still the menu.
  const loading=Buffer.from(menu);
  for(let y=top+60;y<top+70;y++){
    for(let x=left+40;x<left+240;x++){
      const offset=(y*width+x)*3;
      loading[offset]=0;loading[offset+1]=0;loading[offset+2]=0;
    }
  }
  const loadingDifference=gridDifference(artworkGrid({width,height,pixels:loading},signature,16).grid,menuGrid);
  assert.equal(loadingDifference.mean<2,true);
  assert.equal(isMenuLike({width,height,pixels:menu},{width,height,pixels:menu},signature).menuLike,true);
  assert.equal(isMenuLike({width,height,pixels:loading},{width,height,pixels:menu},signature).menuLike,true);
  assert.equal(isMenuLike({width,height,pixels:splash},{width,height,pixels:menu},signature).menuLike,false);
  const splashDifference=gridDifference(artworkGrid({width,height,pixels:splash},signature,16).grid,menuGrid);
  assert.equal(splashDifference.max>=20,true);
  assert.equal(splashDifference.mean>=2,true);
  assert.equal(artworkMatch({width,height,pixels:splash},signature).match,true);
});

test('the splash matcher recognises fitted artwork and rejects other screens',async()=>{
  const signature=artworkSignature();
  const {width,height,pixels}=artworkFrame(signature);
  const fitted=artworkMatch({width,height,pixels},signature);
  assert.equal(fitted.match,true);
  assert.equal(fitted.rect.top,60);
  assert.equal(fitted.rect.height,360);
  const blank=artworkMatch({width,height,pixels:Buffer.alloc(width*height*3)},signature);
  assert.equal(blank.match,false);
  const directory=await mkdtemp(path.join(tmpdir(),'fcc-splash-ppm-test-'));
  try{
    const file=path.join(directory,'frame.ppm');
    writeFileSync(file,Buffer.concat([Buffer.from(`P6\n${width} ${height}\n255\n`),pixels]));
    const parsed=readPpm(file);
    assert.equal(parsed.width,width);
    assert.equal(parsed.height,height);
    assert.equal(artworkMatch(parsed,signature).match,true);
  }finally{
    await rm(directory,{recursive:true,force:true});
  }
});

test('boot harness refuses a non-empty WAL beside the extracted database',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'fcc-boot-wal-test-'));
  try{
    const filename=path.join(directory,'household.db');
    writeFileSync(filename+'-wal','uncheckpointed');
    assert.throws(()=>assertNoPendingWal(filename),/non-empty WAL/);
  }finally{
    await rm(directory,{recursive:true,force:true});
  }
});

test('database extraction carries a valid SQLite WAL and the harness refuses it',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'fcc-boot-extract-test-'));
  try{
    const live=path.join(directory,'live');
    await mkdir(live);
    const liveDatabase=path.join(live,'family-command-center.db');
    const database=new DatabaseSync(liveDatabase);
    database.exec('PRAGMA journal_mode=WAL');
    database.exec('PRAGMA wal_autocheckpoint=0');
    database.exec('CREATE TABLE household(id INTEGER PRIMARY KEY)');
    database.exec('INSERT INTO household VALUES(1)');
    assert.equal(existsSync(liveDatabase+'-wal'),true);
    const seed=path.join(directory,'seed');
    const databaseDirectory=path.join(seed,'var/lib/fcc');
    await mkdir(databaseDirectory,{recursive:true});
    const source=path.join(databaseDirectory,'family-command-center.db');
    copyFileSync(liveDatabase,source);
    copyFileSync(liveDatabase+'-wal',source+'-wal');
    database.close();
    const image=path.join(directory,'persistence.dat');
    execFileSync('mkfs.ext4',['-q','-F','-d',seed,image,'64M']);
    const output=path.join(directory,'out');
    await mkdir(output);
    const extracted=extractDatabase(image,'/var/lib/fcc/family-command-center.db',output);
    assert.throws(()=>assertNoPendingWal(extracted),/non-empty WAL/);
  }finally{
    await rm(directory,{recursive:true,force:true});
  }
});

test('a reachable but unhealthy server counts as started, not refused',async()=>{
  const server=createServer((request,response)=>{response.writeHead(503);response.end('starting');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const port=server.address().port;
    const serial={buffer:'fcc-os login: ',matches:()=>true,tail:()=>''};
    await assert.rejects(waitForNoStartup({exitCode:null},serial,port,30000,5000),/must not start FCC/);
  }finally{
    await new Promise(resolve=>server.close(resolve));
  }
});

test('a server that accepts a connection but never answers counts as started',async()=>{
  const sockets=new Set();
  const server=createServer(socket=>{sockets.add(socket);});
  server.on('connection',socket=>{sockets.add(socket);});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const port=server.address().port;
    const serial={buffer:'fcc-os login: ',matches:()=>true,tail:()=>''};
    await assert.rejects(waitForNoStartup({exitCode:null},serial,port,30000,5000),/must not start FCC/);
  }finally{
    for(const socket of sockets)socket.destroy();
    await new Promise(resolve=>server.close(resolve));
  }
});

test('a missing household database is not reported as unchanged',()=>{
  assert.equal(unchangedHousehold(null,null),null);
  assert.equal(unchangedHousehold('a','a'),true);
  assert.equal(unchangedHousehold('a','b'),false);
});

test('the recovery media copy is cleaned before it is attached',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'fcc-recovery-prepare-test-'));
  try{
    const seed=path.join(directory,'seed');
    const data=path.join(seed,'var/lib/fcc');
    await mkdir(data,{recursive:true});
    const database=new DatabaseSync(path.join(data,'family-command-center.db'));
    database.exec('CREATE TABLE household(id INTEGER PRIMARY KEY); INSERT INTO household VALUES(1);');
    database.close();
    await writeFile(path.join(seed,'persistence.conf'),'/var/lib/fcc\n');
    const image=path.join(directory,'media.dat');
    execFileSync('mkfs.ext4',['-q','-F','-L','fcc-persistence','-d',seed,image,'64M']);
    const output=path.join(directory,'out');
    await mkdir(output);
    const copy=await prepareRecoveryMedia(image,output);
    assert.equal(existsSync(path.join(output,'recovery-fsck.txt')),true);
    assert.match(await fileSha256(copy),/^[0-9a-f]{64}$/);
    assert.equal(databaseInside(copy,'/var/lib/fcc/family-command-center.db'),databaseInside(image,'/var/lib/fcc/family-command-center.db'));
  }finally{
    await rm(directory,{recursive:true,force:true});
  }
});

test('the recovery media check reads the household database without mounting',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'fcc-recovery-media-test-'));
  try{
    const seed=path.join(directory,'seed');
    const data=path.join(seed,'var/lib/fcc');
    await mkdir(data,{recursive:true});
    const database=new DatabaseSync(path.join(data,'family-command-center.db'));
    database.exec('CREATE TABLE household(id INTEGER PRIMARY KEY); INSERT INTO household VALUES(1);');
    database.close();
    await writeFile(path.join(seed,'persistence.conf'),'/var/lib/fcc\n');
    const image=path.join(directory,'media.dat');
    execFileSync('mkfs.ext4',['-q','-F','-L','fcc-persistence','-d',seed,image,'64M']);
    assert.match(databaseInside(image,'/var/lib/fcc/family-command-center.db'),/^[0-9a-f]{64}$/);
    assert.equal(databaseInside(image,'/var/lib/fcc/missing.db'),null);
  }finally{
    await rm(directory,{recursive:true,force:true});
  }
});

test('boot harness reports database bytes, hash, integrity and table count',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'fcc-boot-harness-test-'));
  try{
    const filename=path.join(directory,'household.db');
    const database=new DatabaseSync(filename);
    database.exec('CREATE TABLE household(id INTEGER PRIMARY KEY); INSERT INTO household VALUES(1);');
    database.close();
    const report=await databaseReport(filename);
    assert.equal(report.integrity,'ok');
    assert.equal(report.tables,1);
    assert.equal(report.bytes>0,true);
    assert.match(report.sha256,/^[0-9a-f]{64}$/);
  }finally{
    await rm(directory,{recursive:true,force:true});
  }
});

test('boot harness identifies the exact image and the harness source that ran',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'fcc-boot-identity-test-'));
  try{
    const filename=path.join(directory,'candidate.iso');
    await writeFile(filename,'not really an ISO');
    const hash=await fileSha256(filename);
    assert.match(hash,/^[0-9a-f]{64}$/);
    assert.notEqual(hash,'0'.repeat(64));
    const identity=harnessIdentity();
    assert.match(identity.sha256,/^[0-9a-f]{64}$/);
    assert.equal(identity.commit===null||/^[0-9a-f]{40}$/.test(identity.commit),true);
    assert.equal(identity.dirty===null||typeof identity.dirty==='boolean',true);
    const output=path.join(directory,'out');
    await assert.rejects(boot({firmware:'uefi',mode:'temporary',iso:filename,persistenceImage:null,output,databasePath:'/var/lib/fcc/family-command-center.db',expectDbSha256:null,expectIsoSha256:'0'.repeat(64),expectStartupRefusal:false,timeoutMs:30000,memoryMib:1536,ovmfVars:null}),/does not match --expect-iso-sha256/);
    assert.equal(existsSync(output),false);
  }finally{
    await rm(directory,{recursive:true,force:true});
  }
});

test('the startup-refusal control requires a persistent boot without persistence media',()=>{
  const base=['--firmware','uefi','--mode','persistent','--iso','candidate.iso','--output','boot-output'];
  const refusal=parseOptions([...base,'--expect-startup-refusal']);
  assert.equal(refusal.expectStartupRefusal,true);
  assert.equal(refusal.persistenceImage,null);
  assert.equal(refusal.expectDbSha256,null);
  assert.throws(()=>parseOptions([...base,'--expect-startup-refusal','--persistence-image','persistence.dat']),/drop --persistence-image/);
  assert.throws(()=>parseOptions([...base,'--expect-startup-refusal','--expect-db-sha256',expected]),/drop --expect-db-sha256/);
  assert.throws(()=>parseOptions(['--firmware','uefi','--mode','temporary','--iso','candidate.iso','--output','boot-output','--expect-startup-refusal']),/choose --mode persistent/);
  assert.throws(()=>parseOptions([...base,'--expect-startup-refusal','extra']),/Unexpected argument/);
  const temporary=['--firmware','uefi','--mode','temporary','--iso','candidate.iso','--output','boot-output'];
  assert.equal(parseOptions([...temporary,'--expect-iso-sha256',expected]).expectIsoSha256,expected);
  assert.throws(()=>parseOptions([...temporary,'--expect-iso-sha256','not-a-hash']),/--expect-iso-sha256 must be/);
});

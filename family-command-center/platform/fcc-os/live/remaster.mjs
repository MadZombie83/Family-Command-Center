#!/usr/bin/env node
import {writeFile,mkdtemp,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {validateStagedLicenses} from '../licensing/materials.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
const bootSplash=path.join(here,'boot','grub-splash.png');
const biosSplash=path.join(here,'boot','isolinux-splash.png');
const grubFont=path.join(here,'boot','grub-menu.pf2');
const [base,filesystem,output,initrd,packages,overlay,licenses]=process.argv.slice(2).map(value=>path.resolve(value));
if(!base||!filesystem||!output||!initrd||!licenses||base===output)throw new Error('Usage: node remaster.mjs BASE_ISO NEW_SQUASHFS NEW_ISO NEW_INITRD PACKAGES OVERLAY STAGED_LICENSES');
if(['/dev/','/proc/','/sys/'].some(prefix=>output.startsWith(prefix)))throw new Error('Block devices are forbidden. Choose a new ISO file.');
try{await lstat(output);throw new Error('Refusing to overwrite an existing ISO.');}catch(error){if(error.code!=='ENOENT')throw error;}
// Direct remaster calls must supply verified materials too; never silently omit notices.
await validateStagedLicenses(licenses);
const work=await mkdtemp(path.join(tmpdir(),'fcc-iso-menu-'));
// splash makes plymouth paint the artwork from the initramfs until the kiosk
// quits it; without ignore-serial-consoles plymouth defers to ttyS0 (which the
// boot harness uses) and the TV would stay dark during the OS boot. The serial
// terminal still receives the login prompt because plymouth owns only the DRM
// console.
const common='boot=live components noeject noswap console=ttyS0,115200n8 quiet splash plymouth.ignore-serial-consoles';
// Do not constrain persistence-media: live-boot's removable lists skip
// /dev/dm-*, and Ventoy exposes the persistence data file as a device-mapper
// disk. Without the filter live-boot scans every storage device for the label.
const entries=[
  ['Persistent live mode',`${common} persistence persistence-label=fcc-persistence persistence-storage=filesystem fcc.mode=persistent`],
  ['Temporary live mode - local changes are not saved',`${common} nopersistence fcc.mode=temporary`],
  ['Install FCC OS - not available in this prototype',`${common} nopersistence fcc.mode=recovery`],
  ['Recovery and maintenance - prototype',`${common} nopersistence fcc.mode=recovery`],
];
// Graphics stay alongside the text console: the boot harness selects entries
// from the serial menu, so dropping the console terminal would blind it.
// Without a font gfxterm falls back to its bitmap font, which renders the menu
// markers as missing-glyph boxes. The bundled 24 px font keeps 1080p text
// readable from a couch; unicode.pf2 is the fallback.
const graphics='insmod gfxterm\ninsmod gfxterm_background\ninsmod png\nif loadfont /boot/grub/fcc-menu.pf2 ; then set gfxterm_font=fcc-menu ; elif loadfont $prefix/unicode.pf2 ; then set gfxterm_font=unicode ; fi\nset gfxmode=1920x1080,1024x768,auto\nterminal_output gfxterm console\nbackground_image /boot/grub/splash.png\n';
await writeFile(path.join(work,'grub.cfg'),'set default=0\nset timeout=8\n'+graphics+entries.map(([title,args])=>`menuentry '${title}' {\n linux /live/vmlinuz ${args}\n initrd /live/initrd.img\n}\n`).join(''));
await writeFile(path.join(work,'live.cfg'),'default live\nlabel live\n menu label FCC OS - Persistent live mode\n kernel /live/vmlinuz\n append initrd=/live/initrd.img '+entries[0][1]+'\n'+entries.slice(1).map(([title,args],index)=>`label fcc${index}\n menu label ${title}\n kernel /live/vmlinuz\n append initrd=/live/initrd.img ${args}\n`).join(''));
// stdmenu.cfg parks the entries at row 12, on top of the artwork; vshift 1 keeps
// them in the quiet band above it. vesamenu offsets the hint rows by vshift too,
// so rows 28/29 land them back in the darkened bottom band.
const menu='menu hshift 0\nmenu width 82\nmenu title Boot menu\ninclude stdmenu.cfg\ninclude live.cfg\nmenu vshift 1\nmenu tabmsgrow 28\nmenu clear\n';
await writeFile(path.join(work,'menu.cfg'),menu);
await writeFile(path.join(work,'filesystem.module'),'filesystem.squashfs\n'+(overlay?'fcc-platform.squashfs\n':''));
await writeFile(path.join(work,'checksums.README'),'The original Debian file manifests were removed because this is a remastered FCC OS image. Verify the complete ISO against the accompanying FCC OS SHA256SUMS. This engineering prototype is not signed.\n');
// The guest regenerates initrd.img-<kernel> with plymouth; name the versioned
// copy as well so no stale initramfs is left on the ISO under that name.
const initrdMappings=['-map',initrd,'/live/initrd.img'];
if(path.basename(initrd)!=='initrd.img')initrdMappings.push('-map',initrd,`/live/${path.basename(initrd)}`);
await new Promise((resolve,reject)=>{
 const child=spawn('xorriso',['-indev',base,'-outdev',output,'-boot_image','any','replay','-volid','FCC_OS_LIVE_AMD64','-map',licenses,'/FCC-OS-LICENSES','-rm','/md5sum.txt','/sha256sum.txt','/isolinux/install.cfg','/boot/grub/install.cfg','/boot/grub/install_start.cfg','--','-rm_r','/install','--','-map',path.join(work,'checksums.README'),'/FCC-OS-CHECKSUMS.txt','-map',filesystem,'/live/filesystem.squashfs','-map',path.join(work,'filesystem.module'),'/live/filesystem.module','-map',path.join(work,'grub.cfg'),'/boot/grub/grub.cfg','-map',bootSplash,'/boot/grub/splash.png','-map',grubFont,'/boot/grub/fcc-menu.pf2','-map',path.join(here,'boot','FONT-NOTICE.txt'),'/boot/grub/FONT-NOTICE.txt','-map',path.join(here,'boot','dejavu-LICENSE.txt'),'/boot/grub/dejavu-LICENSE.txt','-map',biosSplash,'/isolinux/splash.png','-map',path.join(work,'live.cfg'),'/isolinux/live.cfg','-map',path.join(work,'menu.cfg'),'/isolinux/menu.cfg',...initrdMappings,...(packages?['-map',packages,'/live/filesystem.packages']:[]),...(overlay?['-map',overlay,'/live/fcc-platform.squashfs']:[]),'-commit'],{stdio:'inherit'});
 child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('ISO remaster failed.')));
});
console.log(JSON.stringify({output,prototype:true,destructiveInstaller:false}));

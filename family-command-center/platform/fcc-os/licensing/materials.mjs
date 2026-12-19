/** Notice staging only: never builds, installs, downloads or publishes an image. */
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile,writeFile,mkdir,realpath,stat,lstat,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
export const defaultLicenseBundle=()=>path.resolve(process.env.FCC_OS_LICENSE_BUNDLE||path.join(project,'compliance/fcc-os/22ef558c5e44f554f58b46f3ff2ad3ce243310ae318bbf019cacfd84b5854101'));
const auditCount=summary=>summary.source_checksums_reverified;
const hash=data=>createHash('sha256').update(data).digest('hex');
async function hashFile(file){const digest=createHash('sha256');for await(const chunk of createReadStream(file))digest.update(chunk);return digest.digest('hex');}
function child(root,name){
  if(path.isAbsolute(name)||name.split(/[\\/]/).includes('..'))throw new Error(`Unsafe licensing path: ${name}`);
  const result=path.resolve(root,name);
  if(!result.startsWith(path.resolve(root)+path.sep))throw new Error('Licensing path escapes its directory');
  return result;
}
async function contained(root,name){
  const file=child(root,name),resolved=await realpath(file),boundary=await realpath(root);
  if(!resolved.startsWith(boundary+path.sep))throw new Error(`Licensing symlink escapes its directory: ${name}`);
  return file;
}
function checksumLines(text){
  return text.trim().split('\n').map(line=>{
    const match=/^([0-9a-f]{64})  (.+)$/.exec(line);
    if(!match)throw new Error('Malformed licensing checksum manifest');
    return {sha:match[1],name:match[2]};
  });
}
/** Check notice and corresponding-source integrity before staging; archives remain external. */
export async function inspectLicenseBundle(bundle=defaultLicenseBundle(),payload){
  bundle=path.resolve(bundle);
  let summary;
  try{summary=JSON.parse(await readFile(path.join(bundle,'inventory/audit-summary.json'),'utf8'));}
  catch{throw new Error(`FCC OS licensing bundle missing or invalid: ${bundle}. Restore the audited compliance folder or set FCC_OS_LICENSE_BUNDLE; see platform/fcc-os/licensing/README.md.`);}
  if(summary.unresolved_source_versions!==0||!summary.source_archives_collected||!/^[0-9a-f]{64}$/.test(summary.iso_sha256??''))throw new Error('FCC OS licensing audit has unresolved source material');
  const noticeFiles=checksumLines(await readFile(path.join(bundle,'NOTICE-SHA256SUMS'),'utf8'));
  for(const entry of noticeFiles){
    if(!entry.name.startsWith('licenses/'))throw new Error('Notice manifest must contain only licenses/ files');
    const data=await readFile(await contained(bundle,entry.name));
    if(hash(data)!==entry.sha)throw new Error(`FCC OS notice checksum mismatch: ${entry.name}`);
  }
  const sourceFiles=checksumLines(await readFile(path.join(bundle,'SOURCE-SHA256SUMS'),'utf8'));
  if(auditCount(summary)!==sourceFiles.length)throw new Error('Audited source count does not match its manifest');
  for(const entry of sourceFiles){
    if(!entry.name.startsWith('sources/'))throw new Error('Source manifest must contain only sources/ files');
    const source=await contained(bundle,entry.name);
    if(!(await stat(source)).isFile())throw new Error(`Missing corresponding source: ${entry.name}`);
    if(await hashFile(source)!==entry.sha)throw new Error(`FCC OS source checksum mismatch: ${entry.name}`);
  }
  const lock=JSON.parse(await readFile(path.join(bundle,'inventory/payload-lock.json'),'utf8'));
  for(const file of ['node','caddy/caddy','package-lock.json']){
    if(!/^[0-9a-f]{64}$/.test(lock[file]??''))throw new Error(`Missing audited payload hash: ${file}`);
    if(payload&&hash(await readFile(path.join(payload,file)))!==lock[file])throw new Error(`FCC OS payload ${file} differs from the audited licensing bundle. Re-audit dependencies/runtimes and refresh the bundle before building.`);
  }
  const applicationVersion=payload?JSON.parse(await readFile(path.join(payload,'package.json'),'utf8')).version:summary.fcc_version;
  if(typeof applicationVersion!=='string'||!applicationVersion.trim()||/[\r\n]/.test(applicationVersion))throw new Error('Missing valid FCC payload application version');
  return {bundle,summary,noticeFiles,sourceFiles,lock,applicationVersion};
}
export async function stageLicenseMaterials(destination,{bundle=defaultLicenseBundle(),payload,projectRoot=project}={}){
  try{const existing=await lstat(destination);if(existing.isSymbolicLink()||!existing.isDirectory()||(await readdir(destination)).length)throw new Error('License staging destination must be an empty directory, not a symlink');}catch(error){if(error.code!=='ENOENT')throw error;}
  const audit=await inspectLicenseBundle(bundle,payload);
  // Stage a curated set only: no source archives, credentials, raw audit roots or household data.
  await mkdir(destination,{recursive:true});
  const put=async(name,data)=>{const file=child(destination,name);await mkdir(path.dirname(file),{recursive:true});await writeFile(file,data);};
  for(const entry of audit.noticeFiles)await put(entry.name,await readFile(await contained(audit.bundle,entry.name)));
  await put('SOURCE-SHA256SUMS',await readFile(path.join(audit.bundle,'SOURCE-SHA256SUMS')));
  // The image gets its own record. Never copy the prior audit's README or summary:
  // those describe different bytes and would make this image's notice set false.
  await put('README.md',`# FCC OS licensing materials\n\nThis image contains licensing notices and source references prepared from the audit of FCC OS ISO\n\`${audit.summary.iso_sha256}\`. That audit is the basis for these materials; it is not a\ncertification of this image's own bytes. The final-image audit is a separate record supplied with\ndistribution.\n\nApplication version: ${audit.applicationVersion}.\nThis set: ${audit.noticeFiles.length} notice files and ${audit.sourceFiles.length} source checksum records.\nThe same set is at \`/usr/share/doc/fcc-os/licensing/\` and \`/FCC-OS-LICENSES/\`.\nMatching source archives are not in this image; see \`SOURCE-ACCESS.txt\`.\n\n\`BUILD-LICENSING.json\` records the audit basis and the Node, Caddy and dependency-lock hashes\nused by this build.\n`);
  await put('FCC-OS-NOTICES.md',await readFile(path.join(projectRoot,'platform/fcc-os/licensing/IMAGE-NOTICES.md')));
  for(const name of ['payload-lock.json','corresponding-source-required.tsv','caddy-build-info.txt'])await put('inventory/'+name,await readFile(path.join(audit.bundle,'inventory',name)));
  // These are current FCC-owned notices, not stale copies from the audited image.
  for(const [source,target]of [['LICENSE.txt','FCC-LICENSE.txt'],['THIRD_PARTY_NOTICES.md','THIRD_PARTY_NOTICES.md'],['docs/ARTWORK_PROVENANCE.md','ARTWORK_PROVENANCE.md'],['docs/ARTWORK_USE_NOTICE.md','ARTWORK_USE_NOTICE.md']])await put(target,await readFile(path.join(projectRoot,source)));
  await put('BUILD-LICENSING.json',JSON.stringify({schema:1,applicationVersion:audit.applicationVersion,auditedIsoSha256:audit.summary.iso_sha256,auditBasis:'materials staged from this audited ISO; the final-image audit is separate',payloadHashes:audit.lock,noticeFiles:audit.noticeFiles.length,sourceFiles:audit.sourceFiles.length,sourceArchivesIncludedInIso:false,finalImageReauditRequired:true},null,2)+'\n');
  await put('SOURCE-ACCESS.txt','Matching source archives are retained separately by the distributor, not embedded in this ISO. Before distribution, provide matching source access with the ISO or USB. No public URL or written source offer is asserted by this build. Re-audit package changes in the final image.\n');
  const files=[];
  async function walk(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const p=path.join(dir,entry.name);if(entry.isDirectory())await walk(p);else if(entry.isFile()&&entry.name!=='FILES-SHA256SUMS')files.push(path.relative(destination,p).split(path.sep).join('/'));else if(!entry.isFile())throw new Error('Unexpected symlink in staged notices');}}
  await walk(destination);
  await put('FILES-SHA256SUMS',(await Promise.all(files.sort().map(async file=>`${hash(await readFile(child(destination,file)))}  ${file}\n`))).join(''));
  return {destination,auditedIsoSha256:audit.summary.iso_sha256};
}
export async function validateStagedLicenses(directory){
  const files=checksumLines(await readFile(path.join(directory,'FILES-SHA256SUMS'),'utf8'));
  const names=new Set(files.map(f=>f.name));
  for(const required of ['FCC-LICENSE.txt','THIRD_PARTY_NOTICES.md','ARTWORK_PROVENANCE.md','ARTWORK_USE_NOTICE.md','SOURCE-ACCESS.txt','BUILD-LICENSING.json'])if(!names.has(required))throw new Error(`Missing staged ISO licensing file: ${required}`);
  const found=[];
  async function walk(dir){for(const item of await readdir(dir,{withFileTypes:true})){const file=path.join(dir,item.name);if(item.isDirectory())await walk(file);else if(item.isFile())found.push(path.relative(directory,file).split(path.sep).join('/'));else throw new Error('Unexpected symlink in staged ISO licensing');}}
  await walk(directory);
  if(found.length!==names.size+1||found.some(name=>name!=='FILES-SHA256SUMS'&&!names.has(name)))throw new Error('Unlisted file in staged ISO licensing');
  for(const entry of files)if(hash(await readFile(await contained(directory,entry.name)))!==entry.sha)throw new Error(`Staged ISO licensing checksum mismatch: ${entry.name}`);
  return JSON.parse(await readFile(path.join(directory,'BUILD-LICENSING.json'),'utf8'));
}

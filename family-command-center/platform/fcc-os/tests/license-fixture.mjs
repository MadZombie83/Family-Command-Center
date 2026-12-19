import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
const hash=data=>createHash('sha256').update(data).digest('hex');
export async function licenseFixture(directory,payload){
  const put=async(name,text)=>{await mkdir(path.dirname(path.join(directory,name)),{recursive:true});await writeFile(path.join(directory,name),text);};
  await mkdir(path.join(payload,'caddy'),{recursive:true});
  await writeFile(path.join(payload,'caddy/caddy'),'fixture Caddy');
  await writeFile(path.join(payload,'package-lock.json'),'{}');
  try{await readFile(path.join(payload,'package.json'));}catch(error){if(error.code!=='ENOENT')throw error;await writeFile(path.join(payload,'package.json'),JSON.stringify({version:'fixture-version'}));}
  const notice='licenses/supplemental-for-next-build/opt/fcc/docs/licenses/node-LICENSE.txt';
  await put(notice,'fixture Node license');
  await put('NOTICE-SHA256SUMS',hash('fixture Node license')+'  '+notice+'\n');
  await put('sources/example/source.txt','fixture source');
  await put('SOURCE-SHA256SUMS',hash('fixture source')+'  sources/example/source.txt\n');
  await put('inventory/audit-summary.json',JSON.stringify({fcc_version:'test-version',unresolved_source_versions:0,source_archives_collected:1,source_checksums_reverified:1,iso_sha256:'a'.repeat(64)}));
  const lock={};for(const file of ['node','caddy/caddy','package-lock.json'])lock[file]=hash(await readFile(path.join(payload,file)));
  await put('inventory/payload-lock.json',JSON.stringify(lock));
  for(const name of ['README.md','FCC-OS-NOTICES.md','inventory/corresponding-source-required.tsv','inventory/caddy-build-info.txt'])await put(name,'fixture metadata\n');
  return directory;
}

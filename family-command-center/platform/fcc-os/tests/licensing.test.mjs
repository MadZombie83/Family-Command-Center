import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,stat,rm,symlink} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {inspectLicenseBundle,stageLicenseMaterials,validateStagedLicenses} from '../licensing/materials.mjs';
import {licenseFixture} from './license-fixture.mjs';
async function fixture(t){
 const work=await mkdtemp(path.join(tmpdir(),'fcc-license-test-'));t.after(()=>rm(work,{recursive:true,force:true}));
 const payload=path.join(work,'payload');await mkdir(payload);await writeFile(path.join(payload,'node'),'fixture runtime');
 const bundle=await licenseFixture(path.join(work,'bundle'),payload);return {work,bundle,payload};
}
test('notice staging includes current licenses, source guidance and audited notices without source archives',async t=>{
 const {work,bundle,payload}=await fixture(t),destination=path.join(work,'notices');
 await stageLicenseMaterials(destination,{bundle,payload});
 const result=await validateStagedLicenses(destination);assert.equal(result.sourceFiles,1);assert.equal(result.sourceArchivesIncludedInIso,false);
 assert.match(await readFile(path.join(destination,'FCC-LICENSE.txt'),'utf8'),/Source-Available Proprietary/);
 assert.match(await readFile(path.join(destination,'ARTWORK_PROVENANCE.md'),'utf8'),/ChatGPT/);
 const readme=await readFile(path.join(destination,'README.md'),'utf8');
 assert.match(readme,/not a\s+certification of this image/);
 assert.match(readme,new RegExp('a'.repeat(64)));
 assert.match(readme,/Application version: fixture-version/);
 assert.match(await readFile(path.join(destination,'FCC-OS-NOTICES.md'),'utf8'),/final-image audit is a separate record/);
 await assert.rejects(stat(path.join(destination,'inventory/audit-summary.json')));
 const build=JSON.parse(await readFile(path.join(destination,'BUILD-LICENSING.json'),'utf8'));
 assert.equal(build.applicationVersion,'fixture-version');assert.equal(build.finalImageReauditRequired,true);
 await assert.rejects(stat(path.join(destination,'sources')));
 await writeFile(path.join(destination,'unexpected-source.zip'),'must not be mapped into ISO');
 await assert.rejects(validateStagedLicenses(destination),/Unlisted file/);
 await rm(path.join(destination,'unexpected-source.zip'));
 await writeFile(path.join(destination,'ARTWORK_USE_NOTICE.md'),'corrupted');
 await assert.rejects(validateStagedLicenses(destination),/checksum mismatch/);
});
test('missing or corrupt notice/source material and changed runtimes fail before staging',async t=>{
 const {work,bundle,payload}=await fixture(t);
 await assert.rejects(inspectLicenseBundle(path.join(work,'missing'),payload),/licensing bundle missing/);
 for(const file of ['node','caddy/caddy','package-lock.json']){
  const original=await readFile(path.join(payload,file));await writeFile(path.join(payload,file),'changed payload');
  await assert.rejects(inspectLicenseBundle(bundle,payload),/differs from the audited/);
  await writeFile(path.join(payload,file),original);
 }
 await writeFile(path.join(bundle,'sources/example/source.txt'),'corrupt but still present');
 await assert.rejects(inspectLicenseBundle(bundle,payload),/source checksum mismatch/);
 await rm(path.join(bundle,'sources/example/source.txt'));
 await assert.rejects(stageLicenseMaterials(path.join(work,'output'),{bundle,payload}));
 await assert.rejects(stat(path.join(work,'output')));
});
test('notice corruption, path traversal and a symlink staging destination are rejected',async t=>{
 const {work,bundle,payload}=await fixture(t);const manifest=path.join(bundle,'NOTICE-SHA256SUMS');const original=await readFile(manifest,'utf8');
 await writeFile(path.join(bundle,'licenses/supplemental-for-next-build/opt/fcc/docs/licenses/node-LICENSE.txt'),'wrong');
 await assert.rejects(inspectLicenseBundle(bundle,payload),/checksum mismatch/);
 await writeFile(manifest,'a'.repeat(64)+'  licenses/../../escape\n');
 await assert.rejects(inspectLicenseBundle(bundle,payload),/Unsafe licensing path/);
 await writeFile(manifest,original);
 const alias=path.join(work,'alias');await symlink(path.join(work,'payload'),alias);
 await assert.rejects(stageLicenseMaterials(alias,{bundle,payload}),/empty directory/);
});

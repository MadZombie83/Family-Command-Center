#!/usr/bin/env python3
"""Inventory already-extracted ISO data; never mounts, executes or rebuilds it.
See platform/fcc-os/licensing/README.md for read-only extraction commands.
"""
import argparse, collections, csv, hashlib, io, json, os, re, shutil, subprocess, tarfile
from pathlib import Path


def fields(text):
    result = {}
    key = None
    for line in text.splitlines():
        if line.startswith((' ', '\t')) and key:
            result[key] += '\n' + line[1:]
        elif ':' in line:
            key, value = line.split(':', 1)
            result[key] = value.lstrip(' ')
    return result


def source_id(record):
    value = record.get('Source', record['Package'])
    match = re.fullmatch(r'(\S+)(?: \(([^)]+)\))?', value)
    if not match:
        raise ValueError('Unrecognized Debian Source field: ' + value)
    return match[1], match[2] or record['Version']


def sha(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def tsv(path, headings, rows):
    with path.open('w', newline='') as stream:
        writer = csv.writer(stream, delimiter='\t')
        writer.writerow(headings)
        writer.writerows(rows)


def audit(base, overlay, iso, output):
    if output.exists():
        raise ValueError('Refusing to overwrite an existing audit output')
    output.mkdir(parents=True)
    records = [fields(block) for block in (base/'var/lib/dpkg/status').read_text().split('\n\n')]
    records = [r for r in records if r.get('Status') == 'install ok installed']
    notices = output/'prepared-notices'
    sources = collections.defaultdict(set)
    missing = []
    package_rows = []
    docroot = base/'usr/share/doc'
    # Dereference only notice files whose target is inside this extracted root.
    for p in sorted(docroot.glob('*/copyright')):
        target = p.resolve()
        if not target.is_relative_to(base.resolve()):
            raise ValueError('Notice symlink escapes extracted root: ' + str(p))
        dest = notices/'usr/share/doc'/p.parent.name/'copyright'
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(target, dest)
    shutil.copytree(base/'usr/share/common-licenses', notices/'usr/share/common-licenses', symlinks=False)
    for r in records:
        name, version = source_id(r)
        sources[(name, version)].add('installed:' + r['Package'])
        cp = notices/'usr/share/doc'/r['Package']/'copyright'
        if not cp.is_file(): missing.append(r['Package'])
        package_rows.append([r['Package'], r['Version'], r.get('Architecture', ''), name, version,
                             r.get('Section', ''), str(cp.relative_to(output)) if cp.is_file() else 'MISSING'])
    tsv(output/'installed-packages.tsv', ['binary','binary_version','architecture','source','source_version','section','copyright_file'], package_rows)
    archive_rows = []
    archives = sorted(set(iso.rglob('*.deb')) | set(iso.rglob('*.udeb')))
    for archive in archives:
        r = fields(subprocess.check_output(['dpkg-deb','--field', str(archive)], text=True))
        name, version = source_id(r)
        sources[(name, version)].add('ISO:' + str(archive.relative_to(iso)))
        archive_rows.append([str(archive.relative_to(iso)),r['Package'],r['Version'],r.get('Architecture',''),name,version,r.get('Section',''),sha(archive)])
        # Capture notice files from uninstalled .deb/.udeb payloads too. Never
        # extract arbitrary paths or run package maintainer scripts.
        proc = subprocess.Popen(['dpkg-deb','--fsys-tarfile',str(archive)], stdout=subprocess.PIPE)
        assert proc.stdout
        with tarfile.open(fileobj=proc.stdout, mode='r|') as tar:
            for member in tar:
                rel = Path(member.name.removeprefix('./'))
                if '..' in rel.parts or rel.is_absolute(): raise ValueError('Unsafe archive member')
                if not member.isfile() or len(rel.parts)<4: continue
                if not (str(rel).startswith('usr/share/doc/') and re.match(r'^(copyright|licen[cs]e|copying|notice)([._-].*)?$', rel.name, re.I)): continue
                dest=notices/'iso-package-notices'/r['Package']/r['Version']/rel
                dest.parent.mkdir(parents=True,exist_ok=True)
                with tar.extractfile(member) as src, dest.open('wb') as out: shutil.copyfileobj(src,out)
        proc.stdout.close()
        if proc.wait()!=0: raise ValueError('Could not inspect ' + str(archive))
    tsv(output/'iso-binary-archives.tsv',['iso_path','binary','binary_version','architecture','source','source_version','section','sha256'],archive_rows)
    tsv(output/'corresponding-source-required.tsv',['source','source_version','binary_evidence','archive_status'],
        [[name,version,';'.join(sorted(evidence)),'NOT_COLLECTED'] for (name,version),evidence in sorted(sources.items())])
    firmware=[r for r in package_rows if 'non-free' in r[5] or r[0].startswith('firmware-')]
    tsv(output/'firmware-review.tsv',['binary','binary_version','architecture','source','source_version','section','copyright_file'],firmware)
    app=overlay/'opt/fcc'
    app_out=notices/'fcc-in-image';app_out.mkdir()
    for name in ['THIRD_PARTY_NOTICES.md','package.json','package-lock.json']:
        if (app/name).is_file():shutil.copyfile(app/name,app_out/name)
    for directory in ['docs/licenses','caddy']:
        for p in (app/directory).rglob('*'):
            if p.is_file() and re.search(r'licen[cs]e|notice|\.txt$',p.name,re.I):
                dest=app_out/p.relative_to(app);dest.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(p,dest)
    npm=[]
    for p in sorted((app/'node_modules').rglob('package.json')):
        if not re.search(r'(?:^|/)node_modules/(?:@[^/]+/)?[^/]+/package\.json$', str(p.relative_to(app))): continue
        r=json.loads(p.read_text()); package=p.parent
        terms=[f for f in package.iterdir() if f.is_file() and re.match(r'^(licen[cs]e|notice|copying)([._-].*)?$',f.name,re.I)]
        npm.append([str(package.relative_to(app)),r.get('name',''),r.get('version',''),json.dumps(r.get('license','UNDECLARED')), ';'.join(f.name for f in terms)])
        for term in terms:
            dest=app_out/term.relative_to(app);dest.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(term,dest)
    tsv(output/'fcc-npm-inventory.tsv',['path','name','version','declared_license','root_license_files'],npm)
    summary={'installed_packages':len(records),'installed_missing_copyright':missing,'iso_binary_archives':len(archives),
             'unique_debian_source_versions':len(sources),'source_archives_collected':0,'firmware_review_rows':len(firmware),
             'fcc_version':json.loads((app/'package.json').read_text())['version'],
             'fcc_license_in_image':(app/'LICENSE.txt').is_file(),
             'node_sha256':sha(app/'node'),
             'node_full_license_in_image':bool(list(app.glob('**/*node*LICENSE*'))),
             'boot_font_full_license_in_image':(iso/'grub/dejavu-LICENSE.txt').is_file(),
             'commercial_clearance':'INCOMPLETE: exact source archives and release checks still required'}
    (output/'audit-summary.json').write_text(json.dumps(summary,indent=2)+'\n')
    inventory=[]
    for p in sorted(notices.rglob('*')):
        if p.is_file():inventory.append([sha(p),str(p.relative_to(output))])
    tsv(output/'notice-sha256.tsv',['sha256','path'],inventory)
    print(json.dumps(summary,indent=2))

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for key in ['base-root','overlay-root','iso-root','output']:parser.add_argument('--'+key,required=True,type=Path)
    a=parser.parse_args();audit(a.base_root,a.overlay_root,a.iso_root,a.output)

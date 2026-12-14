#!/usr/bin/env python3
"""Collect pinned Go module zips and notices, checking embedded h1 module sums.
No Go code is compiled or executed. Only run against the audited build-info file.
"""
import argparse, base64, concurrent.futures, hashlib, io, json, re, urllib.request, zipfile
from pathlib import Path

def escaped(value):
    return ''.join('!'+c.lower() if c.isupper() else c for c in value)

def collect(record, output):
    name,version,expected=record
    key=hashlib.sha256((name+'@'+version).encode()).hexdigest()[:24]
    target=output/key;target.mkdir(parents=True,exist_ok=True)
    url='https://proxy.golang.org/'+escaped(name)+'/\u0040v/'+escaped(version)+'.zip'
    result={'module':name,'version':version,'expected_sum':expected,'url':url,'directory':key}
    try:
        archive=target/'source.zip'
        if archive.exists():data=archive.read_bytes()
        else:
            with urllib.request.urlopen(url,timeout=35) as response:
                data=response.read(160_000_001)
            if len(data)>160_000_000:raise ValueError('Module archive exceeds collection size cap')
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            sums=[];notices=[]
            for path in sorted(z.namelist()):
                if path.endswith('/'):continue
                raw=z.read(path)
                sums.append(hashlib.sha256(raw).hexdigest()+'  '+path+'\n')
                rel=Path(path).relative_to(name+'@'+version)
                if rel.is_absolute() or '..' in rel.parts:raise ValueError('Unsafe module path')
                if re.match(r'^(licen[cs]e|notice|copying)([._-].*)?$',rel.name,re.I):
                    notices.append((rel,raw))
            actual='h1:'+base64.b64encode(hashlib.sha256(''.join(sums).encode()).digest()).decode()
            if actual!=expected:raise ValueError('Embedded Go module h1 checksum does not match downloaded source')
            archive.write_bytes(data)
            for rel,raw in notices:
                dest=target/'notices'/rel;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(raw)
            result.update(status='verified' if notices else 'verified-source-no-license-file',actual_sum=actual,
                          source_sha256=hashlib.sha256(data).hexdigest(),notice_files=[str(r)for r,b in notices])
    except Exception as e:result.update(status='FAILED',error=str(e))
    (target/'record.json').write_text(json.dumps(result,indent=2)+'\n')
    return result

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('build_info',type=Path);p.add_argument('output',type=Path);a=p.parse_args()
    records=[]
    for line in a.build_info.read_text().splitlines():
        parts=line.split('\t')
        if parts[0]=='dep' and len(parts)>=4:records.append(parts[1:4])
    a.output.mkdir(parents=True,exist_ok=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        results=list(pool.map(lambda r:collect(r,a.output),records))
    (a.output/'inventory.json').write_text(json.dumps(results,indent=2)+'\n')
    print(json.dumps({'modules':len(results),'verified':sum(r['status']=='verified'for r in results),
                      'failures':[{'module':r['module'],'status':r['status'],'error':r.get('error')}for r in results if r['status']!='verified']},indent=2))

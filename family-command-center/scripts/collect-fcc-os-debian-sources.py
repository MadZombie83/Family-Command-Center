#!/usr/bin/env python3
"""Mirror an audited Debian source plan, verifying every signed-index SHA-256.
Downloads source archives only. Does not extract, install, compile or execute them.
"""
import argparse,concurrent.futures,hashlib,json,os,time,urllib.parse,urllib.request
from pathlib import Path

def digest(path):
    h=hashlib.sha256()
    with path.open('rb')as f:
        while block:=f.read(1024*1024):h.update(block)
    return h.hexdigest()

def collect(item,root):
    package,version,record=item
    url=urllib.parse.urlsplit(record['url'])
    if url.scheme!='https' or url.hostname not in {'deb.debian.org','security.debian.org'}:raise ValueError('Unapproved source URL')
    for part in [package,version,record['filename']]:
        if '/' in part or part in {'.','..'}:raise ValueError('Unsafe source path')
    folder=root/package/version;folder.mkdir(parents=True,exist_ok=True)
    target=folder/record['filename'];expected=record['sha256'];size=record['bytes']
    result={**record,'source':package,'version':version,'path':str(target.relative_to(root))}
    try:
        if not(target.is_file() and target.stat().st_size==size and digest(target)==expected):
            part=target.with_name(target.name+'.part')
            for attempt in range(3):
                try:
                    h=hashlib.sha256();count=0
                    with urllib.request.urlopen(record['url'],timeout=90)as response,part.open('wb')as out:
                        while block:=response.read(1024*1024):
                            count+=len(block)
                            if count>size:raise ValueError('Source exceeds signed size')
                            h.update(block);out.write(block)
                    if count!=size or h.hexdigest()!=expected:raise ValueError('Source checksum/size mismatch')
                    part.replace(target);break
                except Exception:
                    part.unlink(missing_ok=True)
                    if attempt==2:raise
                    time.sleep(1+attempt)
        result['status']='verified'
    except Exception as e:result.update(status='FAILED',error=str(e))
    return result

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('plan',type=Path);p.add_argument('output',type=Path);a=p.parse_args()
    plan=json.loads(a.plan.read_text());a.output.mkdir(parents=True,exist_ok=True)
    tasks=[(r['source'],r['version'],f)for r in plan['resolved']for f in r['files']]
    results=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4)as pool:
        for result in pool.map(lambda x:collect(x,a.output),tasks):
            results.append(result)
            if len(results)%100==0:
                (a.output/'progress.json').write_text(json.dumps({'files_finished':len(results),'total':len(tasks)}))
    report={'files':results,'source_versions':len(plan['resolved']),'unresolved':plan['unresolved'],'verified_files':sum(x['status']=='verified'for x in results),'failed_files':sum(x['status']!='verified'for x in results)}
    (a.output/'source-collection.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps({k:v for k,v in report.items()if k!='files'},indent=2))

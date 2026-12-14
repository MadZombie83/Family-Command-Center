#!/usr/bin/env python3
"""Resolve exact Debian source versions using signature-verified source indexes.
Downloads indexes only, not packages. Never installs or builds anything.
"""
import argparse,csv,hashlib,json,lzma,re,subprocess,urllib.request
from pathlib import Path,PurePosixPath

def parse(text):
    out={};key=None
    for line in text.splitlines():
        if line.startswith(' ') and key:out[key]+='\n'+line[1:]
        elif ': ' in line:key,value=line.split(': ',1);out[key]=value
        elif line.endswith(':'):key=line[:-1];out[key]=''
    return out

def download(url,path):
    with urllib.request.urlopen(url,timeout=60) as response, path.open('wb') as out:
        while chunk:=response.read(1024*1024):out.write(chunk)

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('required',type=Path);p.add_argument('keyring',type=Path);p.add_argument('output',type=Path);p.add_argument('--offline',action='store_true');a=p.parse_args()
    a.output.mkdir(parents=True,exist_ok=True);found={};indexes=[]
    for origin,suite,components in [('https://deb.debian.org/debian','trixie',['main','non-free-firmware']),('https://deb.debian.org/debian','trixie-updates',['main','non-free-firmware']),('https://security.debian.org/debian-security','trixie-security',['main','non-free-firmware'])]:
        folder=a.output/suite;folder.mkdir(exist_ok=True)
        try:
            release=folder/'InRelease'
            if not a.offline:download(f'{origin}/dists/{suite}/InRelease',release)
            clear=folder/'Release.verified';clear.unlink(missing_ok=True)
            check=subprocess.run(['gpgv','--keyring',str(a.keyring.resolve()),'--output',str(clear),str(release)],capture_output=True,text=True)
            (folder/'signature-verification.txt').write_text(check.stderr)
            if check.returncode:raise ValueError('InRelease signature verification failed')
            metadata=parse(clear.read_text());hashes={}
            for line in metadata['SHA256'].splitlines():
                if line.strip():digest,size,name=line.split();hashes[name]=(digest,int(size))
            for component in components:
                index=f'{component}/source/Sources.xz'
                if index not in hashes:continue
                dest=folder/(component+'-Sources.xz')
                if not a.offline:download(f'{origin}/dists/{suite}/{index}',dest)
                expected,size=hashes[index]
                if dest.stat().st_size!=size or hashlib.sha256(dest.read_bytes()).hexdigest()!=expected:raise ValueError('Source index checksum mismatch')
                indexes.append({'suite':suite,'component':component,'sha256':expected,'signature':'verified'})
                text=lzma.decompress(dest.read_bytes()).decode()
                for block in text.split('\n\n'):
                    r=parse(block)
                    if not all(k in r for k in ['Package','Version','Directory','Checksums-Sha256']):continue
                    directory=PurePosixPath(r['Directory'])
                    if directory.is_absolute() or '..' in directory.parts:raise ValueError('Unsafe source directory')
                    files=[]
                    for line in r['Checksums-Sha256'].splitlines():
                        if not line.strip():continue
                        digest,size,name=line.split()
                        if '/' in name or name in {'.','..'}:raise ValueError('Unsafe filename')
                        files.append({'url':origin+'/'+str(directory)+'/'+name,'sha256':digest,'bytes':int(size),'filename':name})
                    found[(r['Package'],r['Version'])]={'source':r['Package'],'version':r['Version'],'index':suite+'/'+component,'files':files}
        except Exception as e:indexes.append({'suite':suite,'error':str(e),'signature':'FAILED_OR_UNAVAILABLE'})
    required=list(csv.DictReader(a.required.open(),delimiter='\t'));resolved=[];missing=[]
    for row in required:
        key=row['source'],row['source_version']
        if key in found:resolved.append(found[key])
        else:missing.append({'source':key[0],'version':key[1],'action':'Find matching historical signed Debian source index/archive; do not substitute another version'})
    report={'indexes':indexes,'required_source_versions':len(required),'resolved':resolved,'unresolved':missing,'source_archives_downloaded':0,'planned_bytes':sum(f['bytes']for r in resolved for f in r['files'])}
    (a.output/'source-download-plan.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps({'required':len(required),'resolved':len(resolved),'unresolved':len(missing),'planned_bytes':report['planned_bytes'],'index_results':indexes},indent=2))
if __name__=='__main__':main()

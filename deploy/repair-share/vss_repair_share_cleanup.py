# VSS_REPAIR_SHARE_V11
#!/usr/bin/env python3
"""Delete expired report snapshots through Storage API, not storage.objects SQL."""
import json, os, re, sys, urllib.request, urllib.error
from pathlib import Path
from urllib.parse import urlsplit

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None

def main():
    url=os.environ['VSS_SUPABASE_URL'].rstrip('/')
    u=urlsplit(url)
    if u.username or u.password or u.query or u.fragment or not (u.scheme=='https' or (u.scheme=='http' and u.hostname in ('localhost','127.0.0.1','::1'))):
        raise ValueError('Use HTTPS or loopback HTTP for Supabase')
    key=os.getenv('VSS_SUPABASE_SERVICE_ROLE_KEY')
    if not key:
        key=Path(os.environ['VSS_SUPABASE_SERVICE_ROLE_KEY_FILE']).read_text().strip()
    if not key: raise ValueError('Missing service role key')
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    def call(path,body,method='POST'):
        req=urllib.request.Request(url+path,json.dumps(body).encode(),{'Content-Type':'application/json','apikey':key,'Authorization':'Bearer '+key},method=method)
        with opener.open(req,timeout=90) as res:
            data=res.read()
        return json.loads(data) if data else None
    rows=call('/rest/v1/rpc/vss_repair_share_cleanup_take',{})
    if not isinstance(rows,list):raise ValueError('Unexpected cleanup response')
    done=failed=0
    for row in rows:
        try:
            ident=row['share_id']; paths=row['paths']
            if not re.fullmatch(r'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}',ident):raise ValueError('Invalid ID')
            if not isinstance(paths,list) or len(paths) not in (1,2,3,4,5,6):raise ValueError('Invalid path count')
            if len(paths)<=3:
                expected=[{ident+'/'+f'page-{i}.jpg' for i in range(1,len(paths)+1)}]
            else:
                expected=[{ident+'/'+name for name in ['report.pdf','report.zip','manifest.json']+[f'page-{i}.{ext}' for i in range(1,len(paths)-2)]} for ext in ('png','jpg')]
            if len(set(paths))!=len(paths) or set(paths) not in expected:raise ValueError('Invalid paths')
            try:call('/storage/v1/object/vss-repair-report-shares',{'prefixes':paths},'DELETE')
            except urllib.error.HTTPError as e: print('Storage API HTTP',e.code,file=sys.stderr)
            if call('/rest/v1/rpc/vss_repair_share_cleanup_done',{'p_id':ident}) is not True:raise ValueError('Deletion not confirmed')
            done+=1
        except Exception as e:
            print('Cleanup failed:',type(e).__name__,file=sys.stderr);failed+=1
    print(f'Repair share cleanup: removed={done} failed={failed}')
    return int(failed>0)

if __name__=='__main__':
    try:sys.exit(main())
    except Exception as exc:
        print('Cleanup error:',type(exc).__name__,file=sys.stderr);sys.exit(1)

"""Real server, isolated synthetic images. Includes an optional 100k fingerprint query."""
import argparse, io, random, sqlite3, time
from pathlib import Path
import requests
from PIL import Image, ImageDraw
from smoke import Harness

p = argparse.ArgumentParser()
p.add_argument('--exe', required=True, type=Path)
p.add_argument('--scale', type=int, default=0)
args = p.parse_args()
h = Harness(args.exe)

def image(width, quality=90, seed=1, fmt='JPEG'):
    rnd = random.Random(seed)
    im = Image.new('RGB', (960, 720), '#a1c9e9')
    draw = ImageDraw.Draw(im)
    for _ in range(60):
        x, y = rnd.randrange(960), rnd.randrange(720)
        draw.ellipse((x, y, x+rnd.randrange(50,300), y+rnd.randrange(40,220)),
                     fill=tuple(rnd.randrange(256) for _ in range(3)))
    out = io.BytesIO()
    im.resize((width,width*3//4)).save(out,fmt,quality=quality)
    return out.getvalue()

def upload(data, folder, name):
    task, _ = h.create(data, name=name, folder_id=folder)
    for offset in range(0, len(data), 1048576):
        h.chunk(task,data,offset)
    return h.finish(task)['asset_id']

def status(session=None):
    return (session or h.admin).get(h.url+'similar/status').json()

def wait():
    for _ in range(100):
        if status()['pending']=='0': return
        time.sleep(.1)
    raise AssertionError(status())

def find(session=None, **q):
    return h.post('similar/search',q,session=session)

def run():
    h.start()
    password=(h.home/'数据/initial-admin-password.txt').read_text(encoding='utf-8').strip()
    h.post('login',dict(username='admin',password=password))
    h.post('users',dict(username='reader',display_name='只读',password='Test12345',role='viewer'),status=201)
    reader=requests.Session()
    h.post('login',dict(username='reader',password='Test12345'),session=reader)
    h.post('similar/scan',dict(action='pause'),session=reader,status=403)
    h.post('similar/scan',dict(action='pause'))
    parent=h.post('folders',dict(name='家庭'),status=201)['id']
    a=h.post('folders',dict(name='相机',parent_id=parent),status=201)['id']
    b=h.post('folders',dict(name='微信',parent_id=parent),status=201)['id']
    private=h.post('folders',dict(name='个人'),status=201)['id']
    orig=image(960,fmt='PNG')
    first=upload(orig,a,'原图.png')
    second=upload(image(320,60),b,'压缩.jpg')
    other=upload(image(640,seed=3),b,'其他.jpg')
    secret=upload(image(480),private,'秘密.jpg')
    upload(orig,private,'精确重复.png')
    upload(b'broken',a,'broken.jpg')
    assert status()['pending']=='6' and not find()['items']
    assert find(recent=[first,second],summary=True)['waiting']=='2'
    assert find(reader,recent=[first,second],summary=True)['waiting']=='0'
    h.stop();h.start()
    h.post('login',dict(username='admin',password=password))
    assert status()['state']=='paused'
    h.post('similar/scan',dict(action='cancel'))
    assert status()['cancelled']=='6'
    h.post('similar/scan',dict(action='resume'))
    wait()
    assert status()['skipped']=='1',status()
    assert status(reader)['total']=='0' and not find(reader)['items']
    h.post('folders/'+parent+'/permissions',dict(policy='public',confirm_access_change=True))
    assert status(reader)['total']=='4'
    h.post('similar/search',dict(source=secret),session=reader,status=404)
    h.post('similar/search',dict(mode='invalid'),status=400)
    assert not find(folder_id=a)['items'] and not find(to='1')['items']
    assert not find(source=other,mode='loose')['items']
    assert find(folder_ids=a+','+b)['groups']==1
    assert find(source=first)['groups']==1
    assert find(recent=[second],summary=True)['groups']==1 and not find(recent=[other])['groups']
    result=find(reader,source=second)
    assert len(result['items'])==1,result
    group=result['items'][0]
    assert group['recommended_id']==first and {x['id'] for x in group['members']}=={first,second}
    assert len(find(folder_id=parent)['items'])==1
    assert len(find()['items'][0]['members'])==3
    pair=dict(first=first,second=second)
    h.post('similar/ignore',pair,session=reader)
    assert not find(reader)['items'] and find(reader,ignored=True)['groups']==1 and find(folder_id=parent)['groups']==1
    h.post('similar/ignore',dict(**pair,undo=True),session=reader)
    assert find(reader)['groups']==1
    def plan():
        keep,remove=find(folder_id=parent)['items'][0]['members']
        assert keep['id']==first and remove['id']==second
        return dict(type='image',folder_id=parent,keep_id=first,keep_stamp=keep['references']['stamp'],
                    confirm_references=True,confirm_different=True,remove=[dict(id=second,stamp=remove['references']['stamp'])])
    payload=plan()
    h.post('similar/trash',payload,session=reader,status=403)
    h.post('similar/ignore',pair)
    h.post('similar/trash',payload,status=409)
    h.post('similar/ignore',dict(**pair,undo=True))
    assert find(recent=[first],summary=True)['waiting']=='0'
    assert find(recent=[first],summary=True)['groups']==1
    h.post('similar/trash',{**payload,'confirm_different':False},status=400)
    h.post('duplicates/trash',payload,status=409)
    album=h.post('albums',dict(name='纪念'),status=201)['id']
    h.post('albums/'+album+'/add',dict(asset_ids=[second]))
    h.post('similar/trash',payload,status=409)
    payload=plan()
    db=sqlite3.connect(h.home/'数据/catalog.db')
    path=h.home/'数据'/db.execute('SELECT path FROM assets WHERE id=?',(first,)).fetchone()[0]
    path.write_bytes(b'X'*len(orig))
    h.post('similar/trash',payload,status=409)
    path.write_bytes(orig)
    assert not h.post('similar/trash',payload)['space_released']
    assert not find(reader)['items']
    h.post('assets/restore',dict(asset_ids=[second]))
    assert find(reader)['groups']==1
    h.post('folders/'+parent+'/permissions',dict(policy='private',confirm_access_change=True))
    assert not find(reader)['items']
    print('Photo similarity: scan restart, compressed image, scope, ACL, personal ignore, stale references, original verification and restore passed')
    # More than one page of candidates for one photo. Repeated anchors must never count as other members.
    sample=db.execute('SELECT ph,dh,w,h,color,detail FROM photo_prints WHERE asset_id=?',(first,)).fetchone()
    ids=[f'{i+2000000:048x}' for i in range(32)]
    for i,id_ in enumerate(ids):
        db.execute("INSERT INTO assets(id,sha256,size,path,name,mime,category,created,modified,state,metadata_scanned,preview) VALUES(?,?,1,'fixture','page.jpg','image/jpeg','image',1,1,'READY',1,'READY')",(id_,f'{i+2000000:064x}'))
        db.execute('UPDATE photo_prints SET version=1,ph=?,dh=?,w=?,h=?,color=?,detail=? WHERE asset_id=?', (*sample,id_))
    db.commit()
    # Each probe is three bits from the anchor, but six bits away from the other probe.
    for id_,mask in zip(ids[:2],(7,56)):
        db.execute('UPDATE photo_prints SET ph=? WHERE asset_id=?',(str(int(sample[0])^mask),id_))
    db.commit()
    groups=find(source=first)
    by_id={item['id']:item for group in groups['items'] for item in group['members']}
    assert first in by_id[ids[0]]['matched_ids'] and ids[1] not in by_id[ids[0]]['matched_ids']
    assert groups['last']==1 and len(groups['items'])==4
    tail=find(source=first,page=999)
    assert tail['page']==1 and len(tail['items'])==1
    assert {x['id'] for group in groups['items']+tail['items'] for x in group['members'][1:]}==set(ids+[second,secret])
    db.execute("UPDATE assets SET state='MISSING' WHERE path='fixture'")
    db.commit()
    if args.scale:
        rnd=random.Random(123)
        n=args.scale
        db.executemany("INSERT INTO assets(id,sha256,size,path,name,mime,category,created,modified,state,metadata_scanned,preview) VALUES(?,?,1,'fixture','x.jpg','image/jpeg','image',1,1,'READY',1,'READY')",
                       ((f'{i:048x}',f'{i:064x}') for i in range(n)))
        db.executemany('UPDATE photo_prints SET version=1,ph=?,dh=?,w=800,h=600,color=12345,detail=20 WHERE asset_id=?',
                       ((str(rnd.getrandbits(64)),str(rnd.getrandbits(64)),f'{i:048x}') for i in range(n)))
        db.commit()
        for mode in ('strict','loose'):
            start=time.monotonic()
            result=find(mode=mode,summary=True)
            assert result['groups']==1,result
            print(n,mode,'synthetic fingerprint query seconds',round(time.monotonic()-start,3))
    db.close()

if __name__=='__main__':
    try: run()
    finally: h.stop()

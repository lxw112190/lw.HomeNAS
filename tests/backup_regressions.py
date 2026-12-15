"""End-to-end regressions for backup verification, folder changes and calendar boundaries."""
import argparse
from datetime import datetime, timezone
from pathlib import Path
import sqlite3
import time

import requests
from playwright.sync_api import sync_playwright
from smoke import Harness

parser = argparse.ArgumentParser()
parser.add_argument('--exe', type=Path, required=True)
h = Harness(parser.parse_args().exe)
data = h.home/'数据'


def get(path, session=None):
    response = (session or h.admin).get(h.url+path, timeout=10)
    response.raise_for_status()
    return response.json()


def folder(name):
    return h.post('folders', {'name':name}, status=201)['id']


def move(asset, src, dst):
    h.post('folders/'+src+'/move', dict(asset_ids=[asset], target_id=dst, confirm_access_change=True))


def finish(task, content):
    assert task['state'] == 'UPLOADING' and not task['already_present']
    h.chunk(task, content, 0)
    return h.finish(task)['asset_id']


def upload(content, dst, **options):
    task, body = h.create(content, name='fixture.txt', folder_id=dst, **options)
    return finish(task, content), task['id'], body


def path(asset):
    with sqlite3.connect(data/'catalog.db') as db:
        relative = db.execute('SELECT path FROM assets WHERE id=?',(asset,)).fetchone()[0]
    result = (data/relative).resolve()
    assert data.resolve() in result.parents
    return result


def browser_checks(password):
    a = folder('moved')
    upload(b'summer', a, modified=str(int(datetime(2026,7,1,4,30,tzinfo=timezone.utc).timestamp()*1000)))
    upload(b'winter', a, modified='1705700000000')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',headless=True)
        page = browser.new_page(timezone_id='America/New_York')
        page.set_default_timeout(10000)
        page.clock.set_fixed_time(datetime(2026,1,15,tzinfo=timezone.utc))
        page.goto(h.url.replace('api/v1/', ''))
        page.locator('#username').fill('admin')
        page.locator('#password').fill(password)
        page.locator('#login-form button.primary').click()
        page.locator('#shell').wait_for(state='visible')
        page.locator('[data-home-type="file"]').click()
        page.wait_for_selector('#timeline-year option[value="2026"]',state='attached')
        page.select_option('#timeline-year','2026')
        page.wait_for_function("()=>document.querySelectorAll('#library [data-item]').length===1")
        assert page.locator('#timeline-month option').evaluate_all('els=>els.map(e=>e.value)') == ['', '07']
        with page.expect_response(lambda r:'assets?' in r.url and 'from=' in r.url) as resp:
            page.select_option('#timeline-month','07')
        assert len(resp.value.json()['items']) == 1
        page.evaluate("navigate('home')")
        page.locator('[data-home-type="file"]').click()
        page.wait_for_function("()=>document.querySelectorAll('#library [data-item]').length===2")
        assert page.evaluate("HomeNasTimeline.query()") == {}
        h.check(True,'summer midnight is in July and overview resets date range')

        local = h.home/'moved.txt'
        local.write_bytes(b'web replay')
        for n in range(2):
            page.locator('#file-input').set_input_files(local)
            page.wait_for_function("()=>state.files[0]?.state==='READY'")
            items = get('folders/default/items')['items']
            assert len(items)==1 and path(items[0]['id']).read_bytes()==local.read_bytes()
            if n == 0:
                old = items[0]['id']
                move(old, 'default', a)
                page.reload()
                page.locator('#shell').wait_for(state='visible')
        assert old != items[0]['id'] and old in [x['id'] for x in get('folders/'+a+'/items')['items']]
        h.check(True,'reselect after move and browser reload creates an independent destination copy')
        browser.close()


def backup_checks():
    a,b = folder('A'),folder('B')
    original, task, body = upload(b'good',a)
    damaged = path(original)
    damaged.write_bytes(b'evil')
    h.post('admin/health/start',{'rate_mib':16})
    for _ in range(150):
        if get('admin/library-maintenance')['health']['state']=='COMPLETED':
            break
        time.sleep(.1)
    assert any(x['asset_id']==original and x['issue']=='HASH_MISMATCH' for x in get('admin/health/results')['items'])
    assert get('uploads/'+task)['state']=='ERROR'
    assert h.post('sources/status',dict(task_ids=[task],folder_id=a))['items'][0]['state']=='MISSING'
    renewed = h.post('uploads',body,status=201)
    assert renewed['id'] != task
    repaired = finish(renewed,b'good')
    assert path(repaired).read_bytes()==b'good' and damaged.read_bytes()==b'evil'
    assert h.post('uploads',body,status=201)['id']==renewed['id']
    path(repaired).write_bytes(b'bad!')
    fresh, _ = h.create(b'good',folder_id=a)
    assert path(finish(fresh,b'good')).read_bytes()==b'good'
    h.check(True,'same-length corruption never deduplicates, with or without a health scan')

    first,_,_ = upload(b'mixed',a)
    second,_,_ = upload(b'mixed',b)
    move(second,b,a)
    chosen, replay = h.create(b'mixed',folder_id=a)
    h.post('assets/trash',dict(asset_ids=[chosen['asset_id']]))
    active = h.post('uploads',replay,status=201)
    assert active['already_present'] and not active['trashed']
    assert {active['asset_id'],chosen['asset_id']}=={first,second}
    h.post('assets/trash',dict(asset_ids=[active['asset_id']]))
    same,_ = h.create(b'mixed',folder_id=a)
    assert same['trashed'] and not same['already_present']
    independent,_,_ = upload(b'mixed',b)
    assert independent not in {first,second} and get('folders/'+b+'/items')['items'][0]['id']==independent
    assert {first,second} <= {item['id'] for item in get('trash')['items']}
    h.check(True,'active copy wins and trash is scoped to its destination')

    member = h.post('users',dict(username='editor',display_name='editor',role='member',password='test123'),status=201)
    session = requests.Session()
    h.post('login',dict(username='editor',password='test123'),session=session)
    def grant(level):
        h.post('folders/'+b+'/permissions',dict(policy='restricted',grants=[dict(user_id=member['id'],level=level)],confirm_access_change=True))
    grant(2)
    h.post('assets/trash',dict(asset_ids=[independent]),session=session)
    assert get('trash',session)['items'][0]['can_restore']
    grant(1)
    assert not get('trash',session)['items'][0]['can_restore']
    h.post('assets/restore',dict(asset_ids=[independent]),session=session,status=403)
    h.check(True,'restore flag follows current write permission')


def interrupted_uploads(password):
    f = folder('legacy')
    destination = folder('recovered')
    other = requests.Session()
    h.post('login',dict(username='editor',password='test123'),session=other)
    tasks = []
    for phase in ('VERIFYING','COMMITTING'):
        content = phase.encode()
        t,_ = h.create(content,name=phase+".bin",folder_id=f)
        h.chunk(t,content,0)
        tasks.append((t['id'],phase))
    h.stop()
    with sqlite3.connect(data/'catalog.db') as db:
        for ident,phase in tasks:
            db.execute('UPDATE uploads SET state=? WHERE id=?',(phase,ident))
        # Reproduce a crash after the original was renamed, before folder commit.
        asset = 'c'*48
        renamed = 'storage/originals/'+asset+'.bin'
        ident = tasks[1][0]
        (data/'storage/uploads'/(ident+'.part')).rename(data/renamed)
        db.execute("INSERT INTO assets(id,sha256,size,path,name,mime,category,created,modified,state) "
                   "SELECT ?,sha256,size,?,name,'application/octet-stream','file',created,modified,'COMMITTING' FROM uploads WHERE id=?",
                   (asset,renamed,ident))
        db.execute('UPDATE uploads SET asset_id=? WHERE id=?',(asset,ident))
        db.execute('UPDATE folders SET deleted=1 WHERE id=?',(f,))
    h.start()
    for ident,phase in tasks:
        task = get('uploads/'+ident)
        assert task['state']=='ERROR' and task['error']=='FOLDER_UNAVAILABLE'
        source = data/renamed if phase=='COMMITTING' else data/'storage/uploads'/(ident+'.part')
        assert source.read_bytes()==phase.encode()
        endpoint = 'uploads/'+ident+'/recover-destination'
        h.post(endpoint,dict(folder_id='default'),session=other,status=403)
        h.post(endpoint,dict(folder_id=f),status=409)
        if phase=='VERIFYING':
            with sync_playwright() as pw:
                browser=pw.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',headless=True)
                page=browser.new_page()
                page.set_default_timeout(8000)
                page.goto(h.url.replace('api/v1/', ''))
                page.locator('#username').fill('admin')
                page.locator('#password').fill(password)
                page.locator('#login-form button.primary').click()
                page.locator('#shell').wait_for(state='visible')
                page.evaluate("navigate('transfers')")
                page.locator('#server-tasks .task').filter(has_text='VERIFYING.bin').get_by_role('button',name='重新选择目录并入库').click()
                page.locator('dialog[open] .folder-tree-row button').filter(has_text='recovered').click()
                with page.expect_response(lambda r:endpoint in r.url) as response:
                    page.locator('dialog[open]').get_by_role('button',name='确定',exact=True).click()
                assert response.value.status==202
                browser.close()
        else:
            h.post(endpoint,dict(folder_id=destination),status=202)
        for _ in range(100):
            result=get('uploads/'+ident)
            if result['state'] in ('ERROR','READY'):
                break
            time.sleep(.05)
        assert result['state']=='READY' and result['effective_folder_id']==destination
        assert path(result['asset_id']).read_bytes()==phase.encode()
        h.post(endpoint,dict(folder_id='default'),status=409)
    assert len(get('folders/'+destination+'/items')['items'])==2
    h.check(True,'legacy verification and commit both recover only to a destination chosen by the uploader')


try:
    h.start()
    password = (data/'initial-admin-password.txt').read_text(encoding='utf-8').strip()
    h.post('login',dict(username='admin',password=password))
    browser_checks(password)
    backup_checks()
    interrupted_uploads(password)
finally:
    h.stop()

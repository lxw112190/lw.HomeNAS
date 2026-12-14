"""Real Chrome and isolated Windows NAS. No user files or production library."""
from playwright.sync_api import sync_playwright
from similar import h, image

try:
    h.start()
    password=(h.home/'数据/initial-admin-password.txt').read_text(encoding='utf-8').strip()
    h.post('login',dict(username='admin',password=password))
    paths=[h.home/'相机原图.png',h.home/'微信下载.jpg']
    paths[0].write_bytes(image(960,fmt='PNG'))
    paths[1].write_bytes(image(320,60))
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=r'C:\Program Files\Google\Chrome\Application\chrome.exe',headless=True)
        page=browser.new_page(viewport={'width':1280,'height':880})
        page.set_default_timeout(10000)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(h.url.replace('api/v1/',''))
        page.locator('#username').fill('admin')
        page.locator('#password').fill(password)
        page.locator('#login-form button.primary').click()
        page.locator('#shell').wait_for(state='visible')
        page.locator('#file-input').set_input_files(paths)
        page.locator('#upload-similar').click()
        dialog=page.locator('.similar-dialog')
        dialog.locator('.similar-photo').first.wait_for()
        assert dialog.locator('.similar-photo').count()==2
        assert dialog.locator('.is-keeper strong').inner_text()==paths[0].name
        assert not dialog.locator('input[type=checkbox]:checked').count()
        for width,height in [(1280,880),(320,640),(640,320)]:
            page.set_viewport_size({'width':width,'height':height})
            assert dialog.evaluate('d=>d.scrollWidth<=d.clientWidth+1'),width
            page.screenshot(path=str(h.home/f'similar-{width}.png'))
        page.set_viewport_size({'width':1280,'height':880})
        radios=dialog.locator('input[type=radio]')
        dialog.locator('input[type=checkbox]:enabled').check()
        radios.last.check()
        assert not dialog.locator('input[type=checkbox]:checked').count()
        assert dialog.locator('button.action-danger').is_disabled()
        assert dialog.locator('.is-keeper strong').inner_text()==paths[1].name
        dialog.get_by_role('button',name='放大对比',exact=True).click()
        assert page.locator('.compare-grid strong').first.inner_text()==paths[1].name
        page.wait_for_function('()=>[...document.querySelectorAll(".compare-grid img")].filter(x=>x.naturalWidth>0).length===2')
        page.locator('.compare-grid .photo-controls button').nth(1).click()
        page.get_by_text('关闭对比',exact=True).click()
        dialog.get_by_role('button',name='忽略这对',exact=True).click()
        dialog.get_by_text('已分析的照片中未找到相似候选。').wait_for()
        dialog.get_by_text('关闭',exact=True).click()
        page.evaluate('navigate("home")')
        page.locator('#home-similar').click()
        dialog.get_by_text('已忽略',exact=True).click()
        dialog.get_by_text('取消忽略',exact=True).click()
        dialog.get_by_text('当前范围没有忽略记录。').wait_for()
        dialog.get_by_text('返回相似照片',exact=True).click()
        dialog.locator('input[type=checkbox]:enabled').check()
        dialog.locator('button.action-danger').click()
        page.locator('dialog.collection-dialog').get_by_text('取消',exact=True).click()
        dialog.locator('button.action-danger').click()
        page.locator('dialog.collection-dialog').get_by_text('确定',exact=True).click()
        dialog.get_by_text('已分析的照片中未找到相似候选。').wait_for()
        dialog.get_by_text('关闭',exact=True).click()
        trash=h.admin.get(h.url+'trash').json()['items']
        assert len(trash)==1 and trash[0]['name']==paths[1].name,trash
        h.post('assets/restore',dict(asset_ids=[trash[0]['id']]))
        items=h.admin.get(h.url+'assets').json()['items']
        for item in items:
            assert h.admin.get(h.url+'assets/'+item['id']+'/original').content==(h.home/item['name']).read_bytes()
        page.locator('#recent [data-item]').first.click()
        page.locator('#preview-similar').click()
        dialog.locator('.similar-photo').first.wait_for()
        assert not errors,errors
        browser.close()
        print('Chrome photo upload, reminder, responsive controls, comparison, ignore/undo, confirmation, restore and preview passed',h.home)
finally:
    h.stop()

'use strict';
const $=id=>document.getElementById(id);
const state={info:null,me:null,overview:null,page:'home',type:'all',cursor:'',files:[],paused:false,active:0,uploadFolder:{id:'default',name:'默认文件夹'},uploadRevision:0};
const labels={TRASHED:'已在回收站 · 需恢复',UPLOADING:'等待上传 / 可续传',VERIFYING:'完整文件校验中',COMMITTING:'正在入库',READY:'已备份到电脑',ERROR:'需要处理',CANCELLED:'已取消',HASHING:'计算文件摘要',SENDING:'正在上传',PAUSED:'已暂停'};
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function bytes(value){let n=Number(value||0);const units=['B','KB','MB','GB','TB'];let i=0;while(n>=1024&&i<units.length-1){n/=1024;i++;}return `${n.toFixed(i?(n<10?2:1):0)} ${units[i]}`;}
function date(value){const n=Number(value);if(!Number.isFinite(n)||n<=0)return '未记录';const d=new Date(n);return Number.isNaN(d.getTime())?'未记录':d.toLocaleDateString('zh-CN');}
function toast(message){$('toast').textContent=message;$('toast').classList.remove('hidden');clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').classList.add('hidden'),4500);}
function error(message){$('global-error').textContent=message;$('global-error').classList.remove('hidden');}
function showAuth(){globalThis.HomeNasSimilar?.reset();globalThis.HomeNasDuplicates?.reset();globalThis.HomeNasMaintenance?.reset();globalThis.HomeNasTimeline?.reset();globalThis.HomeNasLibraryTools?.reset();cancelRename();collectionView.reset();state.uploadRevision++;resetUploadDestination();state.paused=true;state.files.forEach(t=>t.controller?.abort());state.files=[];state.nextCandidate=0;state.localPage=0;taskCursors=[''];taskIndex=0;taskNext='';renderLocal();$('server-tasks').replaceChildren();$('user-list').replaceChildren();state.editingUser=null;if($('preview').open)closePreview();if($('user-editor').open)$('user-editor').close();$('edit-password').value='';$('password').value='';$('create-user-form').reset();$('password-form').reset();state.me=null;$('recent').replaceChildren();$('library').replaceChildren();$('shell').classList.add('hidden');$('auth').classList.remove('hidden');}
async function api(path,options={}){
  const {signal,timeout=20000,...rest}=options,controller=new AbortController();
  const abort=()=>controller.abort();if(signal?.aborted)throw new DOMException('Paused','AbortError');signal?.addEventListener('abort',abort,{once:true});
  const revision=state.uploadRevision,timer=setTimeout(abort,timeout);
  try{
    const response=await fetch(`./api/v1/${path}`,{credentials:'same-origin',cache:'no-store',...rest,signal:controller.signal});
    let data;try{data=await response.json();}catch{throw new Error(`服务器返回了无法识别的响应（${response.status}）`);}
    if(revision!==state.uploadRevision)throw new DOMException('登录身份已改变','AbortError');
    if(!response.ok){const e=new Error(data.message||`请求失败（${response.status}）`);e.status=response.status;e.code=data.code;if(response.status===401&&path!=='login')showAuth();throw e;}
    return data;
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
const post=(path,value={},options={})=>api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(value),...options});
function node(tag,className,text){const n=document.createElement(tag);if(className)n.className=className;if(text!==undefined)n.textContent=text;return n;}
function empty(container,message){container.replaceChildren(node('div','empty',message));}
function navigate(page){
  if(page==='users'&&!state.me?.admin)return;
  state.page=page;document.querySelectorAll('.page').forEach(n=>n.classList.toggle('hidden',n.id!==`page-${page}`));
  document.querySelectorAll('[data-page]').forEach(n=>n.classList.toggle('active',n.dataset.page===page));
  $('page-title').textContent={home:'欢迎回家',library:'照片与文件',transfers:'备份任务',users:'用户管理',settings:'存储与设置'}[page];
  $('global-error').classList.add('hidden');
  if(page==='home'){globalThis.HomeNasSimilar?.overview();loadRecent().catch(e=>error(e.message));}
  if(page==='library')loadLibrary(false).catch(e=>error(e.message));
  if(page==='transfers')refreshTasks().catch(e=>error(e.message));
  if(page==='settings'){globalThis.HomeNasLibraryTools?.refresh();globalThis.HomeNasMaintenance?.refresh().catch(e=>error(e.message));}
  if(page==='users')loadUsers().catch(e=>error(e.message));
  window.scrollTo(0,0);
}
async function entered(){
  state.me=await api('me');$('auth').classList.add('hidden');$('shell').classList.remove('hidden');
  state.uploadRevision++;resetUploadDestination();
  document.querySelectorAll('.admin-only').forEach(n=>n.classList.toggle('hidden',!state.me.admin));
  document.querySelectorAll('.upload-only').forEach(n=>n.classList.toggle('hidden',!state.me.can_upload));
  $('account-name').textContent=`${state.me.display_name} · ${roleNames[state.me.role]}`; $('profile-summary').textContent=`${state.me.username} · ${state.me.display_name} · ${roleNames[state.me.role]}`;
  $('transport-warning').classList.toggle('hidden',!state.info.insecure_lan);
  await Promise.all([refreshOverview(),loadRecent()]);navigate('home');
}
async function refreshOverview(){
  const owner=state.me?.user_id,revision=state.uploadRevision;const data=await api('overview');if(owner!==state.me?.user_id||revision!==state.uploadRevision)return;state.overview=data;renderHomeOverview(data);globalThis.HomeNasSimilar?.overview();
  $('stat-files').textContent=Number(data.library.files).toLocaleString();$('stat-bytes').textContent=bytes(BigInt(data.library.bytes)+BigInt(data.retained_trash?.bytes||data.trash?.bytes||'0'));$('stat-free').textContent=bytes(data.available);$('stat-active').textContent=data.transfers.active;
  $('stat-reserved').textContent=`待上传预留 ${bytes(data.transfers.reserved)}`;$('data-path').textContent=(data.data_dir||'仅管理员可查看');$('certificate-hash').textContent=data.certificate_sha256;
  const addresses=$('addresses');addresses.replaceChildren();
  for(const ip of data.addresses){if(ip==='127.0.0.1')continue;const link=node('a','',`https://${ip}:${data.https_port}/`);link.href=link.textContent;link.target='_blank';link.rel='noopener';addresses.append(link);
    if(state.info.insecure_lan){const test=node('a','',`HTTP 联调：http://${ip}:${data.http_port}/`);test.href=`http://${ip}:${data.http_port}/`;test.target='_blank';test.rel='noopener';addresses.append(test);}}
  if(!addresses.childNodes.length)addresses.append(node('p','', '暂未检测到局域网 IPv4 地址。'));
  $('connection').textContent='电脑已连接';
}
function mediaCard(item){
  const card=node('button','media-card');card.dataset.assetId=item.id;card.dataset.item=JSON.stringify(item);card.dataset.category=item.category;card.type='button';const thumb=node('div','media-thumb');
  if(['image','video'].includes(item.category)&&item.preview==='READY'){
    const image=document.createElement('img');image.loading='lazy';image.decoding='async';image.alt=item.name;image.src=`./api/v1/assets/${item.id}/thumbnail`;
    image.addEventListener('error',()=>thumb.replaceChildren(HomeNasIcons.icon(item.name)),{once:true});thumb.append(image);
  }else thumb.append(HomeNasIcons.icon(item.name));
  if(item.category==='video')thumb.append(node('small','video-badge','▶ 视频'));
  card.append(thumb,node('span','media-name',item.name),node('span','media-meta',`${bytes(item.size)} · ${date(item.timeline_time||item.taken||item.modified||item.created)}`));card.addEventListener('click',()=>preview(item));return card;
}
function trashCard(item){
 const card=node('article','trash-card');card.dataset.assetId=item.id;card.dataset.item=JSON.stringify(item);card.dataset.category=item.category;card.dataset.caption=item.name;
 const thumb=node('button','trash-preview');thumb.type='button';thumb.setAttribute('aria-label','预览回收站图片 '+item.name);
 if((item.category==='image'||item.category==='video'&&item.preview==='READY')&&!item.purging){const image=document.createElement('img');image.src=`./api/v1/trash/${item.id}/thumbnail`;image.loading='lazy';image.alt=item.name;image.onerror=()=>{thumb.textContent='暂无预览';thumb.disabled=true;};thumb.append(image);thumb.onclick=()=>{const d=node('dialog','collection-dialog trash-preview-dialog'),title=node('h3','',item.name),full=document.createElement('img'),close=node('button','secondary','关闭');full.src=image.src;full.alt=item.name;close.onclick=()=>d.close();d.append(title,full,close);document.body.append(d);d.addEventListener('close',()=>d.remove(),{once:true});d.showModal();};}else{thumb.textContent='暂无预览';thumb.disabled=true;}
 card.append(thumb,node('strong','',item.name),node('p','',`${bytes(item.size)} · 删除于 ${detailedDate(item.deleted_at)}`));const actions=node('div','trash-actions'),restore=node('button','action-restore','恢复');restore.disabled=item.can_restore===false;restore.onclick=async()=>{restore.disabled=true;try{await post('assets/restore',{asset_ids:[item.id]});await loadLibrary(false);refreshOverview().catch(()=>{});}catch(e){error(e.message);restore.disabled=false;}};actions.append(restore);if(item.purging)card.append(node('p','','删除已开始，可继续清理。'));if(item.can_purge){const purge=node('button','action-danger',item.purging?'继续清理':'彻底删除');purge.onclick=()=>purgeFile(item,purge);actions.append(purge);}card.append(actions);return card;
}
function renderTimeline(area,items,order){
 area.classList.add('timeline');let previous='';let grid;
 for(const item of items){const time=order==='timeline'?(item.timeline_time||item.modified||item.created):item.created,key=date(time)||'未知日期';
  if(key!==previous){const section=node('section','timeline-day');section.append(node('h2','timeline-heading',key));grid=node('div','timeline-grid');section.append(grid);area.append(section);previous=key;}
  grid.append(mediaCard(item));
 }
}
function metadataText(item){return `${item.mime||item.category} · ${bytes(item.size)} · 文件时间 ${date(item.modified)||'未知'} · 入库 ${date(item.created)}`;}
let recentGeneration=0;
async function loadRecent(){const revision=state.uploadRevision,owner=state.me?.user_id,generation=++recentGeneration;const data=await api('assets');if(revision!==state.uploadRevision||owner!==state.me?.user_id||generation!==recentGeneration)return;const area=$('recent');area.replaceChildren();data.items.slice(0,8).forEach(x=>area.append(mediaCard(x)));if(!data.items.length)empty(area,'还没有文件。选几张照片，开始第一次备份。');}
let libraryCursors=[''],libraryIndex=0,libraryGeneration=0,libraryContext='';
async function loadLibrary(next=false,previous=false,keepPage=false,jump=''){
 if(collectionView.active())return collectionView.load(next,previous,keepPage,jump);const view=collectionView.timeline();
 if(libraryContext!==view.key){libraryContext=view.key;libraryCursors=[''];libraryIndex=0;state.cursor='';next=previous=keepPage=false;}
 const generation=++libraryGeneration;let target=Math.max(0,previous?libraryIndex-1:next?libraryIndex+1:keepPage?libraryIndex:0),before=jump==='last'?'@last':previous?(libraryCursors[target]??'@page:'+target):next?state.cursor:keepPage?(libraryCursors[target]??'@page:'+target):'';
 const order=$('library-order').value,membership=collectionView.query();
 const query=new URLSearchParams({type:state.type,q:$('search').value,sort:$('library-sort')?.value||'',before:before||'',limit:'48',order,...membership,...(order==='timeline'?globalThis.HomeNasTimeline?.query?.()||{}:{})});$('library-status').textContent='正在加载…';collectionView.loading(true,view);$('load-more').disabled=true;$('library-prev').disabled=true;
 try{const data=await api((order==='trash'?'trash?':'assets?')+query);if(generation!==libraryGeneration||collectionView.active()||!collectionView.matches(view))return;if(keepPage&&target>0&&!data.items.length)return loadLibrary(false);if(Number.isInteger(data.page_index))target=data.page_index;if(!next&&!previous&&!keepPage)libraryCursors=[''];libraryIndex=target;libraryCursors[target]=before||'';state.cursor=data.next;
 if(collectionView.query().album_id&&data.membership_album_id!==collectionView.query().album_id)throw new Error('图集标记需要电脑服务1.0.2，请先升级电脑端');const area=$('library');area.replaceChildren();if($('library-order').value==='trash'){area.classList.remove('timeline');for(const item of data.items)area.append(trashCard(item));}else if($('library-sort')?.value){area.classList.remove('timeline');data.items.forEach(item=>area.append(mediaCard(item)));}else renderTimeline(area,data.items,$('library-order').value);if(!data.items.length)empty(area,'没有找到对应文件。');$('load-more').classList.remove('hidden');$('library-status').textContent=`第 ${target+1} 页 · ${data.items.length} 项`;
 }catch(e){if(generation===libraryGeneration&&collectionView.matches(view)){empty($('library'),'加载失败，请点击“刷新列表”重试。');$('library-status').textContent='加载失败：'+e.message;}throw e;}finally{if(generation===libraryGeneration){collectionView.loading(false,view);if(collectionView.matches(view)&&!collectionView.active())collectionView.paging(!!libraryIndex,!!state.cursor);}}
}
let previewGeneration=0,previewController=null,photoZoom=null;
function detailedDate(value){return Number(value)>0?new Date(Number(value)).toLocaleString('zh-CN'):'未提供';}
function previewDetails(item,image=null,runtime=''){
 const details=$('preview-details');details.replaceChildren();
 const rows=[['文件名',item.name],['大小',bytes(item.size)],['格式',item.mime],['尺寸',image?.width?`${image.width} × ${image.height}`:runtime||'未提供'],['排序时间来源',Number(item.taken)>0?'EXIF拍摄时间':Number(item.modified)>0?'文件时间':'入库时间'],['文件修改时间',detailedDate(item.modified)],['入库时间',detailedDate(item.created)],['SHA256',item.sha256]];
 if(item.category==='image'||item.mime?.startsWith('image/')){const e=image?.exif||{};rows.push(['拍摄时间',e.taken_at],['相机',[e.camera_make,e.camera_model].filter(Boolean).join(' ')],['镜头',e.lens_model],['ISO',e.iso],['曝光时间',e.exposure_seconds?`${Number(e.exposure_seconds.toPrecision(5))} 秒`:null],['光圈',e.f_number?`f/${Number(e.f_number.toPrecision(4))}`:null],['焦距',e.focal_length_mm?`${Number(e.focal_length_mm.toPrecision(5))} mm`:null]);}
 for(const [label,value] of rows)details.append(node('dt','',label),node('dd','',value===undefined||value===null||value===''?'未提供':String(value)));
}
function preview(item){
  for(const media of $('preview-content').querySelectorAll('audio,video')){media.pause();media.removeAttribute('src');media.load();}
  photoZoom?.destroy();photoZoom=null;
  const scope=document.querySelector(`#library [data-asset-id="${item.id}"]`)?'#library':'#recent';const neighbors=[...document.querySelectorAll(scope+' [data-item]')].map(n=>JSON.parse(n.dataset.item));const at=neighbors.findIndex(n=>n.id===item.id);for(const [id,offset] of [['preview-prev',-1],['preview-next',1]]){$(id).disabled=at<0||!neighbors[at+offset];$(id).onclick=()=>neighbors[at+offset]&&preview(neighbors[at+offset]);}
  $('move-file').hidden=$('trash-file').hidden=!item.can_rename;$('move-file').onclick=()=>collectionView.moveAsset(item).catch(e=>error(e.message));$('trash-file').onclick=()=>trashFiles([item.id]);
  const similarButton=$('preview-similar');
  if(similarButton){similarButton.hidden=item.category!=='image';similarButton.onclick=()=>{closePreview();HomeNasSimilar.open(null,item);};}
  $('rename-file').hidden=!item.can_rename;$('rename-file').onclick=()=>renameFile(item);const generation=++previewGeneration;previewController?.abort();previewController=new AbortController();let imageDetails=null,runtimeSize='';previewDetails(item);$('preview-metadata-state').textContent=item.mime.startsWith('image/')?'正在读取原图元数据…':'';
  $('preview-metadata').open=false;let requestedMetadata=false;$('preview-metadata').ontoggle=()=>{if(!$('preview-metadata').open||requestedMetadata)return;requestedMetadata=true;api(`assets/${item.id}/metadata`,{signal:previewController.signal}).then(data=>{if(generation!==previewGeneration)return;imageDetails=data.image;previewDetails(item,imageDetails,runtimeSize);$('preview-metadata-state').textContent=Object.keys(imageDetails?.exif||{}).length?'拍摄参数来自原图 EXIF，缺失字段不推测。':'原图未提供可读取的 EXIF 拍摄信息。';}).catch(e=>{if(generation===previewGeneration&&e.name!=='AbortError')$('preview-metadata-state').textContent='暂时无法读取拍摄信息；文件信息仍可查看。';});};
  const area=$('preview-content');area.replaceChildren();$('preview-title').textContent=item.name;$('preview-info').textContent=bytes(item.size);
  const location=$('preview-location');if(location){location.replaceChildren();api('assets/'+item.id+'/folders',{signal:previewController.signal}).then(data=>{if(generation!==previewGeneration)return;for(const folder of data.items){const b=node('button','link','所在目录：'+(folder.full_path||folder.name));b.onclick=()=>{closePreview();collectionView.openFolder(folder.id);};location.append(b);}}).catch(()=>{});}
  const url=`./api/v1/assets/${item.id}/original`;$('download-original').href=`${url}?download=1`;
  let media;
  if(item.mime.startsWith('image/')){media=document.createElement('img');media.alt=item.name;media.src=url;}
  else if(item.mime.startsWith('video/')){media=document.createElement('video');media.controls=true;media.preload='metadata';media.playsInline=true;media.src=url;}
  else if(item.mime.startsWith('audio/')){media=document.createElement('audio');media.controls=true;media.preload='metadata';media.src=url;}
  if(media){const info=()=>{if(generation!==previewGeneration)return;runtimeSize=media.naturalWidth?`${media.naturalWidth} × ${media.naturalHeight}`:media.videoWidth?`${media.videoWidth} × ${media.videoHeight}`:'';previewDetails(item,imageDetails,runtimeSize);$('preview-info').textContent=bytes(item.size)+(media.naturalWidth?` · ${media.naturalWidth}×${media.naturalHeight}`:media.videoWidth?` · ${media.videoWidth}×${media.videoHeight}`:'')+(Number.isFinite(media.duration)?` · ${Math.round(media.duration)} 秒`:'');};media.addEventListener('load',info);media.addEventListener('loadedmetadata',info);media.addEventListener('error',()=>{if(generation!==previewGeneration)return;photoZoom?.destroy();photoZoom=null;area.replaceChildren(node('p','', '当前浏览器无法预览此格式，可下载原文件。'));},{once:true});area.append(media);}
  else area.append(node('p','', '此文件已保存，可下载原文件查看。'));
  if(!$('preview').open)$('preview').showModal();if(media?.tagName==='IMG')photoZoom=new PhotoViewer(area,media);
}
function closePreview(){photoZoom?.destroy();photoZoom=null;++previewGeneration;previewController?.abort();previewController=null;for(const m of $('preview-content').querySelectorAll('audio,video')){m.pause();m.removeAttribute('src');m.load();}$('preview').close();$('preview-content').replaceChildren();}
function taskElement(task,local){
  const row=node('div','task'),left=node('div'),right=node('div','task-state');left.append(node('strong','',local?task.file.name:task.name));
  if(local||task.folder_name)left.append(node('small','task-destination','保存到：'+(local?task.effectiveFolderName||task.folderName||'默认文件夹':task.folder_name)+(local?task.folderWarning?' · '+task.folderWarning:'':task.folder_defaulted?' · 原目标已删除，已转存默认文件夹':'')));
  left.append(node('small','',local?`${bytes(task.offset)} / ${bytes(task.file.size)}${task.message?' · '+task.message:''}`:`${bytes(task.offset)} / ${bytes(task.size)} · ${date(task.updated)}${task.error?' · '+task.error:''}`));
  if(local&&task.duplicate&&task.state==='READY'){
    const detail=node('details','duplicate-upload-info'),summary=node('summary','','查看重复文件');detail.append(summary,node('small','',task.file.name+' → '+(task.existingName||'已有文件')+' · '+(task.effectiveFolderName||task.folderName||'默认文件夹')));
    const open=node('button','link','打开已有文件所在目录');open.type='button';open.onclick=()=>collectionView.openFolder(task.folderId);detail.append(open);left.append(detail);
  }
  const progress=document.createElement('progress');progress.max=100;progress.value=local?task.percent:Math.min(100,100*Number(task.offset)/Math.max(1,Number(task.size)));left.append(progress);
  right.textContent=labels[task.state]||task.state;
  if(!local&&task.state==='ERROR'&&task.error==='FOLDER_UNAVAILABLE'&&state.me?.can_upload&&task.user_id===state.me.user_id){
    const recover=node('button','link','重新选择目录并入库');
    recover.onclick=async()=>{
      const revision=state.uploadRevision;recover.disabled=true;
      try{
        const target=await collectionView.chooseFolder();
        if(!target||revision!==state.uploadRevision)return;
        if(!await collectionView.confirm('恢复上传任务？','将「'+task.name+'」重新校验并保存到「'+(target.full_path||target.name)+'」。请确认该目录的可见范围。'))return;
        if(revision!==state.uploadRevision)return;
        await post('uploads/'+task.id+'/recover-destination',{folder_id:target.id});
        await refreshTasks();scheduleTransferRefresh();toast('已提交重新校验，请查看任务状态。');
      }catch(e){if(revision===state.uploadRevision)error(e.message);}finally{recover.disabled=false;}
    };
    right.append(recover);
  }
  if(!local&&task.state==='UPLOADING'&&state.me?.can_upload){
    const cancel=node('button','link','取消未完成任务');
    cancel.onclick=async()=>{try{const localTask=state.files.find(x=>x.uploadId===task.id);if(localTask){localTask.cancelled=true;localTask.controller?.abort();}await post(`uploads/${task.id}/cancel`);await refreshTasks();await refreshOverview();toast('任务已取消，未入库的临时进度已丢弃。');}catch(e){error(e.message);}};
    right.append(cancel);
  }
  row.append(left,right);return row;
}
function renderLocal(){clearTimeout(state.renderTimer);state.renderTimer=setTimeout(drawLocal,120);}
function drawLocal(){
 const area=$('local-tasks'),filter=$('local-filter').value,items=state.files.filter(t=>filter==='all'||(filter==='ready'?t.state==='READY':filter==='failed'?['ERROR','CANCELLED','TRASHED'].includes(t.state):!['READY','ERROR','CANCELLED','TRASHED'].includes(t.state)));
 state.localPage=Math.min(state.localPage||0,Math.max(0,Math.ceil(items.length/50)-1));area.replaceChildren();for(const t of items.slice(state.localPage*50,state.localPage*50+50))area.append(taskElement(t,true));if(!items.length)empty(area,'当前筛选下没有文件。');
 const ready=state.files.filter(t=>t.state==='READY').length,duplicates=state.files.filter(t=>t.state==='READY'&&t.duplicate).length,failed=state.files.filter(t=>t.state==='ERROR').length;
 $('queue-summary').textContent=`共 ${state.files.length} 项 · 已完成 ${ready}（重复跳过 ${duplicates}） · 失败 ${failed} · 当前筛选 ${items.length} 项`;
 $('local-page').textContent=`第 ${state.localPage+1} / ${Math.max(1,Math.ceil(items.length/50))} 页`;$('local-prev').disabled=!state.localPage;$('local-next').disabled=(state.localPage+1)*50>=items.length;if($('local-first'))$('local-first').disabled=$('local-prev').disabled;if($('local-last'))$('local-last').disabled=$('local-next').disabled;
}
let taskCursors=[''],taskIndex=0,taskNext='',taskBusy=false,taskGeneration=0,taskFilter='';
async function refreshTasks(reset=false,direction=0,jump=''){
 const generation=++taskGeneration;taskBusy=true;if(taskFilter!==$('remote-filter').value){reset=true;taskFilter=$('remote-filter').value;}const owner=state.me?.user_id,revision=state.uploadRevision,filter=$('remote-filter').value;for(const id of ['remote-first','remote-prev','remote-next','remote-last'])if($(id))$(id).disabled=true;let target=reset?0:taskIndex+direction;const before=jump==='last'?'@last':reset?'':direction===1?taskNext:(taskCursors[target]??'@page:'+target);
 try{const query=new URLSearchParams({before,filter}),data=await api('tasks/page?'+query);if(generation!==taskGeneration||owner!==state.me?.user_id||revision!==state.uploadRevision||filter!==$('remote-filter').value)return;if(Number.isInteger(data.page_index))target=data.page_index;if(reset||jump)taskCursors=[''];taskIndex=target;taskCursors[target]=before;taskNext=data.next;const area=$('server-tasks');area.replaceChildren();data.items.forEach(t=>area.append(taskElement(t,false)));if(!data.items.length)empty(area,'当前页暂无任务。');$('remote-page').textContent=`第 ${taskIndex+1} 页 · ${data.items.length} 项`;}finally{if(generation===taskGeneration){taskBusy=false;$('remote-prev').disabled=!taskIndex;$('remote-next').disabled=!taskNext;if($('remote-first'))$('remote-first').disabled=!taskIndex;if($('remote-last'))$('remote-last').disabled=!taskNext;}}
}
function hashBlob(file,signal,onProgress,reusable){
  return new Promise((resolve,reject)=>{
    const worker=reusable||new Worker('./hash-worker.js');
    const stop=()=>{if(!reusable)worker.terminate();worker.onmessage=null;worker.onerror=null;signal?.removeEventListener('abort',abort);};
    const abort=()=>{worker.terminate();stop();reject(new DOMException('Paused','AbortError'));};
    if(signal?.aborted){abort();return;}signal?.addEventListener('abort',abort,{once:true});
    worker.onerror=()=>{stop();reject(new Error('文件摘要计算失败，请检查手机文件是否仍可访问'));};
    worker.onmessage=({data})=>{if(data.error){stop();reject(new Error(data.error));}else if(data.digest){stop();resolve(data.digest);}else onProgress?.(data.progress);};
    worker.postMessage({file});
  });
}
function renderUploadDestination(){
 $('upload-folder-name').textContent=state.uploadFolder.name;$('reset-upload-folder').hidden=state.uploadFolder.id==='default';
}
function resetUploadDestination(){state.uploadFolder={id:'default',name:'默认文件夹'};renderUploadDestination();}
async function chooseUploadDestination(){
 if(!state.me?.can_upload)return;const revision=state.uploadRevision,owner=state.me.user_id,button=$('choose-upload-folder');button.disabled=true;
 try{const folder=await collectionView.chooseFolder();if(revision!==state.uploadRevision||owner!==state.me?.user_id||!folder)return;state.uploadFolder={id:folder.id,name:folder.full_path||folder.name};renderUploadDestination();}
 catch(e){if(revision===state.uploadRevision)error(e.message);}finally{button.disabled=false;}
}
function openUpload(){navigate('transfers');$('choose-files').focus();}
function openUploadToFolder(folder){
 if(!state.me?.can_upload||!folder?.can_write)return;
 state.uploadFolder={id:folder.id,name:folder.full_path||folder.name};renderUploadDestination();openUpload();
}
function uploadPath(file){
 const path=file.webkitRelativePath||file.name,parts=path.split('/');parts.pop();
 if(parts.some(p=>!p||p==='.'||p==='..'||/[\\\x00-\x1f]/.test(p)||[...p].length>50||new TextEncoder().encode(p).length>160||p.trim()!==p||p==='默认文件夹'))throw Error('原文件夹名称不合法或超过50字：'+path);
 return parts;
}
function folderUploadResolver(base,valid){
 const pages=new Map();
 async function children(parent,refresh=false){
  if(!refresh&&pages.has(parent))return pages.get(parent);
  const items=[],seen=new Set();let before='';do{valid();const r=await api('folders?'+new URLSearchParams({parent_id:parent,before}));valid();items.push(...r.items);before=r.next||'';if(before&&seen.has(before))throw Error('目录分页重复，请重试');seen.add(before);}while(before);pages.set(parent,items);return items;
 }
 return async file=>{let folder=base;for(const name of uploadPath(file)){
  valid();let parent=folder.id,items=await children(parent),matches=items.filter(f=>f.name.toLowerCase()===name.toLowerCase());
  if(matches.length>1)throw Error('存在多个同名目标目录，请手动选择：'+name);
  let next=matches[0];if(!next){try{next=await post('folders',{name,parent_id:parent});valid();items.push(next);}catch(e){if(e.status!==409)throw e;items=await children(parent,true);next=items.find(f=>f.name.toLowerCase()===name.toLowerCase());if(!next)throw e;}}
  valid();if(!next.can_write)throw Error('无法写入原目录对应的文件夹：'+name);folder={...next,name:next.full_path||folder.name+' / '+name};
 }return folder;};
}
function uploadQueueKey(task){return JSON.stringify([task.folderId||'default',task.key]);}
async function chooseLocalFolderFiles(files){
 if(!files.length)return;const owner=state.me?.user_id,revision=state.uploadRevision,folder={...state.uploadFolder};
 const d=node('dialog','collection-dialog'),tree=node('div','folder-tree'),footer=node('div','collection-actions'),summary=node('p'),selected=new Set(files.map((_,i)=>i)),root={children:new Map(),indices:[]},checks=[];
 const preserve=node('input');preserve.type='checkbox';preserve.checked=$('preserve-folders').checked;const option=node('label','preserve-folders','按原文件夹目录上传（包含所选文件夹）');option.prepend(preserve);
 for(let i=0;i<files.length;i++){let branch=root;branch.indices.push(i);for(const part of (files[i].webkitRelativePath||files[i].name).split('/').slice(0,-1)){if(!branch.children.has(part))branch.children.set(part,{children:new Map(),indices:[]});branch=branch.children.get(part);branch.indices.push(i);}if(!branch.files)branch.files=[];branch.files.push(i);}
 function update(){summary.textContent=`已选 ${selected.size} / ${files.length} 项；保存到「${folder.name}」`;for(const {input,indices} of checks){const count=indices.reduce((n,i)=>n+selected.has(i),0);input.checked=count===indices.length;input.indeterminate=count>0&&count<indices.length;}ok.disabled=!selected.size;}
 function checkbox(parent,label,indices){const row=node('label','local-file-choice'),input=node('input');input.type='checkbox';input.onchange=()=>{for(const i of indices)if(input.checked)selected.add(i);else selected.delete(i);update();};checks.push({input,indices});row.append(input,document.createTextNode(label));parent.append(row);}
 function render(branch,box){for(const [name,child] of branch.children){const details=node('details'),heading=node('summary'),content=node('div','folder-tree-children');checkbox(heading,name+' · '+child.indices.length+' 项',child.indices);details.append(heading,content);details.ontoggle=()=>{if(details.open&&!details.dataset.loaded){details.dataset.loaded='true';render(child,content);update();}};box.append(details);}let at=0;const more=node('button','secondary','更多文件');more.type='button';function page(){for(const i of (branch.files||[]).slice(at,at+100))checkbox(box,files[i].name,[i]);at+=100;more.remove();if(at<(branch.files||[]).length)box.append(more);update();}more.onclick=page;page();}
 const ok=node('button','primary','上传所选文件'),cancel=node('button','secondary','取消');ok.type=cancel.type='button';cancel.onclick=()=>d.close();ok.onclick=()=>d.close('upload');footer.append(cancel,ok);d.append(node('h3','','选择文件 · 目录树'),summary,option,tree,footer);document.body.append(d);render(root,tree);update();
 const confirmed=await new Promise(resolve=>{d.addEventListener('close',()=>{resolve(d.returnValue==='upload');d.remove();},{once:true});d.showModal();});
 if(!confirmed||owner!==state.me?.user_id||revision!==state.uploadRevision)return;
 if(folder.id!==state.uploadFolder.id){toast('目标文件夹已改变，请重新选择文件。');return;}
 await addFiles(files.filter((_,i)=>selected.has(i)),{preserveFolders:preserve.checked});
}
function checkUploadContext(task,signal){
 if(signal.aborted||state.paused||!state.me?.can_upload||task.owner!==state.me.user_id||task.revision!==state.uploadRevision)throw new DOMException('Paused','AbortError');
}
function acceptUploadDestination(task,remote){
 const requested=task.folderId||'default';
 if(remote.folder_id!==undefined&&remote.folder_id!==requested||requested!=='default'&&(!remote.folder_id||!remote.effective_folder_id))throw new Error('服务器未确认此任务的目标文件夹，请升级电脑服务后重试。');
 const actual=remote.effective_folder_id||requested;
 if(actual!==requested&&!(actual==='default'&&remote.folder_defaulted===true))throw new Error('服务器返回的保存文件夹与任务不一致，上传已停止。');
 task.effectiveFolderName=remote.folder_name||(actual==='default'?'默认文件夹':task.folderName);
 task.folderWarning=remote.folder_defaulted?'原目标已删除，已转存默认文件夹':'';
}
async function addFiles(files,options={}){
 if(!state.me?.can_upload){toast('当前账号为只读，不能上传。');return;}if(state.importing){toast('正在整理上一批文件，请稍候再添加。');return;}
 if(!files.length)return;const folder={...state.uploadFolder},owner=state.me.user_id,revision=state.uploadRevision;
 state.importing=true;state.importCancelled=false;if($('cancel-import'))$('cancel-import').hidden=false;let count=0,failure=null;const known=new Map(state.files.map(t=>[uploadQueueKey(t),t]));
 const valid=()=>{if(state.importCancelled)throw Error('已取消目录整理，已加入的任务保留');if(owner!==state.me?.user_id||revision!==state.uploadRevision||!state.me?.can_upload)throw Error('账号已改变，已停止整理上传目录');},resolve=folderUploadResolver(folder,valid);
 try{navigate('transfers');for(const file of files){if(new TextEncoder().encode(file.name).length>512||/[\x00-\x1f]/.test(file.name))throw Error('文件名过长或含控制字符，请先调整名称');if(options.preserveFolders)uploadPath(file);}if(options.preserveFolders){const base=await api('folders/'+folder.id);valid();for(const file of files)if(Number(base.depth||1)+uploadPath(file).length>16)throw Error('上传目录超过16层，请选择更浅的目标目录');}
 for(let i=0;i<files.length;i++){valid();if($('import-progress'))$('import-progress').textContent=`正在整理 ${i+1} / ${files.length} 项 · 已入队 ${count}`;const file=files[i],destination=options.preserveFolders?await resolve(file):folder;valid();const key=`${file.webkitRelativePath||file.name}|${file.size}|${file.lastModified}`,queueKey=uploadQueueKey({folderId:destination.id,key}),old=known.get(queueKey);if(old&&old.file===file&&!['ERROR','CANCELLED'].includes(old.state))continue;const task={file,key,folderId:destination.id,folderName:destination.name,owner,revision,state:'UPLOADING',offset:0,percent:0,active:false,message:'等待开始',retried:!!old};state.files.push(task);known.set(queueKey,task);count++;if(i%200===0){renderLocal();await sleep(0);}}}
 catch(e){failure=e;}finally{state.importing=false;if($('cancel-import'))$('cancel-import').hidden=true;if($('import-progress'))$('import-progress').textContent=`整理结束 · 已入队 ${count} 项`;}if(owner!==state.me?.user_id||revision!==state.uploadRevision)return;if(count){state.paused=false;renderLocal();kick();toast(`已加入 ${count} 项，保存到「${folder.name}」${options.preserveFolders?'并保留原目录':''}。请保持页面打开。`);}else if(!failure)toast('这些文件已在当前文件夹的上传队列中。');if(failure)error(`已加入 ${count} 项；其余未加入，可重新选择重试：${failure.message}`);
}
function pause(){state.paused=true;state.files.forEach(t=>t.controller?.abort());toast('本次前台上传已暂停，服务器已确认的进度会保留。');}
async function resume(){if(state.paused)while(state.active)await sleep(50);state.paused=false;state.nextCandidate=0;for(const t of state.files)if(['PAUSED','ERROR'].includes(t.state)){if(t.state==='ERROR')t.taskId=null;t.state='UPLOADING';t.message='';}renderLocal();kick();}
function kick(){
  if(state.paused||!state.me?.can_upload)return;
  while(state.active<2){let task;while((state.nextCandidate||0)<state.files.length){const candidate=state.files[state.nextCandidate||0];state.nextCandidate=(state.nextCandidate||0)+1;if(!candidate.active&&candidate.state==='UPLOADING'){task=candidate;break;}}if(!task)break;task.active=true;state.active++;uploadFile(task).finally(()=>{task.active=false;state.active--;renderLocal();kick();});}
}
async function uploadFile(task){
  const controller=new AbortController();task.controller=controller;const signal=controller.signal;
  try{
    checkUploadContext(task,signal);
    task.hashWorker=new Worker('./hash-worker.js');
    if(!task.digest){task.state='HASHING';task.message='分段读取，不将整个文件放入内存';renderLocal();task.digest=await hashBlob(task.file,signal,done=>{task.percent=100*done/Math.max(1,task.file.size);task.message=`正在校验 ${bytes(done)} / ${bytes(task.file.size)}`;renderLocal();},task.hashWorker);}
    checkUploadContext(task,signal);
    const legacy=new NasSha256().update(new TextEncoder().encode(task.folderId==='default'?task.key:uploadQueueKey(task))).digestHex(),source=new NasSha256().update(new TextEncoder().encode(JSON.stringify([task.folderId||'default',task.key,task.digest]))).digestHex();
    task.state='UPLOADING';task.message='查询服务器进度';renderLocal();
    if(!task.taskId){task.taskId=source;if(task.retried)task.taskId+='-'+Date.now();}
    let remote=await post('uploads',{client_task_id:task.taskId,...(!task.retried?{legacy_client_task_id:legacy}:{}),name:task.file.name,size:String(task.file.size),sha256:task.digest,source_key:'web:'+new NasSha256().update(new TextEncoder().encode(task.key)).digestHex(),modified:String(task.file.lastModified),album:'',folder_id:task.folderId},{signal,timeout:Math.min(1800000,Math.max(35000,Math.ceil(task.file.size/1048576)*100))});
    checkUploadContext(task,signal);acceptUploadDestination(task,remote);
    task.uploadId=remote.id;task.duplicate=!!remote.already_present;task.otherCopies=remote.other_copy_count||'0';task.existingAssetId=remote.asset_id||'';task.existingName=remote.existing_name||'';
    if(['ERROR','CANCELLED'].includes(remote.state)){task.retried=true;throw new Error(`先前任务需要重建：${remote.error||'已取消'}。点击“继续上传”可重新建立任务。`);}
    let failures=0;
    while(remote.state==='UPLOADING'&&Number(remote.offset)<task.file.size){
      checkUploadContext(task,signal);acceptUploadDestination(task,remote);
      task.offset=Number(remote.offset);task.percent=100*task.offset/Math.max(1,task.file.size);task.state='SENDING';task.message='';renderLocal();
      const size=Number(state.overview?.chunk_bytes||8388608),chunk=task.file.slice(task.offset,task.offset+size),digest=await hashBlob(chunk,signal,null,task.hashWorker);
      checkUploadContext(task,signal);
      try{remote=await api(`uploads/${remote.id}/data`,{method:'PUT',headers:{'Content-Type':'application/octet-stream','X-Upload-Offset':String(task.offset),'X-Chunk-SHA256':digest},body:chunk,signal,timeout:90000});failures=0;}
      catch(e){
        if(signal.aborted)throw e;
        if(e.status&&![409,429,500,503].includes(e.status))throw e;
        if(++failures>5)throw e;task.message=`连接中断或服务器忙，正在对账重试（${failures}/5）`;renderLocal();await sleep(Math.min(8000,1000*2**(failures-1)));remote=await api(`uploads/${remote.id}`,{signal});
      }
    }
    checkUploadContext(task,signal);if(remote.state==='UPLOADING')remote=await post(`uploads/${remote.id}/complete`,{},{signal});
    task.offset=Number(remote.offset);task.percent=100;
    while(remote.state!=='READY'){
      checkUploadContext(task,signal);acceptUploadDestination(task,remote);
      if(['ERROR','CANCELLED'].includes(remote.state)){task.retried=true;throw new Error(`服务器完整校验未完成：${remote.error||'任务已取消'}`);}
      task.state=remote.state;task.message='服务器确认后才算备份成功';renderLocal();await sleep(600);remote=await api(`uploads/${remote.id}`,{signal});
    }
    checkUploadContext(task,signal);acceptUploadDestination(task,remote);
    if(remote.trashed){task.state='TRASHED';task.message='文件已在回收站，请在回收站恢复后再查看';task.offset=task.file.size;task.percent=100;renderLocal();return;}
    task.state='READY';task.offset=task.file.size;task.percent=100;task.message=task.duplicate?'内容相同，已跳过重复传输':Number(task.otherCopies)>0?'SHA256 校验通过；其他目录有相同内容，已保留当前目录副本':'SHA256 校验通过';renderLocal();
    if(!task.duplicate&&remote.asset_id&&(/\.(jpg|jpeg|png|webp|tiff?|bmp|heic|heif|avif|gif)$/i.test(task.file.name)||task.file.type?.startsWith('image/')))globalThis.HomeNasSimilar?.uploaded(remote.asset_id);
    scheduleTransferRefresh();
  }catch(e){task.state=task.cancelled?'CANCELLED':signal.aborted||state.paused||e.name==='AbortError'?'PAUSED':'ERROR';task.message=task.state==='PAUSED'?'可继续上传':task.cancelled?'服务器任务取消后可重新选择文件':e.message;renderLocal();}
  finally{task.hashWorker?.terminate();task.hashWorker=null;task.controller=null;}
}
const roleNames={admin:'管理员',member:'普通用户',viewer:'只读用户'};
async function loadUsers(){
  if(!state.me?.admin)return;const revision=state.uploadRevision,users=await api('users');if(revision!==state.uploadRevision||!state.me?.admin)return;const area=$('user-list');area.replaceChildren();
  for(const user of users){const row=node('div','device'),info=node('div');info.append(node('strong','',`${user.display_name}（${user.username}）`),node('p','',`${roleNames[user.role]} · ${user.enabled==='1'?'已启用':'已禁用'}${Number(user.last_seen)?' · 最近登录 '+new Date(Number(user.last_seen)).toLocaleString('zh-CN'):''}`));const edit=node('button','secondary','编辑账号');edit.onclick=()=>editUser(user);row.append(info,edit);area.append(row);}
}
function editUser(user){state.editingUser=user;$('edit-user-title').textContent=`编辑账号 · ${user.username}`;$('edit-display-name').value=user.display_name;$('edit-role').value=user.role;$('edit-enabled').checked=user.enabled==='1';$('edit-password').value='';$('edit-user-error').textContent='';$('user-editor').showModal();}
$('login-form').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{await post('login',{username:$('username').value.trim(),password:$('password').value});$('password').value='';$('auth-error').textContent='';await entered();}catch(e){$('auth-error').textContent=e.message;}finally{b.disabled=false;}};
$('create-user-form').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{await post('users',{username:$('create-username').value.trim(),display_name:$('create-display-name').value.trim(),role:$('create-role').value,password:$('create-password').value});$('create-user-form').reset();await loadUsers();toast('账号已创建，可以使用用户名和密码登录。');}catch(e){error(e.message);}finally{b.disabled=false;}};
$('refresh-users').onclick=()=>loadUsers().catch(e=>error(e.message));
$('close-user-editor').onclick=()=>$('user-editor').close();
$('edit-user-form').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{const target=state.editingUser,input={display_name:$('edit-display-name').value.trim(),role:$('edit-role').value,enabled:$('edit-enabled').checked};if($('edit-password').value)input.new_password=$('edit-password').value;const result=await post(`users/${target.id}`,input);$('edit-password').value='';$('user-editor').close();if(target.id===state.me.user_id&&result.sessions_revoked){toast('账号已更新，请重新登录。');showAuth();}else{await loadUsers();toast('账号设置已保存。');}}catch(e){$('edit-user-error').textContent=e.message;}finally{b.disabled=false;}};
$('logout').onclick=async()=>{state.paused=true;state.files.forEach(t=>t.controller?.abort());try{await post('logout');}catch{}showAuth();};
$('profile-logout').onclick=$('logout').onclick;
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>navigate(b.dataset.page));
for(const id of ['file-input','folder-input'])$(id).onchange=e=>{const files=Array.from(e.target.files);e.target.value='';(id==='folder-input'?chooseLocalFolderFiles(files):addFiles(files)).catch(e=>error(e.message));};
for(const id of ['hero-upload','open-upload'])$(id).onclick=openUpload;
$('choose-files').onclick=()=>$('file-input').click();
$('choose-upload-folder').onclick=chooseUploadDestination;$('reset-upload-folder').onclick=resetUploadDestination;
$('cancel-import').onclick=()=>{state.importCancelled=true;};
$('retry-failed').onclick=()=>{state.nextCandidate=0;state.paused=false;for(const task of state.files)if(task.state==='ERROR'&&!task.active){task.state='UPLOADING';task.taskId=null;}renderLocal();kick();};
$('export-failed').onclick=()=>{const rows=state.files.filter(t=>['ERROR','CANCELLED','TRASHED'].includes(t.state)).map(t=>({name:t.file.name,folder:t.folderName,state:t.state,reason:t.message}));const url=URL.createObjectURL(new Blob([JSON.stringify(rows,null,2)],{type:'application/json'})),a=node('a');a.href=url;a.download='HomeNAS-upload-failures.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
$('pause').onclick=pause;$('resume').onclick=resume;$('see-all').onclick=()=>navigate('library');
$('refresh-tasks').onclick=()=>refreshTasks().catch(e=>error(e.message));
document.querySelectorAll('[data-type]').forEach(b=>b.onclick=()=>{state.type=b.dataset.type;document.querySelectorAll('[data-type]').forEach(x=>x.classList.toggle('selected',x===b));loadLibrary(false).catch(e=>error(e.message));});
$('library-sort').onchange=()=>loadLibrary(false).catch(e=>error(e.message));$('library-layout').onchange=()=>document.body.classList.toggle('library-list',$('library-layout').value==='list');
$('search').oninput=()=>{clearTimeout(state.searchTimer);collectionView.loading(true,collectionView.timeline());state.searchTimer=setTimeout(()=>loadLibrary(false).catch(e=>error(e.message)),300);};
$('load-more').onclick=()=>loadLibrary(true).catch(e=>error(e.message));$('close-preview').onclick=closePreview;$('preview').addEventListener('cancel',closePreview);
const zone=$('drop-zone');zone.ondragover=e=>{e.preventDefault();zone.classList.add('dragging');};zone.ondragleave=()=>zone.classList.remove('dragging');zone.ondrop=e=>{e.preventDefault();zone.classList.remove('dragging');addFiles(Array.from(e.dataTransfer.files));};
$('password-form').onsubmit=async e=>{e.preventDefault();try{await post('password',{old_password:$('old-password').value,new_password:$('new-password').value});$('password-form').reset();toast('密码已修改，请重新登录。');showAuth();}catch(e){error(e.message);}};
window.addEventListener('beforeunload',e=>{if(state.active){e.preventDefault();e.returnValue='前台上传尚未完成，刷新后需重选文件继续。';}});
setInterval(async()=>{if(!state.me||document.hidden)return;try{await refreshOverview();if(state.page==='transfers')await refreshTasks();}catch(e){$('connection').textContent='电脑暂时不可达';}},15000);
(async()=>{try{state.info=await api('server');$('server-name').textContent=`${state.info.name} · lw.HomeNAS`;await entered();}catch(e){showAuth();if(e.status!==401)$('auth-error').textContent=e.message;}})();

async function clientDownload(){try{const c=await api('client/latest');for(const id of ['android-download','home-android-download']){const a=$(id),hint=$(id==='android-download'?'android-download-info':'home-android-info');if(c.apk){a.href=`./api/v1/client/packages/${c.apk.sha256}.apk`;a.textContent=`下载安卓 App ${c.apk.versionName}`;a.classList.remove('hidden');hint.textContent=` ${bytes(c.apk.size)}`;}else{a.classList.add('hidden');a.removeAttribute('href');hint.textContent='安卓安装包尚未发布';}}}catch{}}
clientDownload();
$('publish-apk').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{$('publish-status').textContent='正在上传APK…';const f=$('apk-file').files[0];if(f.size>128*1024*1024)throw new Error('APK不能超过128MiB');const blob=await api('admin/client/apk/blob',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:f,timeout:600000});await post('admin/client/apk/publish',{...blob,versionCode:Number($('apk-code').value),versionName:$('apk-name').value,notes:$('apk-notes').value});$('publish-status').textContent='APK已发布，登录页面可直接下载';clientDownload();}catch(e){$('publish-status').textContent=e.message;}finally{b.disabled=false;}};
$('publish-ui').onsubmit=async e=>{e.preventDefault();const b=e.submitter;b.disabled=true;try{$('publish-status').textContent='正在上传资源…';const f=$('ui-file').files[0];if(f.size>20*1024*1024)throw new Error('资源不能超过20MiB');const envelope=JSON.parse(await $('ui-manifest').files[0].text());await api('admin/client/ui/blob',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:f,timeout:180000});await post('admin/client/ui/publish',envelope);$('publish-status').textContent='资源已发布，手机可下载后在下次启动使用';}catch(e){$('publish-status').textContent=e.message;}finally{b.disabled=false;}};
$('load-reports').onclick=async()=>{try{const items=await api('admin/diagnostics'),list=$('reports');list.replaceChildren();for(const r of items){const row=node('div','device'),a=node('a','button secondary','下载日志ZIP'),remove=node('button','secondary','删除报告');a.href=`./api/v1/admin/diagnostics/${r.id}`;row.append(node('span','',`${r.user} · ${r.description||"无问题描述"} · ${new Date(Number(r.created)).toLocaleString()} · ${r.id} · ${bytes(r.bytes)}`),a,remove);remove.onclick=async()=>{try{await api(`admin/diagnostics/${r.id}`,{method:'DELETE'});row.remove();}catch(e){error(e.message);}};list.append(row);}if(!items.length)empty(list,'暂无诊断报告');}catch(e){error(e.message);}};

for(const kind of ['apk','ui'])$('withdraw-'+kind).onclick=async()=>{try{await api('admin/client/'+kind,{method:'DELETE'});$('publish-status').textContent='已撤回 '+kind+'，已下载到手机的版本不受影响';await clientDownload();}catch(e){error(e.message);}};

$('local-prev').onclick=()=>{state.localPage--;renderLocal();};$('local-next').onclick=()=>{state.localPage=(state.localPage||0)+1;renderLocal();};$('local-filter').onchange=()=>{state.localPage=0;renderLocal();};
$('clear-finished').onclick=()=>{if(state.active){toast('请先暂停并等待当前任务停止，再清理完成项。');return;}state.files=state.files.filter(t=>t.state!=='READY');state.nextCandidate=0;state.localPage=0;taskCursors=[''];taskIndex=0;taskNext='';renderLocal();};
$('library-prev').onclick=()=>loadLibrary(false,true).catch(e=>error(e.message));
$('remote-prev').onclick=()=>refreshTasks(false,-1).catch(e=>error(e.message));$('remote-next').onclick=()=>refreshTasks(false,1).catch(e=>error(e.message));$('remote-filter').onchange=()=>refreshTasks(true).catch(e=>error(e.message));
$('refresh-tasks').onclick=()=>refreshTasks(true).catch(e=>error(e.message));

function scheduleTransferRefresh(){if(state.refreshTimer)return;state.refreshTimer=setTimeout(()=>{state.refreshTimer=null;if(!state.me)return;Promise.all([refreshOverview(),state.page==='home'?loadRecent():Promise.resolve(),state.page==='transfers'?refreshTasks():Promise.resolve()]).catch(e=>error(e.message));},1800);}
const menuNames={home:'概览',library:'照片与文件',transfers:'备份任务',users:'用户管理',settings:'存储与设置'};
for(const b of document.querySelectorAll('nav [data-page]')){b.setAttribute('aria-label',menuNames[b.dataset.page]);b.title=menuNames[b.dataset.page];}
function applyMenu(collapsed){document.body.classList.toggle('sidebar-collapsed',collapsed);$('menu-toggle').setAttribute('aria-expanded',String(!collapsed));$('menu-toggle').textContent=collapsed?'☰ 展开菜单':'☰ 折叠菜单';}
try{applyMenu(localStorage.getItem('nas-menu-collapsed')==='1');}catch{applyMenu(false);}
$('menu-toggle').onclick=()=>{const collapsed=!document.body.classList.contains('sidebar-collapsed');applyMenu(collapsed);try{localStorage.setItem('nas-menu-collapsed',collapsed?'1':'0');}catch{}};

for(const input of document.querySelectorAll('input[type=password]')){
 const caption=input.labels?.[0]?.textContent.trim()||'密码';input.setAttribute('aria-label',caption);const box=document.createElement('span');box.className='password-field';input.parentNode.insertBefore(box,input);box.append(input);const toggle=document.createElement('button');toggle.type='button';toggle.textContent='显示';toggle.setAttribute('aria-label','显示'+caption);toggle.setAttribute('aria-controls',input.id);toggle.setAttribute('aria-pressed','false');
 toggle.onclick=()=>{const show=input.type==='password';input.type=show?'text':'password';toggle.textContent=show?'隐藏':'显示';toggle.setAttribute('aria-label',(show?'隐藏':'显示')+caption);toggle.setAttribute('aria-pressed',String(show));};box.append(toggle);
}
document.addEventListener('submit',()=>{for(const box of document.querySelectorAll('.password-field')){const input=box.querySelector('input'),button=box.querySelector('button');input.type='password';button.textContent='显示';button.setAttribute('aria-pressed','false');button.setAttribute('aria-label','显示'+input.getAttribute('aria-label'));}},true);

$('library-order').onchange=()=>loadLibrary(false).catch(e=>error(e.message));

// Virtual collections share originals; server remains authoritative for ownership and writes.
const collectionView=createCollectionView();globalThis.HomeNasTimeline?.init();globalThis.HomeNasLibraryTools?.init();

let activeRenameDialog=null;
function cancelRename(){if(activeRenameDialog?.open)activeRenameDialog.close();}
function renameFile(item){
 const mobile=typeof nativeCall==='function',scope=mobile?current?.scope:state.me?.user_id;
 if(!item.can_rename)return;
 cancelRename();const make=(tag,text='',css='')=>{const n=document.createElement(tag);n.textContent=text;n.className=css;return n;};
 const dialog=make('dialog','','collection-dialog'),form=make('form'),label=make('label','文件名称'),input=make('input'),extension=make('p','','caption'),note=make('p','名称会同步到共享资料库和所有图集。原件内容与手机上的文件名保持不变。','caption'),message=make('p','','collection-error'),actions=make('div','','collection-actions'),save=make('button','保存','primary'),cancel=make('button','取消','secondary');
 const oldName=item.name,dot=oldName.lastIndexOf('.'),suffix=dot>0?oldName.slice(dot):'';
 input.value=suffix?oldName.slice(0,dot):oldName;input.required=true;input.maxLength=240;input.setAttribute('aria-label','新文件名称');input.autocomplete='off';input.spellcheck=false;extension.textContent=suffix?`扩展名 ${suffix} 将保留`:'此文件没有扩展名';label.append(input);save.type='submit';cancel.type='button';cancel.onclick=()=>dialog.close();actions.append(cancel,save);message.setAttribute('role','alert');form.append(label,extension,note,message,actions);dialog.append(make('h3','重命名文件'),form);document.body.append(dialog);activeRenameDialog=dialog;
 dialog.addEventListener('close',()=>{if(activeRenameDialog===dialog)activeRenameDialog=null;dialog.remove();},{once:true});
 form.onsubmit=async event=>{event.preventDefault();if(save.disabled)return;message.textContent='';const base=input.value.trim(),name=base+suffix;
  if(!base){message.textContent='请填写文件名称';return;}if(new TextEncoder().encode(name).length>240){message.textContent='文件名过长，请缩短后重试';return;}
  save.disabled=true;
  try{
   const data={id:item.id,name,old_name:oldName};const result=mobile?await nativeCall('assetRename',data):await post(`assets/${item.id}/rename`,data);
   if((mobile?current?.scope:state.me?.user_id)!==scope){dialog.close();return;}
   Object.assign(item,result);
   for(const old of document.querySelectorAll(`[data-asset-id="${item.id}"]`)){const card=mobile?libraryCard(item):mediaCard(item);card.dataset.caption=item.name;old.replaceWith(card);}
   const title=document.getElementById(mobile?'media-title':'preview-title');title.textContent=item.name;
   const details=document.getElementById(mobile?'media-details':'preview-details');for(const dt of details.querySelectorAll('dt'))if(dt.textContent==='文件名')dt.nextElementSibling.textContent=item.name;
   for(const image of document.querySelectorAll(mobile?'#media-content img':'#preview-content img'))image.alt=item.name;
   dialog.close();if(mobile)showMessage('文件已重命名');else toast('文件已重命名');
  }catch(error){message.textContent=error.message;}finally{save.disabled=false;}
 };
 dialog.showModal();input.focus();input.select();
}

async function trashFiles(ids){if(!ids.length)return;if(!await collectionView.confirm('移入回收站（'+ids.length+' 个文件）？','所有成员将暂时看不到这些文件。原件保留，可在回收站恢复。'))return;try{await post('assets/trash',{asset_ids:ids});closePreview();collectionView.reset();await loadLibrary(false);await Promise.all([loadRecent(),refreshOverview()]);toast('已移入回收站，可在资料库中恢复');}catch(e){error(e.message);}}
async function purgeFile(item,trigger){
 const dialog=node('dialog','collection-dialog'),heading=node('h3','','彻底删除此文件？'),note=node('p','',`“${item.name}”的电脑原件和缩略图将永久删除，所有成员都无法恢复。手机本地文件不受影响；再次备份可能重新上传。`),label=node('label','','输入“彻底删除”确认'),input=node('input'),actions=node('div','collection-actions'),cancel=node('button','secondary','取消'),erase=node('button','danger','彻底删除');
 input.type='text';input.autocomplete='off';input.maxLength=4;label.append(input);erase.disabled=true;input.oninput=()=>{erase.disabled=input.value!=='彻底删除';};cancel.type=erase.type='button';actions.append(cancel,erase);dialog.append(heading,note,label,actions);document.body.append(dialog);
 const confirmed=await new Promise(resolve=>{cancel.onclick=()=>dialog.close();erase.onclick=()=>dialog.close('delete');dialog.addEventListener('close',()=>{resolve(dialog.returnValue==='delete'&&input.value==='彻底删除');dialog.remove();},{once:true});dialog.showModal();cancel.focus();});if(!confirmed)return;
 trigger.disabled=true;try{await post(`assets/${item.id}/purge`,{confirm:'DELETE',deleted_at:String(item.deleted_at)});await loadLibrary(false);await Promise.all([loadRecent(),refreshOverview()]);toast('已彻底删除，无法恢复');}catch(e){error(e.message);await loadLibrary(false).catch(()=>{});}finally{trigger.disabled=false;}
}
$('preview').addEventListener('keydown',e=>{if(['INPUT','TEXTAREA','VIDEO','AUDIO'].includes(e.target.tagName))return;if(e.key==='ArrowLeft'){$('preview-prev').click();e.preventDefault();}if(e.key==='ArrowRight'){$('preview-next').click();e.preventDefault();}});

$('library-first').onclick=()=>loadLibrary(false).catch(e=>error(e.message));
$('library-last').onclick=()=>loadLibrary(false,false,false,'last').catch(e=>error(e.message));
$('local-first').onclick=()=>{state.localPage=0;renderLocal();};
$('local-last').onclick=()=>{state.localPage=Number.MAX_SAFE_INTEGER;renderLocal();};
$('remote-first').onclick=()=>refreshTasks(true).catch(e=>error(e.message));
$('remote-last').onclick=()=>refreshTasks(false,0,'last').catch(e=>error(e.message));

function renderHomeOverview(data){
 const total=Number(data.capacity||0),free=Number(data.available||0),used=Math.max(0,total-free),percent=total?Math.max(0,Math.min(100,used/total*100)):0;
 $('home-disk-text').textContent=`可用 ${bytes(data.available)} / 总计 ${bytes(data.capacity)}`;
 $('home-disk-progress').value=percent;$('home-disk-progress').setAttribute('aria-valuetext',`所在磁盘已用 ${percent.toFixed(1)}%`);
 const low=total>0&&free/total<0.05;$('home-disk-progress').closest('article').classList.toggle('low-space',low);
 $('home-storage-note').textContent=(low?'磁盘剩余不足5%，请及时腾出空间。':'')+`磁盘已用 ${percent.toFixed(1)}%，包含其他应用和文件；资料库原件 ${bytes(data.library.bytes)}。`;
 $('home-trash-text').textContent=`可管理的回收站文件 ${Number(data.trash?.files||0).toLocaleString()} 项 · ${bytes(data.trash?.bytes)}。`;
 const images=Number(data.library.images||0),videos=Number(data.library.videos||0);
 $('home-photo-count').textContent=images.toLocaleString();$('home-video-count').textContent=videos.toLocaleString();$('home-other-count').textContent=Math.max(0,Number(data.library.files||0)-images-videos).toLocaleString();
 $('home-task-summary').textContent=`任务记录：${data.transfers.active||0} 项待完成 · ${data.transfers.failed||0} 项失败/取消 · ${data.transfers.ready||0} 项已完成。`;
 $('home-overview-scope').textContent='文件数量按当前账号可见范围统计；'+(state.me?.admin?'任务包含所有账号。':'任务只统计当前账号。');
}
function openHomeLibrary(type,mode){
 clearTimeout(state.searchTimer);
 state.type=type;$('search').value='';$('library-order').value=mode;
 globalThis.HomeNasTimeline?.reset();collectionView.reset();
 libraryContext='';libraryCursors=[''];libraryIndex=0;state.cursor='';
 for(const b of document.querySelectorAll('[data-type]'))b.classList.toggle('selected',b.dataset.type===type);navigate('library');}
for(const button of document.querySelectorAll('[data-home-type]'))button.onclick=()=>openHomeLibrary(button.dataset.homeType,'timeline');
for(const button of document.querySelectorAll('[data-home-mode]'))button.onclick=()=>openHomeLibrary('all',button.dataset.homeMode);
$('home-refresh').onclick=async()=>{const b=$('home-refresh');b.disabled=true;try{await Promise.all([refreshOverview(),loadRecent()]);toast('概览已更新');}catch(e){error(e.message);}finally{b.disabled=false;}};

'use strict';
globalThis.HomeNasSimilar=(()=>{
 const el=(tag,text='',css='')=>node(tag,css,text);
 let dialog,compareBox,epoch=0,uploadTimer,uploadTicket=0,homeTicket=0,latest=[];
 const search=q=>post('similar/search',q,{timeout:45000});
 function button(parent,title,action,css='secondary'){
  const b=el('button',title,css);b.type='button';parent.append(b);
  b.onclick=async()=>{
   if(b.disabled)return;
   b.disabled=true;
   try{await action();}catch(e){if(b.isConnected)toast(e.message);}
   finally{b.disabled=false;}
  };
  return b;
 }
 function scanText(s){
  return '可见照片 '+s.total+' 张 · 已分析 '+(s.total-s.pending-s.skipped-s.cancelled)+' 张 · 待分析 '+s.pending+' 张'+
   (+s.skipped?' · 无法解码 '+s.skipped+' 张':'')+(+s.cancelled?' · 已取消 '+s.cancelled+' 张':'')+(s.state==='paused'?' · 扫描已暂停':'');
 }
 function close(){
  ++epoch;compareBox?.close();dialog?.close();dialog?.remove();dialog=null;
 }
 function reset(){
  close();latest=[];clearTimeout(uploadTimer);++uploadTicket;++homeTicket;
  $('photo-index-summary').textContent='';$('upload-similar').hidden=true;
 }
 async function overview(){
  const t=++homeTicket,box=$('photo-index-summary');
  try{
   const s=await api('similar/status');if(t!==homeTicket)return;
   box.textContent=scanText(s);
   if(!+s.pending&&!dialog&&state.page==='home'&&+s.total>1){
    const r=await search({summary:true});
    if(t===homeTicket)box.textContent=scanText(s)+' · 严格模式发现 '+r.groups+' 组候选';
   }
  }catch(e){if(t===homeTicket&&!box.textContent)box.textContent=e.message;}
 }
 function uploaded(id){
  const t=++uploadTicket,b=$('upload-similar');
  latest=[id,...latest.filter(x=>x!==id)].slice(0,200);
  const recent=latest.slice();
  clearTimeout(uploadTimer);b.hidden=true;
  async function check(tries=0){
   if(t!==uploadTicket||!state.me)return;
   if(state.active){uploadTimer=setTimeout(()=>check(tries),2000);return;}
   try{
    const result=await search({recent,summary:true});
    if(t!==uploadTicket)return;
    if(result.groups){
     b.textContent='最近上传的 '+recent.length+' 张照片中发现 '+result.groups+' 组相似候选 · 查看';
     b.hidden=false;b.onclick=()=>open(null,null,recent);
    }
    if(!+result.waiting)return;
   }catch(e){if(t!==uploadTicket||e.status!==429)return;}
   if(tries<6)uploadTimer=setTimeout(()=>check(tries+1),Math.min(30000,2000*2**tries));
  }
  uploadTimer=setTimeout(()=>check(),1600);
 }
 function compare(a,b){
  const box=compareBox=el('dialog','','similar-compare'),head=el('div','','section-head'),grid=el('div','','compare-grid');
  head.append(el('h2','原图对比'));button(head,'关闭对比',()=>box.close());
  box.append(head,grid);document.body.append(box);box.showModal();
  const viewers=[];
  for(const item of [a,b]){
   const col=el('section'),host=el('div'),image=el('img');
   col.append(el('strong',item.name),el('p',spec(item),'fine'),host);grid.append(col);
   image.alt=item.name;
   image.onerror=()=>host.replaceChildren(el('p','浏览器无法显示此原图'));
   image.src='./api/v1/assets/'+item.id+'/original';
   viewers.push(new PhotoViewer(host,image));
  }
  box.onclose=()=>{for(const v of viewers)v.destroy();box.remove();if(compareBox===box)compareBox=null;};
 }
 const spec=x=>x.width+' × '+x.height+' · '+bytes(x.size)+' · '+date(+x.taken||+x.modified||x.created);
 function open(where=null,source=null,recent=null){
  close();
  const t=epoch,rev=state.uploadRevision,d=dialog=el('dialog','','duplicates-dialog similar-dialog');
  const valid=()=>t===epoch&&d.open&&rev===state.uploadRevision;
  let page=0,ignored=false,request=0,changed=false,busy=false,scanTimer,scanTicket=0;
  const folders=new Map(where?[[where.id,where]]:[]);
  const head=el('div','','section-head'),title=el('h2','相似照片'),scope=el('div','','scope-chips');
  head.append(title);button(head,'关闭',()=>{if(!busy)close();});
  const note=el('p','只显示外观相近的候选，压缩图、修图和连拍都可能出现。完全相同的文件请到“重复文件”整理。','fine');
  const controls=el('div','','duplicates-controls'),mode=el('select'),dates=[],view=el('div'),status=el('p','','fine');
  status.setAttribute('role','status');mode.setAttribute('aria-label','相似程度');
  for(const [value,label] of [['strict','严格'],['standard','标准'],['loose','宽松']])mode.append(new Option(label,value));
  controls.append(mode);mode.onchange=()=>load();
  if(!source&&!recent){
   button(controls,'添加查找目录',async()=>{
    const f=await collectionView.browseFolder();if(!valid()||!f)return;
    if(folders.size>=16){status.textContent='最多选择16个目录';return;}
    folders.set(f.id,f);load();
   });
   for(const label of ['从','至']){
    const field=el('input'),wrap=el('label',label);field.type='date';field.onchange=()=>load();wrap.append(field);dates.push(field);controls.append(wrap);
   }
   const toggle=button(controls,'已忽略',()=>{
    ignored=!ignored;toggle.textContent=ignored?'返回相似照片':'已忽略';mode.hidden=ignored;load();
   });
  }
  button(controls,'刷新',()=>load(page));
  const scan=el('div','','similar-scan'),scanLabel=el('span','','fine'),actions=el('div','','scope-chips');
  scan.append(scanLabel,actions);d.append(head,note,controls,scope,scan,status,view);
  d.setAttribute('aria-label','相似照片');document.body.append(d);d.showModal();
  d.oncancel=e=>{e.preventDefault();if(!busy)close();};
  d.onclose=()=>{clearTimeout(scanTimer);if(changed&&rev===state.uploadRevision){refreshOverview().catch(()=>{});loadRecent().catch(()=>{});if(state.page==='library')loadLibrary(false).catch(()=>{});}};
  function filters(){
   const q={type:'image',mode:mode.value,ignored,folder_ids:[...folders.keys()].join(',')};
   if(source)q.source=source.id;if(recent)q.recent=recent;
   for(const [i,field] of dates.entries())if(field.value){
    const dt=new Date(field.value+'T00:00:00');
    if(i)dt.setDate(dt.getDate()+1);
    if(!Number.isFinite(+dt)||+dt<0)throw Error('请选择 1970 年以后的有效日期');
    q[i?'to':'from']=String(+dt);
   }
   if(q.from&&q.to&&+q.from>=+q.to)throw Error('结束日期不能早于开始日期');
   return q;
  }
  async function updateScan(action=''){
   clearTimeout(scanTimer);const ticket=++scanTicket;
   try{
    const s=action?await post('similar/scan',{action}):await api('similar/status');if(!valid()||ticket!==scanTicket)return;
    scanLabel.textContent=scanText(s);actions.replaceChildren();
    if(state.me.admin){
     if(s.state==='paused'||+s.cancelled)button(actions,'继续扫描',()=>updateScan('resume'));
     if(s.state!=='paused'&&+s.pending)button(actions,'暂停扫描',()=>updateScan('pause'));
     if(+s.pending)button(actions,'取消扫描',async()=>{
      if(await collectionView.confirm('取消待分析的照片？','影响全部账号。保留已有结果和原件，新照片仍会分析。可用“继续扫描”补算历史照片。')&&valid())await updateScan('cancel');
     });
     if(+s.skipped)button(actions,'重试失败项',()=>updateScan('retry'));
    }
    if(+s.pending&&s.state!=='paused')scanTimer=setTimeout(()=>updateScan(),3000);
    if(!+s.pending&&s.state!=='paused')scanLabel.textContent+=' · 刷新查看最新结果';
   }catch(e){if(valid()&&ticket===scanTicket)scanLabel.textContent=e.message;}
  }
  async function load(index=0){
   if(!valid()||busy)return;
   const seq=++request;view.replaceChildren();scope.replaceChildren();
   if(source)scope.append(el('strong','查找与「'+source.name+'」相似的照片'));
   else if(recent)scope.append(el('strong','最近上传的 '+recent.length+' 张照片'));
   else if(!folders.size)scope.append(el('span','范围为全部可见照片','fine'));
   else for(const f of folders.values())button(scope,(f.full_path||f.name)+'（含子目录） ×',()=>{folders.delete(f.id);load();});
   status.textContent='正在比对已分析的照片…';
   try{
    const q=filters(),r=await search({...q,page:index});
    if(!valid()||seq!==request)return;
    page=r.page;
    status.textContent=({pending:'此照片还在等待分析，请稍后刷新。',skipped:'无法解码此照片，未生成指纹。',cancelled:'此照片扫描已取消。'})[r.source_state]||
     (r.groups?(ignored?'已忽略 ':'发现 ')+r.groups+' 组 · 第 '+(page+1)+' / '+(r.last+1)+' 页':ignored?'当前范围没有忽略记录。':'已分析的照片中未找到相似候选。');
    for(const group of r.items)renderGroup(group,q);
    if(r.last){
     const pager=el('div','','pager');view.append(pager);
     for(const [label,n,disabled] of [['首页',0,!page],['上一页',page-1,!page],['下一页',page+1,page===r.last],['尾页',r.last,page===r.last]])
      button(pager,label,()=>{load(n);d.scrollTop=0;}).disabled=disabled;
    }
   }catch(e){if(valid()&&seq===request)status.textContent=e.message;}
  }
  function renderGroup(group,q){
   const members=group.members,anchor=members[0],article=el('article','','duplicate-group'),grid=el('div','','similar-grid');
   const chosen=new Set(),rows=[],footer=el('div','','scope-chips'),selection=el('p','','fine');
   const groupName='keep-'+view.children.length;
   let keep=ignored?anchor:members.find(x=>x.id===group.recommended_id);
   article.append(grid,selection,footer);view.append(article);
   async function mutate(operation){
    if(!valid()||busy||!article.isConnected)return;
    busy=true;d.inert=true;
    try{await operation();}catch(e){selection.textContent=e.message;return;}
    finally{d.inert=false;busy=false;}
    if(valid()){await load(page);if(valid())d.scrollTop=0;}
   }
   for(const item of members){
    const card=el('div','','similar-photo'),img=el('img'),refs=item.references;
    img.src='./api/v1/assets/'+item.id+'/thumbnail';img.alt=item.name;img.loading='lazy';
    img.onerror=()=>img.replaceWith(el('p','暂无缩略图'));
    card.append(img,el('strong',item.name),el('p',spec(item),'fine'));
    for(const f of refs.folders)card.append(el('p',f.full_path||f.name,'duplicate-path'));
    if(refs.has_album_references)card.append(el('span','有图集引用','fine'));
    if(refs.truncated)card.append(el('p','关联超过 16 项，请单独整理','fine'));
    if(item.reason&&!ignored)card.append(el('p','推荐保留 · '+item.reason,'similar-reason'));
    if(!ignored){
     const choices=el('div','','duplicates-controls'),radio=el('input'),check=el('input');
     radio.type='radio';radio.name=groupName;check.type='checkbox';
     const label=el('label','保留'),remove=el('label',item.can_rename?'移入回收站':'无整理权限');
     label.prepend(radio);remove.prepend(check);choices.append(label,remove);card.append(choices);
     radio.onchange=()=>{keep=item;chosen.clear();sync();};
     check.onchange=()=>{if(check.checked)chosen.add(item);else chosen.delete(item);sync();};
     rows.push({radio,check,item,card});
    }
    const tools=el('div','','scope-chips');card.append(tools);
    if(source&&item===anchor)card.append(el('span','当前照片','fine'));
    if(!ignored||item!==anchor){
     const zoom=button(tools,'放大对比',()=>compare(keep,item));
     const ignore=button(tools,ignored?'取消忽略':'忽略这对',()=>mutate(async()=>{
      await post('similar/ignore',{first:keep.id,second:item.id,mode:q.mode,undo:ignored});
      if(valid()){changed=true;$('upload-similar').hidden=true;++uploadTicket;}
     }));
     if(!ignored){
      const hint=el('span','','fine');card.append(hint);
      Object.assign(rows[rows.length-1],{zoom,ignore,hint});
     }
    }
    grid.append(card);
   }
   if(ignored){selection.textContent='仅在你的账号中忽略，原件不变。';return;}
   const clean=button(footer,'移入回收站',async()=>{
    if(!chosen.size||!valid())return;
    const remove=[...chosen],payload={...q,keep_id:keep.id,keep_stamp:keep.references.stamp,
     remove:remove.map(x=>({id:x.id,stamp:x.references.stamp})),confirm_references:true,confirm_different:true};
    const names=remove.map(x=>'「'+x.name+'」'+(x.references.has_album_references?'（有图集引用）':'')).join('、');
    if(!await collectionView.confirm('将 '+remove.length+' 张相似照片移入回收站？',
     '照片内容不同，请确认细节。保留「'+keep.name+'」，移入回收站的照片为 '+names+'。所有目录和图集中的这些照片都会隐藏，其他成员也可能受到影响。可恢复，当前不会释放空间。'))return;
    await mutate(async()=>{
     const result=await post('similar/trash',payload,{timeout:90000});
     if(valid()){
      changed=true;$('upload-similar').hidden=true;++uploadTicket;
      toast('已移入回收站 '+result.count+' 张，可在回收站恢复');
      if(source&&remove.some(x=>x.id===source.id))close();
     }
    });
   },'secondary action-danger');
   function sync(){
    for(const row of rows){
     row.radio.checked=row.item===keep;row.card.classList.toggle('is-keeper',row.radio.checked);
     const matches=keep.matched_ids.includes(row.item.id);
     row.zoom.hidden=row.radio.checked;
     row.ignore.hidden=!matches;
     row.hint.textContent=row.radio.checked?'对比基准':matches?'':'与所选保留项不匹配或已忽略，不能一起清理。';
     row.check.disabled=!matches||!row.item.can_rename||row.item.references.truncated||keep.references.truncated;
     row.check.checked=chosen.has(row.item);
    }
    selection.textContent=chosen.size?'选中 '+chosen.size+' 张，共 '+bytes([...chosen].reduce((sum,x)=>sum+Number(x.size),0))+'。移入回收站后暂不释放空间。':'请逐张对比后勾选。推荐仅供参考，未选中的照片全部保留。';
    clean.disabled=!chosen.size;
   }
   sync();
  }
  updateScan();load();
 }
 $('home-similar').onclick=()=>open();
 $('home-exact').onclick=()=>HomeNasDuplicates.open(null);
 if(state.me)overview();
 return {open,reset,overview,uploaded};
})();

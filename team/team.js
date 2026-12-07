'use strict';
const apiBase = window.EXPO_API_ORIGIN + '/api/expo/';
const authKey = 'expo-session:' + apiBase;
let identity = null, spool, leads = [], generation = -1, busy = false, detailKey = '';
let pending = [], historyRows = [], dirtyForm = false, lastRead = 0;
const id = () => crypto.randomUUID();
const safePhoto = p => !p || /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p);
const scope = () => apiBase + ':' + identity.id;
function say(s) { $('#sync').textContent=s; }
function openSpool() {
  return new Promise((resolve,reject)=>{
    const r=indexedDB.open('victor_expo_outbox',1);
    r.onupgradeneeded=()=>{r.result.createObjectStore('queue',{keyPath:'key'});r.result.createObjectStore('imported');};
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
}
function storeOp(store,mode,action) {
  return new Promise((resolve,reject)=>{
    const trx=spool.transaction(store,mode),req=action(trx.objectStore(store));
    trx.oncomplete=()=>resolve(req?.result);trx.onabort=()=>reject(trx.error);
    trx.onerror=()=>reject(trx.error);
  });
}
async function api(route, data, auth=identity) {
  const res=await fetch(apiBase+route,{method:data===undefined?'GET':'POST',credentials:'omit',cache:'no-store',
    headers:{...(auth?{Authorization:'Bearer '+auth.token}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{})},
    body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout?.(20000)});
  if(res.status===204)return null;
  if(!res.ok){const j=await res.json().catch(()=>({}));throw Object.assign(Error(j.error||'请求失败'),{status:res.status});}
  return res.json();
}
function lock() {
  identity=null;sessionStorage.removeItem(authKey);leads=[];pending=[];historyRows=[];sum=[];me='';generation=-1;lastRead=0;
  fill(null);dirtyForm=false;detailKey='';$('#detail').replaceChildren();$('#list').replaceChildren();$('#memberFilter').replaceChildren();$('#cnt').textContent='';$('#stats').replaceChildren();
  $('#sumWrap').hidden=true;$('#sumTable').replaceChildren();$('#print').replaceChildren();
  for(const name of ['app','who','legacyBox','draftBox'])$('#'+name).hidden=true;
  $('nav').hidden=true;$('#auth').hidden=false;say('');
}
async function enter(account) {
  identity=account;me=account.name;sessionStorage.setItem(authKey,JSON.stringify(account));
  $('#app').hidden=false;$('nav').hidden=false;$('#auth').hidden=true;$('#who').hidden=false;
  $('#who').textContent=me+' · 退出';$('#loginError').textContent='';show('mine');
  await reloadQueue();await legacyInfo();await tick();
}
let joining=false;
function joinMode(value) {
  joining=value;
  $('#inviteFields').hidden=!value;
  $('#invite').required=value;
  $('#pass').autocomplete=value?'new-password':'current-password';
  $('#pass').minLength=value?12:1;
  $('#pass').placeholder=value?'至少 12 位':'';
  $('#auth h2').textContent=value?'加入展会团队':'团队登录';
  $('#authSubmit').textContent=value?'加入团队':'登录';
  $('#joinToggle').textContent=value?'已有账号，去登录':'用邀请码加入';
  $('#loginError').textContent='';
}
$('#joinToggle').onclick=()=>joinMode(!joining);
$('#loginForm').onsubmit=async e=>{
  e.preventDefault();const btn=e.target.querySelector('button');btn.disabled=true;
  try{const data={username:$('#account').value.trim(),password:$('#pass').value};
    if(joining)data.invite=$('#invite').value.trim();
    const a=await api(joining?'join':'login',data,null);
    $('#invite').value='';joinMode(false);
    $('#pass').value='';await enter(a);}
  catch(err){$('#loginError').textContent=err.status?err.message:'连接失败，请检查网络后再登录';}
  finally{btn.disabled=false;}
};
$('#who').onclick=async()=>{
  if(!confirm(dirtyForm?'未保存的表单会清空，退出登录？':'退出当前账号？'))return;
  const old=identity;lock();try{await api('logout',{},old);}catch{}
};
function renderTeam(){
  const f=$('#memberFilter'),selected=f.value,counts=new Map();
  for(const r of leads)counts.set(r.by,(counts.get(r.by)||0)+1);
  f.replaceChildren(new Option('全部登记人（'+leads.length+'）',''));
  for(const [who,n] of [...counts].sort((a,b)=>a[0].localeCompare(b[0],'zh-CN')))f.add(new Option(who+'（'+n+'）',who));
  if(counts.has(selected))f.value=selected;
  const rows=leads.filter(r=>!f.value||r.by===f.value);
  $('#cnt').textContent=leads.length||'';
  $('#list').innerHTML=rows.map(r=>'<button type="button" class="row" style="border:0;border-bottom:1px solid #ddd;width:100%;background:white;text-align:left;font:inherit" data-key="'+esc(r.id)+'"><div><b>'+esc(r.company)+'</b><span>'+esc(r.name)+' · '+esc(r.by)+' 登记 · '+fmt(r.ts)+'</span></div></button>').join('')||'<div class="empty">暂无团队客户</div>';
  const own=leads.filter(r=>r.owner===identity.id);
  $('#stats').innerHTML=[[own.length,'我已登记'],[own.filter(r=>r.intent==='高').length,'我的高意向'],[leads.length,'团队登记']].map(([n,c])=>'<div class="card"><div class="num">'+n+'</div><div>'+c+'</div></div>').join('');
}
$('#memberFilter').onchange=()=>{$('#detail').hidden=true;detailKey='';renderTeam();};
async function details(k){
  const r=leads.find(x=>x.id===k),current=identity;
  if(!r)return;
  detailKey=k;
  const box=$('#detail');box.hidden=false;box.replaceChildren();
  const h=document.createElement('h3');h.textContent=r.company;box.append(h);
  for(const [label,key] of COLS.filter(c=>c[1]!=='company')) {
    const value=val(r,key);if(!value)continue;
    const p=document.createElement('p');p.textContent=label+'　'+value;box.append(p);
  }
  let photo='';
  try{
    if(r.hasPhoto){photo=(await api('photo/'+encodeURIComponent(k))).photo;
      if(identity!==current||detailKey!==k)return;
      if(photo&&safePhoto(photo)){const img=new Image();img.alt='名片照片';img.src=photo;box.append(img);}}
    if(r.owner===identity.id){const edit=document.createElement('button');edit.className='btn small';edit.textContent='修改我的登记';
      edit.onclick=()=>{fill({...r,photo});dirtyForm=false;show('add');window.scrollTo(0,0);};box.append(edit);}
  }catch{toast('名片尚未加载，请联网重试');}
}
$('#list').onclick=e=>{const row=e.target.closest('[data-key]');if(row)details(row.dataset.key);};
async function reloadQueue(){
  const current=identity;if(!current)return;
  const ownerScope=scope(),items=await storeOp('queue','readonly',s=>s.getAll());
  if(identity!==current)return;
  pending=items.filter(v=>v.scope===ownerScope);
  $('#draftBox').hidden=!pending.length;
  const failed=pending.filter(v=>v.error);
  $('#draftText').textContent=failed.length?failed.length+' 条需要核对：'+failed[0].error:pending.length+' 条已存本机，等待同步';
  $('#dismissFailed').hidden=!failed.length;
}
async function enqueue(row,base,legacy=false){
  const ownerScope=scope(),key=ownerScope+':'+row.id;
  await storeOp('queue','readwrite',s=>s.add({key,scope:ownerScope,op:{lead:row,base,legacy,requestId:id()}}));
}
async function tick(){
  if(busy||!identity)return;
  if(Date.now()>identity.until){lock();$('#loginError').textContent='请重新登录，草稿仍保留';return;}
  busy=true;const current=identity;
  try{
    await reloadQueue();
    for(const item of pending){
      if(identity!==current)return;
      if(item.error)continue;
      try{await api('save',item.op,current);}
      catch(e){
        if([400,403,409,413].includes(e.status)){item.error=e.message;await storeOp('queue','readwrite',s=>s.put(item));continue;}throw e;
      }
      if(item.op.legacy)await storeOp('imported','readwrite',s=>s.put(true,item.key));
      await storeOp('queue','readwrite',s=>s.delete(item.key));
    }
    if(identity!==current)return;
    const data=await api('team?since='+generation);
    if(identity!==current)return;
    if(data){leads=data.leads;generation=data.seq;renderTeam();if(detailKey&&!$('#detail').hidden)await details(detailKey);}
    lastRead=Date.now();await reloadQueue();await legacyInfo();
    if(identity===current)say(pending.length?'有登记尚未同步':'已同步');
  }catch(e){if(identity===current){if(e.status===401){lock();$('#loginError').textContent='请重新登录';}else say('连接中断 · '+(lastRead?'上次同步 '+fmt(lastRead):'等待连接'));}}
  finally{busy=false;}
}
$('#form').oninput=()=>{dirtyForm=true;};
$('#form').onsubmit=async e=>{
  e.preventDefault();if(!identity)return;const submit=$('#save');submit.disabled=true;
  try{
    const row={id:editing||id(),ts:editing?editTime:Date.now(),photo,...readChips()};
    for(const k of ['company','name','title','phone','note'])row[k]=$('#'+k).value.trim();
    if(!row.company||!row.name){toast('请填写公司和姓名');return;}
    await enqueue(row,editing?editVersion:0);fill(null);dirtyForm=false;await reloadQueue();say('已存本机，等待同步');tick();
  }catch{toast('未保存。请保留表单，检查存储空间或待同步草稿');}
  finally{submit.disabled=false;}
};
async function legacyInfo(){
  const current=identity;if(!current)return;
  const ownerScope=scope(),old=await all(),keys=new Set(await storeOp('imported','readonly',s=>s.getAllKeys()));
  if(identity!==current)return;
  historyRows=old.filter(r=>r.by===me&&!keys.has(ownerScope+':'+r.id)&&!pending.some(x=>x.op.lead.id===r.id));
  const unmatched=old.filter(r=>r.by!==me).length;
  $('#legacyBox').hidden=!historyRows.length&&!unmatched;$('#migrate').hidden=!historyRows.length;
  $('#legacyText').textContent=(historyRows.length?'此设备有 '+historyRows.length+' 条署名「'+me+'」的旧登记。':'')+(unmatched?'另有 '+unmatched+' 条其他署名记录，请由原登记人登录核对。':'');
}
$('#migrate').onclick=async()=>{
  if(!confirm('将本人名下的 '+historyRows.length+' 条旧登记（含名片）分享给全部团队成员？原手机记录会保留。'))return;
  $('#migrate').disabled=true;
  try{for(const r of historyRows)await enqueue(r,0,true);await reloadQueue();await legacyInfo();await tick();}
  catch{toast('部分记录尚未加入队列，请重试');}finally{$('#migrate').disabled=false;}
};
$('#draftExport').onclick=()=>give(EVENT+'_待同步草稿.json',JSON.stringify({by:me,leads:pending.map(x=>({...x.op.lead,by:me}))}),'application/json');
$('#dismissFailed').onclick=async()=>{
  if(!confirm('请先导出草稿。确认已核对并移除本机冲突草稿？服务器记录会保留。'))return;
  for(const p of pending.filter(x=>x.error))await storeOp('queue','readwrite',s=>s.delete(p.key));
  await reloadQueue();await tick();
};
async function exportOwn(json){
  try{
    await tick();if(pending.length||!lastRead){toast('请完成同步后再导出，离线草稿可单独导出');return;}
    const own=leads.filter(r=>r.owner===identity.id);
    if(!own.length){toast('尚无本人登记');return;}
    if(!json){await give(EVENT+'_'+me+'.csv',csv(own),'text/csv');return;}
    const rows=[];for(const r of own){const photo=r.hasPhoto?(await api('photo/'+encodeURIComponent(r.id))).photo:'';rows.push({...r,photo});}
    await give(EVENT+'_'+me+'.json',JSON.stringify({event:EVENT,by:me,leads:rows}),'application/json');
  }catch{toast('导出失败，请联网后重试');}
}
$('#expJson').onclick=()=>exportOwn(true);$('#expCsv').onclick=()=>exportOwn(false);
(async()=>{
  $('nav').hidden=true;$('#auth').hidden=false;
  if (!window.EXPO_API_ORIGIN) {
    $('#auth h2').textContent='团队同步尚未开通';
    $('#loginForm').hidden=true;
    $('#joinToggle').hidden=true;
    const back=document.createElement('a');
    back.href='../';
    back.textContent='返回展会登记';
    $('#auth').append(back);
    return;
  }
  try{await openDb();spool=await openSpool();const saved=JSON.parse(sessionStorage.getItem(authKey)||'null');
    if(saved&&saved.until>Date.now())await enter(saved);else lock();
    setInterval(()=>{if(!document.hidden)tick();},3000);window.addEventListener('online',tick);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick();});
  }catch{lock();$('#loginForm button').disabled=true;$('#loginError').textContent='手机存储不可用，请用普通浏览窗口打开';}
  if('serviceWorker' in navigator)navigator.serviceWorker.register('./worker.js').catch(()=>{});
})();

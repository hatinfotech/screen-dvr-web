/* Public client. Device address and label only are stored on this browser.
   Credentials go directly to the selected HTTPS POS, never to GitHub. */
'use strict';
const DvrRemote=(() => {
 const $=id=>document.getElementById(id),STORE='screen-dvr-devices-v1';
 let devices=[],endpoint='',accessToken='',csrf='',connected=false,onConnected=()=>{};
 try {
  const saved=JSON.parse(localStorage.getItem(STORE)||'[]');
  if(Array.isArray(saved))devices=saved.filter(d=>d&&typeof d.name==='string'&&typeof d.url==='string').slice(0,50);
 } catch(_){}
 function normalizeEndpoint(value){
  const u=new URL(value.trim());
  if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||!['','/'].includes(u.pathname))
   throw Error('Nhập địa chỉ HTTPS của máy DVR, không kèm tài khoản hoặc đường dẫn.');
  return u.origin;
 }
 function save(){
  try{localStorage.setItem(STORE,JSON.stringify(devices))}catch(_){}
 }
 function showDevices(){
  const list=$('remoteDeviceList');list.replaceChildren();
  if(!devices.length){const label=document.createElement('p');label.className='muted';label.textContent='Chưa có thiết bị. Nhập địa chỉ máy DVR bên dưới.';list.append(label);return}
  devices.forEach(d=>{
   let row=document.createElement('div'),btn=document.createElement('button'),remove=document.createElement('button'),name=document.createElement('strong'),address=document.createElement('small');
   row.className='remote-device';btn.type='button';btn.className='remote-device-select';
   name.textContent=d.name;address.textContent=d.url;btn.append(name,address);
   btn.onclick=()=>{$('remoteName').value=d.name;$('remoteEndpoint').value=d.url;setStatus('','');$('remoteUser').focus()};
   remove.type='button';remove.textContent='Xóa';remove.className='remote-remove';
   remove.onclick=()=>{if(confirm('Xóa thiết bị khỏi danh sách trên trình duyệt này?')){devices=devices.filter(x=>x.url!==d.url);save();showDevices()}};
   row.append(btn,remove);list.append(row);
  });
 }
 function setStatus(text,kind='muted'){
  const el=$('remoteStatus');el.textContent=text;el.className=kind;
 }
 function setBusy(b){
  $('remoteLogin').disabled=b;$('remoteTest').disabled=b;$('remoteName').disabled=b;$('remoteEndpoint').disabled=b;$('remoteUser').disabled=b;$('remotePassword').disabled=b;
 }
 function timeoutSignal(ms){
  if(typeof AbortSignal.timeout==='function')return AbortSignal.timeout(ms);
  const controller=new AbortController();setTimeout(()=>controller.abort(),ms);return controller.signal;
 }
 async function requestAt(base,path,options={},auth=''){
  const u=new URL(path,base);
  if(u.origin!==base||!path.startsWith('/')||path.startsWith('//'))throw Error('Địa chỉ API không hợp lệ.');
  const headers=new Headers(options.headers||{});
  if(auth)headers.set('Authorization','Bearer '+auth);
  return window.fetch(u.href,{signal:timeoutSignal(options.method==='POST'?45000:15000),...options,headers,mode:'cors',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
 }
 async function probe(base){
  let r;
  try{r=await requestAt(base,'/api/remote-info',{signal:timeoutSignal(10000)})}
  catch(_){throw Error('Không kết nối được. Kiểm tra Wi-Fi LAN/VPN, cổng HTTPS, chứng chỉ tin cậy và quyền truy cập mạng nội bộ. Hãy thử mở địa chỉ DVR trực tiếp.')}
  if(!r.ok)throw Error('Máy DVR chưa cho phép giao diện public hoặc chưa cập nhật API.');
  const data=await r.json();
  if(data.service!=='screen-dvr'||data.remote_api!==1)throw Error('Không đúng phiên bản Screen DVR.');
 }
 $('remoteTest').onclick=async()=>{
  setBusy(true);setStatus('Đang kiểm tra kết nối…');
  try{const url=normalizeEndpoint($('remoteEndpoint').value);await probe(url);setStatus('Đã kết nối Screen DVR.','good')}
  catch(e){setStatus(e.message,'danger')}finally{setBusy(false)}
 };
 $('remoteNewDevice').onclick=()=>{$('remoteName').value='';$('remoteEndpoint').value='';$('remoteUser').value='';$('remotePassword').value='';setStatus('');$('remoteName').focus()};
 $('remoteForm').onsubmit=async e=>{
  e.preventDefault();setBusy(true);setStatus('Đang kết nối…');
  let password=$('remotePassword');
  try{
   const url=normalizeEndpoint($('remoteEndpoint').value);
   await probe(url);
   const r=await requestAt(url,'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:$('remoteUser').value,password:password.value}),signal:timeoutSignal(20000)});
   password.value='';
   const result=await r.json();
   if(!r.ok)throw Error(result.error||'Không thể đăng nhập.');
   if(typeof result.token!=='string'||typeof result.csrf!=='string')throw Error('Máy DVR không hỗ trợ phiên đăng nhập public.');
   endpoint=url;accessToken=result.token;csrf=result.csrf;connected=true;
   const name=$('remoteName').value.trim()||url;
   devices=[{name,url},...devices.filter(d=>d.url!==url)].slice(0,50);save();
   $('remotePanel').hidden=true;$('remoteWorkspace').hidden=false;
   $('remoteDirect').href=url;
   window.scrollTo(0,0);
   onConnected();
  }catch(e){setStatus(e.message,'danger')}
  finally{password.value='';setBusy(false)}
 };
 async function apiFetch(path,options={}){
  if(!connected)throw Error('Chưa chọn máy DVR.');
  return requestAt(endpoint,path,options,accessToken);
 }
 async function mediaURL(name,csrfToken){
  const r=await apiFetch('/api/media-ticket',{method:'POST',headers:{'Content-Type':'application/json','X-DVR-CSRF':csrfToken},body:JSON.stringify({name})});
  if(r.status===401){returnToDevices();throw Error('Phiên đăng nhập đã hết hạn.')}
  const d=await r.json();
  if(!r.ok)throw Error(d.error||'Không thể mở bản ghi.');
  const url=new URL(d.url,endpoint);
  if(url.origin!==endpoint||url.pathname!=='/video/'+encodeURIComponent(name)||!url.searchParams.get('ticket'))
    throw Error('URL video không hợp lệ.');
  return url.href;
 }
 function returnToDevices(){
  connected=false;accessToken=csrf=endpoint='';
  // A full reload also clears video, microphone, Web Audio and session memory.
  location.replace(new URL('./',location.href).href);
 }
 async function disconnect(){
  if(connected)try{await apiFetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json','X-DVR-CSRF':csrf},body:'{}',signal:timeoutSignal(3000)})}catch(_){}
  returnToDevices();
 }
 $('remoteSwitch').onclick=disconnect;
 showDevices();
 return {fetch:apiFetch,mediaURL,returnToDevices,disconnect,connected:()=>connected,onConnected:fn=>{onConnected=fn}};
})();

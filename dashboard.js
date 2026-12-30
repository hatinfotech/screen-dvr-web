const $=id=>document.getElementById(id);
const player=$('player'), list=$('list'), filter=$('filter');
let selected='', files=[], last=null, dirty=false, running=false, token='', liveMode=false, liveBusy=false, liveURL='';
function mode(live){liveMode=live;$('livePanel').hidden=!live;$('replayPanel').hidden=live;$('liveTab').className=live?'active':'';$('replayTab').className=live?'':'active';if(live){player.pause();liveFrame();audioButtons()}else{if(selectedAudioChannel()!=='both')ensureReplayChannel().catch(()=>{});if(talking)stopTalk();if(listenCtx)toggleListen();if(liveURL){URL.revokeObjectURL(liveURL);liveURL=''}$('liveImage').removeAttribute('src')}}
async function liveFrame(){if(!liveMode||liveBusy||document.hidden)return;liveBusy=true;try{let r=await DvrRemote.fetch('/live.jpg',{cache:'no-store'});if(!r.ok)throw Error('Đang chờ hình ảnh');let b=await r.blob();if(!liveMode)return;let u=URL.createObjectURL(b);$('liveImage').src=u;if(liveURL)URL.revokeObjectURL(liveURL);liveURL=u;$('liveStatus').textContent='● Trực tiếp · 2 FPS'}catch(e){if(liveMode){$('liveStatus').textContent=last?.health?.state==='scheduled_wait'?'Ngoài lịch ghi hình · Chưa có hình trực tiếp':'Đang chờ hình ảnh trực tiếp…';if(liveURL){URL.revokeObjectURL(liveURL);liveURL=''}$('liveImage').removeAttribute('src')}}finally{liveBusy=false}}
$('liveTab').onclick=()=>mode(true);$('replayTab').onclick=()=>mode(false);setInterval(liveFrame,500);
const fmt=n=>n.slice(7,11)+'-'+n.slice(11,13)+'-'+n.slice(13,15)+' '+n.slice(16,18)+':'+n.slice(18,20)+':'+n.slice(20,22);
const gib=n=>(n/1073741824).toFixed(2);
const DAY=86400000,MIN=60000,HOUR=3600000;
let cursor=0, timelineSig='',listSig='', dragging=false, followPlayback=false, playbackStart=0, pendingOffset=0,pendingPlay=false;
// Playback rate controller: high-speed scan keeps native play/pause and
// advances the actual media position, so timeline and auto-next still work.
// BEGIN REPLAY RATE CONTROLLER
class ReplayRateController {
 constructor(media,now=()=>performance.now()){
  this.media=media;this.now=now;this.requested=1;this.native=1;this.scanning=false;this.silent=false;this.savedMute=null;this.reset();
 }
 reset(){this.anchor=null;this.ownSeek=false;this.lastTick=null}
 setRate(rate){
  if(!Number.isFinite(rate)||rate<.25||rate>20)return;
  this.requested=rate;this.reset();
  // 20x uses a timed scan at a supported base rate even if the engine
  // accepts higher rates: this avoids requiring full 20x decode throughput.
  const base=rate>16?4:rate;
  for(const candidate of [...new Set([base,...[4,2,1,.5].filter(v=>v<base)])]){
   try{
    this.media.defaultPlaybackRate=candidate;this.media.playbackRate=candidate;
    if(Math.abs(this.media.playbackRate-candidate)<.001)break;
   }catch(_){}
  }
  this.native=this.media.playbackRate;
  this.scanning=this.native+.001<rate;
  const silent=rate>4||this.scanning;
  const wasSilent=this.silent;this.silent=silent;
  if(silent&&!wasSilent)this.savedMute=this.media.muted;
  if(silent)this.media.muted=true;
  if(!silent&&wasSilent){this.media.muted=this.savedMute;this.savedMute=null}
 }
 onSeeking(){if(!this.ownSeek)this.reset()}
 onSeeked(){this.ownSeek=false}
 onWaiting(){if(!this.ownSeek)this.reset()}
 onVolumeChange(){if(this.silent&&!this.media.muted)this.media.muted=true}
 tick(eligible=true){
  const m=this.media,now=this.now();
  if(!this.scanning||!eligible||m.paused||m.ended||!Number.isFinite(m.duration)||m.readyState<1){this.reset();return}
  // Never queue multiple seeks. If rendering or network stalls, re-anchor
  // instead of skipping a whole interval when the tab resumes.
  if(m.seeking)return;
  if(m.readyState<2){this.reset();return}
  if(!this.anchor||this.lastTick===null||now-this.lastTick>1500){
   this.anchor={wall:now,media:m.currentTime};this.lastTick=now;return;
  }
  this.lastTick=now;
  const target=Math.min(Math.max(0,m.duration-.05),this.anchor.media+(now-this.anchor.wall)*this.requested/1000);
  if(target-m.currentTime<.75)return;
  try{this.ownSeek=true;m.currentTime=target}catch(_){this.reset()}
 }
}
// END REPLAY RATE CONTROLLER
const replayRate=new ReplayRateController(player);
const speedControl=$('playbackSpeed'),availableSpeeds=Array.from(speedControl.options,o=>Number(o.value));
function refreshSpeed(){
 const rate=replayRate.requested,idx=availableSpeeds.indexOf(rate);
 speedControl.value=String(rate);
 $('speedDown').disabled=idx<=0;$('speedUp').disabled=idx>=availableSpeeds.length-1;
 $('speedHint').textContent=replayRate.scanning?'Tua nhanh · Tắt tiếng':replayRate.silent?'Tắt tiếng':'';
 $('speedHint').title=replayRate.scanning?'Tua theo thời gian, có thể bỏ qua khung hình; tốc độ thực tế phụ thuộc mạng và trình duyệt.':'Âm thanh tự tắt ở tốc độ trên 4×.';
}
function setReplaySpeed(rate){replayRate.setRate(rate);refreshSpeed();applyReplayChannel()}
speedControl.onchange=()=>setReplaySpeed(Number(speedControl.value));
$('speedDown').onclick=()=>{const i=availableSpeeds.indexOf(replayRate.requested);if(i>0)setReplaySpeed(availableSpeeds[i-1])};
$('speedUp').onclick=()=>{const i=availableSpeeds.indexOf(replayRate.requested);if(i<availableSpeeds.length-1)setReplaySpeed(availableSpeeds[i+1])};
player.addEventListener('ratechange',()=>{
 // Honor the native browser menu where available; source changes are
 // handled separately on loadedmetadata.
 if(player.readyState<1||Math.abs(player.playbackRate-replayRate.native)<.001)return;
 const rate=player.playbackRate;
 if(availableSpeeds.includes(rate))setReplaySpeed(rate);
 else setReplaySpeed(replayRate.requested);
});
player.addEventListener('seeking',()=>replayRate.onSeeking());
player.addEventListener('seeked',()=>replayRate.onSeeked());
player.addEventListener('waiting',()=>replayRate.onWaiting());
player.addEventListener('volumechange',()=>replayRate.onVolumeChange());
for(const event of ['pause','ended','emptied','error'])player.addEventListener(event,()=>replayRate.reset());
document.addEventListener('visibilitychange',()=>replayRate.reset());
setInterval(()=>replayRate.tick(!!selected&&!liveMode&&!dragging&&!document.hidden),250);
refreshSpeed();

function civilTime(name){
 let m=/^screen-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{6})\.mp4$/.exec(name);
 if(!m)return NaN;
 return Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5],+m[6],+m[7].slice(0,3));
}
function serverNow(){let v=last?.server_time;return v?Date.parse(v+'Z'):Date.now()}
function isoDay(t){return new Date(t).toISOString().slice(0,10)}
function clock(t){return new Date(t).toISOString().slice(11,19)}
function dayStart(){return Date.parse(filter.value+'T00:00:00Z')}
function durationText(ms){
 if(!ms)return'—';let s=Math.round(ms/1000),h=Math.floor(s/3600),m=Math.floor(s%3600/60),r=s%60;
 return (h?h+'g ':'')+(m?m+'p ':'')+(r||!m&&!h?r+'s':'').trim();
}
function knownClips(){return files.filter(f=>Number.isFinite(f.duration_ms)&&f.duration_ms>0).map(f=>({...f,start:civilTime(f.name),end:civilTime(f.name)+f.duration_ms})).filter(f=>Number.isFinite(f.start)).sort((a,b)=>a.start-b.start)}
function dayClips(){let a=dayStart(),b=a+DAY;return knownClips().filter(f=>f.start<b&&f.end>a)}
function getActiveClip(){let f=last?.active_record;if(!f||!f.duration_ms)return null;let start=civilTime(f.name);return Number.isFinite(start)?{...f,start,end:start+f.duration_ms}:null}
let calendarMonth='',calendarSig='',zoomHours=24,zoomRAF=0,wheelDelta=0,wheelAnchor=0,timelineUserUntil=0;
function monthStart(month){return Date.parse(month+'-01T00:00:00Z')}
function shiftMonth(month,delta){let d=new Date(monthStart(month));return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+delta,1)).toISOString().slice(0,7)}
function calendarAvailability(){
 let days=new Map();
 function add(f,active=false){
  if(!Number.isFinite(f.start)||!Number.isFinite(f.end))return;
  let t=Date.parse(isoDay(f.start)+'T00:00:00Z'),end=Math.min(f.end,f.start+8*DAY);
  for(;t<end;t+=DAY){let key=isoDay(t),old=days.get(key)||{count:0,audio:false,active:false};old.count+=active?0:1;old.audio=old.audio||!!f.has_audio;old.active=old.active||active;days.set(key,old)}
 }
 knownClips().forEach(f=>add(f));let ac=getActiveClip();if(ac)add(ac,true);
 return days
}
function drawCalendar(){
 if(!filter.value)return;
 if(!calendarMonth)calendarMonth=filter.value.slice(0,7);
 let days=calendarAvailability(),today=isoDay(serverNow()),month=calendarMonth;
 let sig=[month,filter.value,today,...Array.from(days.entries()).map(([d,v])=>d+':'+v.count+':'+v.audio+':'+v.active)].join('|');
 if(calendarSig===sig)return;calendarSig=sig;
 let grid=$('calendarGrid');grid.replaceChildren();
 const start=monthStart(month),d=new Date(start),year=d.getUTCFullYear(),m=d.getUTCMonth(),offset=(d.getUTCDay()+6)%7,length=new Date(Date.UTC(year,m+1,0)).getUTCDate();
 $('calendarTitle').textContent='Tháng '+(m+1)+' / '+year;$('nextMonth').disabled=month>=today.slice(0,7);
 for(let name of ['T2','T3','T4','T5','T6','T7','CN']){let e=document.createElement('div');e.className='calendar-weekday';e.textContent=name;grid.append(e)}
 let cells=Math.ceil((offset+length)/7)*7;
 for(let i=0;i<cells;i++){
  let btn=document.createElement('button'),n=i-offset+1;btn.type='button';btn.className='calendar-date';
  if(n<1||n>length){btn.classList.add('blank');btn.disabled=true;btn.setAttribute('aria-hidden','true');grid.append(btn);continue}
  let key=isoDay(start+(n-1)*DAY),info=days.get(key);
  btn.textContent=n;btn.disabled=key>today;
  if(info&&(info.count||info.active)){btn.classList.add('has-recording');if(info.audio)btn.classList.add('has-audio')}
  if(key===filter.value){btn.classList.add('selected');btn.setAttribute('aria-pressed','true')}else btn.setAttribute('aria-pressed','false');
  if(key===today)btn.classList.add('today');
  let label=key+(info?' · '+info.count+' bản ghi'+(info.active?' · Đang ghi':''):' · Không có bản ghi');btn.title=label;btn.setAttribute('aria-label',label);
  btn.onclick=()=>changeDay(key);grid.append(btn)
 }
}
$('prevMonth').onclick=()=>{calendarMonth=shiftMonth(calendarMonth||filter.value.slice(0,7),-1);calendarSig='';drawCalendar()};
$('nextMonth').onclick=()=>{let n=shiftMonth(calendarMonth||filter.value.slice(0,7),1);if(n<=isoDay(serverNow()).slice(0,7)){calendarMonth=n;calendarSig='';drawCalendar()}};
function zoomText(hours){let m=Math.round(hours*60);return m<60?m+' phút':m%60?Math.floor(m/60)+'g '+m%60+'p':Math.floor(m/60)+' giờ'}
function zoomAround(value,fraction,anchor){
 const sc=$('timelineScroll'),canvas=$('timelineCanvas');
 if(!sc.clientWidth||!canvas.offsetWidth)return;
 const x=Math.max(0,Math.min(sc.clientWidth,anchor)),next=Math.min(24,Math.max(.5,value));
 timelineUserUntil=Date.now()+15000;
 if(Math.abs(next-zoomHours)>=.0001){zoomHours=next;timelineSig='';renderTimeline()}
 sc.scrollLeft=Math.max(0,Math.min(sc.scrollWidth-sc.clientWidth,fraction*canvas.offsetWidth-x));
}
function zoomAt(value,anchor){
 const sc=$('timelineScroll'),canvas=$('timelineCanvas');
 if(!sc.clientWidth||!canvas.offsetWidth)return;
 const x=Math.max(0,Math.min(sc.clientWidth,anchor));
 zoomAround(value,(sc.scrollLeft+x)/canvas.offsetWidth,x);
}
function buttonZoom(multiplier){
 const sc=$('timelineScroll'),c=$('timelineCanvas'),x=(cursor-dayStart())/DAY*c.offsetWidth-sc.scrollLeft;
 zoomAt(zoomHours*multiplier,x>=0&&x<=sc.clientWidth?x:sc.clientWidth/2)
}
$('zoomOut').onclick=()=>buttonZoom(1.5);$('zoomIn').onclick=()=>buttonZoom(1/1.5);
$('timelineScroll').addEventListener('wheel',e=>{
 const sc=$('timelineScroll');
 if(e.shiftKey){e.preventDefault();sc.scrollLeft+=e.deltaY||e.deltaX;timelineUserUntil=Date.now()+15000;return}
 if(Math.abs(e.deltaX)>Math.abs(e.deltaY)){timelineUserUntil=Date.now()+15000;return}
 if(!e.deltaY)return;e.preventDefault();
 let delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?sc.clientHeight:1);
 wheelDelta+=Math.max(-250,Math.min(250,delta));wheelAnchor=e.clientX-sc.getBoundingClientRect().left;
 if(!zoomRAF)zoomRAF=requestAnimationFrame(()=>{zoomRAF=0;let d=wheelDelta;wheelDelta=0;zoomAt(zoomHours*Math.exp(d*.003),wheelAnchor)});
},{passive:false});

function setCursor(t,ensure=false){
 let a=dayStart();if(!Number.isFinite(a))return;
 cursor=Math.min(a+DAY-1,Math.max(a,t));let sec=Math.floor((cursor-a)/1000),frac=(cursor-a)/DAY;
 $('playhead').style.left=(frac*100)+'%';$('timelineClock').textContent=clock(cursor);
 $('timelineTrack').setAttribute('aria-valuenow',String(sec));$('timelineTrack').setAttribute('aria-valuetext',clock(cursor));
 if(document.activeElement!==$('jumpTime'))$('jumpTime').value=clock(cursor);
 if(ensure)ensureCursor(false);
}
function ensureCursor(center){
 let sc=$('timelineScroll'),c=$('timelineCanvas'),a=dayStart(),x=(cursor-a)/DAY*c.offsetWidth;
 if(!Number.isFinite(x)||!sc.clientWidth)return;
 if(!center&&Date.now()<timelineUserUntil)return;
 if(center||x<sc.scrollLeft+8||x>sc.scrollLeft+sc.clientWidth-8)sc.scrollLeft=Math.max(0,x-sc.clientWidth/2);
}
function renderTimeline(){
 if(!filter.value){filter.value=isoDay(serverNow());cursor=dayStart();let first=dayClips()[0];cursor=first?Math.max(dayStart(),first.start):Math.min(dayStart()+DAY-1,serverNow());}
 filter.max=isoDay(serverNow());$('nextDay').disabled=filter.value>=filter.max;
 let a=dayStart(),b=a+DAY,clips=dayClips(),activeClip=getActiveClip(),zoom=zoomHours;
 let sig=[filter.value,zoom,...clips.map(f=>f.name+':'+f.duration_ms+':'+f.has_audio),activeClip?.name,activeClip?.duration_ms].join('|');
 $('zoomLabel').textContent=zoomText(zoom);$('zoomOut').disabled=zoom>=24;$('zoomIn').disabled=zoom<=.5;
 if(sig===timelineSig){setCursor(cursor);return}
 timelineSig=sig;let canvas=$('timelineCanvas'),ticks=$('timelineTicks'),track=$('timelineTrack');
 canvas.style.width=(24/zoom*100)+'%';ticks.replaceChildren();track.replaceChildren();
 let step=zoom>=12?2*HOUR:zoom>=6?HOUR:zoom>=2?15*MIN:zoom>=1?10*MIN:5*MIN;
 for(let offset=0;offset<DAY;offset+=step){
  let tick=document.createElement('div');tick.className='tick';tick.style.left=(offset/DAY*100)+'%';
  let label=document.createElement('span');label.textContent=clock(a+offset).slice(0,5);tick.append(label);ticks.append(tick);
 }
 function bar(f,ongoing=false){
  let start=Math.max(a,f.start),end=Math.min(b,f.end);if(end<=start)return;
  let el=document.createElement('div');el.className='segment'+(ongoing?' active':f.has_audio?' audio':'');
  el.style.left=((start-a)/DAY*100)+'%';el.style.width=((end-start)/DAY*100)+'%';
  el.title=clock(start)+' – '+clock(end)+(ongoing?' · Đang ghi':f.has_audio?' · Có âm thanh':'');
  track.append(el);
 }
 clips.forEach(f=>bar(f));if(activeClip&&activeClip.start<b&&activeClip.end>a)bar(activeClip,true);
 let merged=[],total=0;for(let f of clips){let l=Math.max(a,f.start),r=Math.min(b,f.end),prev=merged.at(-1);if(prev&&l<=prev[1])prev[1]=Math.max(prev[1],r);else merged.push([l,r])}for(let [l,r] of merged)total+=r-l;
 $('timelineCoverage').textContent=clips.length?clips.length+' đoạn · '+durationText(total):'Chưa có bản ghi hoàn tất';
 if(!Number.isFinite(cursor)||cursor<a||cursor>=b)cursor=clips.length?Math.max(a,clips[0].start):a;
 setCursor(cursor);
}
function changeDay(value){
 if(!value)return;
 if(liveMode)mode(false);player.pause();followPlayback=false;filter.value=value;calendarMonth=value.slice(0,7);calendarSig='';timelineSig='';listSig='';timelineUserUntil=0;
 let first=dayClips()[0];cursor=first?Math.max(dayStart(),first.start):dayStart();
 $('timelineMessage').textContent='';draw();ensureCursor(true);
}
function selectClip(f,offset=0,autoplay=true){
 timelineUserUntil=0;mode(false);replayRate.reset();let start=civilTime(f.name);if(!Number.isFinite(start))return;
 let same=selected===f.name&&player.dataset.clip===f.name&&!player.error;
 selected=f.name;playbackStart=start;followPlayback=true;playbackAudioChannels=f.audio_channels||1;applyReplayChannel();
 let absolute=start+Math.max(0,offset)*1000;filter.value=isoDay(absolute);calendarMonth=filter.value.slice(0,7);calendarSig='';cursor=absolute;
 $('selected').textContent=fmt(f.name)+(f.has_audio?' · Có âm thanh':'');
 $('timelineMessage').textContent='';pendingOffset=Math.max(0,offset);pendingPlay=autoplay;
 if(same&&player.readyState>=1){setReplaySpeed(replayRate.requested);try{player.currentTime=Math.min(pendingOffset,Math.max(0,player.duration-.05))}catch(e){}if(autoplay)player.play().catch(()=>{});}
 else {loadRemoteClip(f.name)}
 draw();ensureCursor(false)
}
let remoteClipSequence=0;
async function loadRemoteClip(name){
 const seq=++remoteClipSequence;
 player.pause();player.removeAttribute('src');player.dataset.clip='';player.load();
 try{
  const url=await DvrRemote.mediaURL(name,token);
  if(seq!==remoteClipSequence||selected!==name||liveMode||!followPlayback)return;
  player.dataset.clip=name;player.src=url;player.load();
 }catch(e){if(seq===remoteClipSequence)$('timelineMessage').textContent=e.message}
}
function seekTimeline(t){
 let a=dayStart();if(!Number.isFinite(a))return;
 t=Math.max(a,Math.min(a+DAY-1,t));timelineUserUntil=0;setCursor(t,true);
 let matches=knownClips().filter(f=>f.start<=t&&t<f.end),clip=matches.at(-1);
 if(clip){selectClip(clip,(t-clip.start)/1000,true);return}
 player.pause();followPlayback=false;
 let ac=getActiveClip();
 if(ac&&ac.start<=t&&t<ac.end)$('timelineMessage').textContent='Đoạn này đang ghi, có thể xem sau khi file hoàn tất.';
 else $('timelineMessage').textContent='Không có bản ghi tại '+clock(t)+'. Chọn khoảng màu trên thanh thời gian.';
}
function draw(){
 renderTimeline();drawCalendar();
 let a=dayStart(),b=a+DAY;
 let v=files.filter(f=>{let t=civilTime(f.name);return t<b&&(t>=a||Number.isFinite(f.duration_ms)&&t+f.duration_ms>a)});
 let sig=[filter.value,selected,...v.map(f=>f.name+':'+f.size+':'+f.duration_ms+':'+f.has_audio)].join('|');
 if(sig===listSig)return;listSig=sig;list.replaceChildren();$('listCount').textContent=v.length+' file';
 if(!v.length){let p=document.createElement('p');p.className='muted';p.textContent='Chưa có bản ghi hoàn tất trong ngày.';list.append(p)}
 for(let f of v){
  let btn=document.createElement('button'),text=document.createElement('span'),time=document.createElement('small'),meta=document.createElement('span');
  text.textContent=fmt(f.name);time.className='filetime';let start=civilTime(f.name);
  time.textContent=f.duration_ms?clock(start)+' – '+clock(start+f.duration_ms)+(f.has_audio?' · Có âm thanh':''):'File chưa xác định được thời lượng';
  text.append(time);meta.className='file-meta';meta.textContent=(f.size/1048576).toFixed(1)+' MB';btn.append(text,meta);
  btn.className=(f.name===selected?'selected ':'')+(!f.duration_ms?'file-invalid':'');
  btn.onclick=()=>selectClip(f,0,true);list.append(btn)
 }
}
player.addEventListener('loadedmetadata',()=>{
 if(!selected)return;
 setReplaySpeed(replayRate.requested);
 try{player.currentTime=Math.min(pendingOffset,Math.max(0,player.duration-.05))}catch(e){}
 if(pendingPlay)player.play().catch(()=>{});
});
player.addEventListener('timeupdate',()=>{
 if(!selected||dragging||!followPlayback||liveMode)return;
 let t=playbackStart+player.currentTime*1000;
 if(isoDay(t)!==filter.value){filter.value=isoDay(t);calendarMonth=filter.value.slice(0,7);calendarSig='';cursor=t;timelineSig='';listSig='';draw()}
 setCursor(t,true)
});
player.addEventListener('ended',()=>{
 if(!$('autoNext').checked||!selected||liveMode)return;
 let all=knownClips(),next=all.find(f=>f.start>playbackStart+1);
 if(next){let gap=next.start-(playbackStart+player.duration*1000);selectClip(next,0,true);if(gap>2000)$('timelineMessage').textContent='Đã chuyển sang đoạn kế tiếp (bỏ qua khoảng không có bản ghi).';}
});
player.addEventListener('error',()=>{if(!player.dataset.clip)return;$('timelineMessage').textContent='Không phát được file này. File có thể chưa hoàn tất hoặc định dạng cũ không tương thích trình duyệt.'});
function pointerTime(e){let r=$('timelineTrack').getBoundingClientRect();return dayStart()+Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*DAY}
const timelineTrack=$('timelineTrack');
timelineTrack.onpointerdown=e=>{if(e.pointerType==='touch'||e.button!==0)return;e.preventDefault();dragging=true;timelineTrack.setPointerCapture(e.pointerId);setCursor(pointerTime(e));};
timelineTrack.onpointermove=e=>{if(e.pointerType!=='touch'&&dragging)setCursor(pointerTime(e));};
timelineTrack.onpointerup=e=>{if(e.pointerType==='touch'||!dragging)return;dragging=false;seekTimeline(pointerTime(e))};
timelineTrack.onpointercancel=e=>{if(e.pointerType!=='touch')dragging=false};
// BEGIN TOUCH TIMELINE GESTURE
class TouchTimelineGesture {
 constructor(){this.points=new Map();this.state=null}
 down(id,point,view){
  this.points.set(id,point);
  if(this.points.size===1){
   this.state={mode:'tap',point,scroll:view.scroll};
  }else if(this.points.size===2){
   const [a,b]=this.points.values(),mid=(a.x+b.x)/2;
   this.state={mode:'pinch',distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),zoom:view.zoom,
               fraction:(view.scroll+mid)/Math.max(1,view.width)};
  }else this.state={mode:'blocked'};
 }
 move(id,point){
  if(!this.points.has(id))return null;
  this.points.set(id,point);
  const s=this.state;
  if(!s)return null;
  if(s.mode==='pinch'&&this.points.size===2){
   const [a,b]=this.points.values(),distance=Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));
   return {kind:'zoom',zoom:s.zoom*s.distance/distance,fraction:s.fraction,x:(a.x+b.x)/2};
  }
  if(this.points.size!==1||s.mode==='blocked')return null;
  if(s.mode==='tap'&&Math.hypot(point.x-s.point.x,point.y-s.point.y)<8)return null;
  s.mode='pan';
  return {kind:'pan',scroll:s.scroll+s.point.x-point.x};
 }
 up(id,point,view,cancel=false){
  if(!this.points.has(id))return null;
  const s=this.state;
  this.points.delete(id);
  if(!this.points.size){
   this.state=null;
   if(!cancel&&s?.mode==='tap'&&Math.hypot(point.x-s.point.x,point.y-s.point.y)<8)return {kind:'seek',x:point.x};
  }else if(this.points.size===1){
   // Lifting one finger after a pinch never causes a tap/seek.
   this.state=cancel?{mode:'blocked'}:{mode:'pan',point:this.points.values().next().value,scroll:view.scroll};
  }else this.state={mode:'blocked'};
  return null;
 }
}
// END TOUCH TIMELINE GESTURE
const touchTimeline=$('timelineScroll'),touchGesture=new TouchTimelineGesture();
let touchFrame=0,touchAction=null;
function touchPosition(e){let rect=touchTimeline.getBoundingClientRect();return {x:e.clientX-rect.left,y:e.clientY-rect.top}}
function touchView(){return {scroll:touchTimeline.scrollLeft,width:$('timelineCanvas').offsetWidth,zoom:zoomHours}}
function applyTouch(action){
 if(!action)return;
 timelineUserUntil=Date.now()+15000;
 if(action.kind==='zoom')zoomAround(action.zoom,action.fraction,action.x);
 if(action.kind==='pan')touchTimeline.scrollLeft=action.scroll;
 if(action.kind==='seek'){const canvas=$('timelineCanvas');if(canvas.offsetWidth)seekTimeline(dayStart()+DAY*(touchTimeline.scrollLeft+action.x)/canvas.offsetWidth)}
}
function flushTouch(){
 if(touchFrame)cancelAnimationFrame(touchFrame);
 touchFrame=0;const action=touchAction;touchAction=null;applyTouch(action);
}
touchTimeline.addEventListener('pointerdown',e=>{
 if(e.pointerType!=='touch')return;
 e.preventDefault();flushTouch();timelineUserUntil=Date.now()+15000;
 touchGesture.down(e.pointerId,touchPosition(e),touchView());
 touchTimeline.setPointerCapture(e.pointerId);
});
touchTimeline.addEventListener('pointermove',e=>{
 if(e.pointerType!=='touch'||!touchGesture.points.has(e.pointerId))return;
 e.preventDefault();const action=touchGesture.move(e.pointerId,touchPosition(e));
 if(!action)return;touchAction=action;
 if(!touchFrame)touchFrame=requestAnimationFrame(()=>{touchFrame=0;const next=touchAction;touchAction=null;applyTouch(next)});
});
function finishTouch(e,cancel=false){
 if(e.pointerType!=='touch'||!touchGesture.points.has(e.pointerId))return;
 e.preventDefault();flushTouch();
 applyTouch(touchGesture.up(e.pointerId,touchPosition(e),touchView(),cancel));
}
touchTimeline.addEventListener('pointerup',e=>finishTouch(e));
touchTimeline.addEventListener('pointercancel',e=>finishTouch(e,true));
touchTimeline.addEventListener('lostpointercapture',e=>finishTouch(e,true));
if(navigator.maxTouchPoints>0){
 $('zoomHint').textContent='Chụm/mở 2 ngón';
 $('timelineScroll').setAttribute('aria-label','Thanh thời gian: chụm hoặc mở hai ngón để zoom, kéo một ngón để cuộn, chạm để xem');
}
timelineTrack.onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();setCursor(cursor+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?HOUR:MIN),true)}else if(e.key==='Enter'||e.key===' '){e.preventDefault();seekTimeline(cursor)}};
$('prevDay').onclick=()=>changeDay(isoDay(dayStart()-DAY));
$('nextDay').onclick=()=>{if(filter.value<filter.max)changeDay(isoDay(dayStart()+DAY))};
$('jump').onclick=()=>{let t=$('jumpTime').value;if(!t)return;let parts=t.split(':').map(Number);seekTimeline(dayStart()+(parts[0]*3600+parts[1]*60+(parts[2]||0))*1000)};
filter.onchange=()=>changeDay(filter.value);

function minuteTime(value){return String(Math.floor(value/60)).padStart(2,'0')+':'+String(value%60).padStart(2,'0')}
function timeMinute(value,fallback){if(!value)return fallback;const [h,m]=value.split(':').map(Number);return h*60+m}
function scheduleFields(){
 const enabled=$('scheduleEnabled').checked,start=$('scheduleStart'),end=$('scheduleEnd');
 start.disabled=end.disabled=!enabled;
 $('scheduleHint').textContent=!enabled?'Tắt lịch: ghi liên tục 24/7. Giờ tính theo máy POS.':start.value===end.value?'Giờ bắt đầu và kết thúc phải khác nhau.':(start.value>end.value?'Ghi qua đêm, kết thúc vào ngày hôm sau. ':'Ghi hằng ngày trong khung giờ đã đặt. ')+'Ngoài lịch, dịch vụ chờ và không ghi/xem trực tiếp.';
}
function fill(c){$('scheduleEnabled').checked=!!c.DVR_SCHEDULE_ENABLED;$('scheduleStart').value=minuteTime(c.DVR_SCHEDULE_START);$('scheduleEnd').value=minuteTime(c.DVR_SCHEDULE_END);scheduleFields();$('resolution').value=c.DVR_WIDTH+'x'+c.DVR_HEIGHT;$('fps').value=c.DVR_FPS;$('bitrate').value=c.DVR_BITRATE_KBPS;$('segment').value=c.DVR_SEGMENT_SECONDS/60;$('maxGiB').value=c.DVR_MAX_GIB;$('reserve').value=c.DVR_RESERVE_GIB;$('preventSleep').checked=!!c.DVR_PREVENT_SLEEP;$('audioMode').value=c.DVR_AUDIO_MODE;$('micGain').value=c.DVR_MIC_GAIN;$('systemGain').value=c.DVR_SYSTEM_GAIN;$('cameraGain').value=c.DVR_CAMERA_GAIN;$('talkEnabled').checked=!!c.DVR_TALK_ENABLED;$('talkVolume').value=c.DVR_TALK_VOLUME;estimate()}
function estimate(){let hours=(Number($('maxGiB').value)*1073741824*8)/((Number($('bitrate').value)+($('audioMode').value==='0'?0:($('cameraEnabled').checked?96:48)))*1000*3600);$('estimate').textContent=Number.isFinite(hours)?'Thời lượng lưu ước tính: '+hours.toFixed(1)+' giờ ghi liên tục.':''}
function settings(){let [w,h]=$('resolution').value.split('x').map(Number);return {DVR_WIDTH:w,DVR_HEIGHT:h,DVR_FPS:Number($('fps').value),DVR_BITRATE_KBPS:Number($('bitrate').value),DVR_SEGMENT_SECONDS:60*Number($('segment').value),DVR_MAX_GIB:Number($('maxGiB').value),DVR_RESERVE_GIB:Number($('reserve').value),DVR_PREVENT_SLEEP:$('preventSleep').checked?1:0,DVR_SCHEDULE_ENABLED:$('scheduleEnabled').checked?1:0,DVR_SCHEDULE_START:timeMinute($('scheduleStart').value,360),DVR_SCHEDULE_END:timeMinute($('scheduleEnd').value,1080),DVR_AUDIO_MODE:Number($('audioMode').value),DVR_MIC_GAIN:Number($('micGain').value),DVR_SYSTEM_GAIN:Number($('systemGain').value),DVR_CAMERA_GAIN:Number($('cameraGain').value),DVR_TALK_ENABLED:$('talkEnabled').checked?1:0,DVR_TALK_VOLUME:Number($('talkVolume').value)}}
function notice(text,error=false){let el=$('message');el.textContent=text;el.className='visible '+(error?'danger':'good')}
function render(d){last=d;token=d.csrf;files=d.files;let a=d.service.ActiveState, on=a==='active'||a==='activating';let h=d.health||{},scheduled=on&&h.state==='scheduled_wait',healthy=d.active&&h.state==='recording',recovering=on&&['stalled','stale','recovering'].includes(h.state);
 let text=scheduled?'Đang chờ lịch ghi hình':healthy?'Đang ghi hình':recovering?'Đang khôi phục ghi hình':d.service.ExecMainStatus==='77'&&!on?'Cần cấp lại quyền chia sẻ':a==='failed'?'Gặp lỗi':on?(d.active?'Đang kiểm tra bản ghi':'Đang chờ chia sẻ màn hình'):a==='deactivating'?'Đang dừng':'Đã dừng';
 $('recordHealth').textContent=scheduled?('Bắt đầu tiếp: '+String(h.next_start||'').replace('T',' ') + (h.inhibit?' · Chống sleep đang bật':d.config.DVR_PREVENT_SLEEP?' · Cảnh báo: chưa giữ được khóa chống sleep':'')):healthy?('File ghi hoạt động · '+(h.inhibit?'Chống sleep đang bật':d.config.DVR_PREVENT_SLEEP?'Cảnh báo: chưa giữ được khóa chống sleep':'Chống sleep đang tắt')):recovering?'Không nhận được dữ liệu ghi mới; đang tự phục hồi.':on?'Đang chờ dữ liệu ghi hình.':'';
 if(healthy&&(h.camera_fallback||h.audio_fallback))$('recordHealth').textContent+=' · Cảnh báo: '+[h.camera_fallback?'thiếu camera':'',h.audio_fallback?'thiếu nguồn âm thanh':''].filter(Boolean).join(', ');
 $('recordHealth').className=recovering||scheduled&&d.config.DVR_PREVENT_SLEEP&&!h.inhibit||healthy&&(d.config.DVR_PREVENT_SLEEP&&!h.inhibit||h.camera_fallback||h.audio_fallback)?'danger':healthy&&h.inhibit?'good':'muted';$('machine').textContent=d.hostname+' · '+d.username;$('service').textContent=text;$('topStatus').textContent=(healthy?'● ':'○ ')+text;$('topStatus').className='status '+(healthy?'good':recovering||a==='failed'?'danger':'');$('auto').checked=d.service.UnitFileState==='enabled';$('enabled').textContent=$('auto').checked?'Tự khởi động: Bật':'Tự khởi động: Tắt';$('start').disabled=running||on;$('stop').disabled=running||!on;$('restart').disabled=running;$('auto').disabled=running;$('formFields').disabled=running;$('quota').textContent=gib(d.used)+' / '+d.config.DVR_MAX_GIB+' GiB';$('bar').style.width=Math.min(100,d.used/(d.config.DVR_MAX_GIB*1073741824)*100)+'%';$('free').textContent='Ổ trống: '+gib(d.free)+' GiB';$('count').textContent=d.files.length+' bản ghi';if(!dirty)fill(d.config);if(talking&&(!d.config.DVR_TALK_ENABLED||!d.active))stopTalk();if(listenCtx&&!d.audio.mode)toggleListen();audioButtons();renderTunnelGuide(d.username);renderCamera(d.camera);draw()}
async function update(){if(!DvrRemote.connected())return;try{let r=await DvrRemote.fetch('/api',{cache:'no-store'});if(r.status===401){DvrRemote.returnToDevices();return}if(!r.ok)throw Error('HTTP '+r.status);let d=await r.json();if(!running)render(d)}catch(e){$('topStatus').textContent='Không kết nối được';$('topStatus').className='status danger';$('recordHealth').textContent='Chưa xác nhận máy đang ghi hình.'}}
async function post(path,body){if(running||!last)return;running=true;render(last);try{let r=await DvrRemote.fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-DVR-CSRF':token},body:JSON.stringify(body)});if(r.status===401){DvrRemote.returnToDevices();return}let d=await r.json();if(!r.ok)throw Error(d.error||'Không thể thực hiện');notice(d.message);if(path==='/api/config')dirty=false;}catch(e){notice(e.message,true)}finally{running=false;await update()}}
$('logout').onclick=async()=>{try{await DvrRemote.fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json','X-DVR-CSRF':token},body:'{}'});}finally{DvrRemote.returnToDevices()}};
$('jumpSettings').onclick=()=>$('configuration').scrollIntoView({behavior:'smooth',block:'start'});
$('start').onclick=()=>post('/api/action',{action:'start'});
$('stop').onclick=()=>{if(confirm('Dừng ghi hình trên máy này?'))post('/api/action',{action:'stop'})};
$('restart').onclick=()=>{if(confirm('Khởi động lại dịch vụ? Ghi hình sẽ gián đoạn trong giây lát.'))post('/api/action',{action:'restart'})};
$('auto').onchange=e=>post('/api/action',{action:e.target.checked?'enable':'disable'});
$('settings').oninput=()=>{dirty=true;scheduleFields();estimate()};
$('settings').onsubmit=e=>{e.preventDefault();let cfg=settings();if(cfg.DVR_SCHEDULE_ENABLED&&cfg.DVR_SCHEDULE_START===cfg.DVR_SCHEDULE_END){notice('Giờ bắt đầu và giờ kết thúc phải khác nhau.',true);return}if(last&&cfg.DVR_SCHEDULE_ENABLED&&(!last.config.DVR_SCHEDULE_ENABLED||cfg.DVR_SCHEDULE_START!==last.config.DVR_SCHEDULE_START||cfg.DVR_SCHEDULE_END!==last.config.DVR_SCHEDULE_END)&&!confirm('Chỉ ghi hình từ '+minuteTime(cfg.DVR_SCHEDULE_START)+' đến '+minuteTime(cfg.DVR_SCHEDULE_END)+' mỗi ngày? Ngoài lịch, hệ thống sẽ không ghi hình.'))return;if(last&&(cfg.DVR_AUDIO_MODE!==0&&last.config.DVR_AUDIO_MODE===0||cfg.DVR_TALK_ENABLED&&!last.config.DVR_TALK_ENABLED)&&!confirm('Chỉ bật khi nhân viên đã được thông báo và đồng ý với việc ghi âm/đàm thoại. Tiếp tục?'))return;if(last&&(cfg.DVR_MAX_GIB<last.config.DVR_MAX_GIB||cfg.DVR_RESERVE_GIB>last.config.DVR_RESERVE_GIB)&&!confirm('Thay đổi này có thể xóa video cũ để đáp ứng giới hạn mới. Tiếp tục?'))return;post('/api/config',{config:cfg,apply:$('apply').checked})};
const TUNNEL_PORT=18766;
function tunnelCommandFor(host,user){
 const parts=host.split('.');
 if(parts.length!==4||parts.some(p=>!/^[0-9]{1,3}$/.test(p)||Number(p)>255)||Number(parts[0])===127||!/^([a-zA-Z_][a-zA-Z0-9_.-]*)$/.test(user||''))return '';
 return 'ssh -fNT -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -L 127.0.0.1:'+TUNNEL_PORT+':127.0.0.1:8765 '+user+'@'+host;
}
function renderTunnelGuide(user){
 const command='';
 $('tunnelGuide').hidden=!command;
 if(command&&$('tunnelCommand').value!==command)$('tunnelCommand').value=command;
}
async function copyTunnelCommand(){
 const field=$('tunnelCommand'),result=$('tunnelCopyStatus');
 if(!field.value)return;
 try{
  if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');
  await navigator.clipboard.writeText(field.value);
  result.textContent='Đã sao chép. Dán vào Terminal rồi chạy.';
 }catch(e){
  field.focus();field.select();
  let copied=false;try{copied=document.execCommand('copy')}catch(_){}
  result.textContent=copied?'Đã sao chép. Dán vào Terminal rồi chạy.':'Lệnh đã được chọn. Nhấn Ctrl+C (Windows/Linux) hoặc Cmd+C (Mac) để sao chép.';
 }
}
$('copyTunnel').onclick=copyTunnelCommand;
let cameraDirty=false,cameraBusy=false;
function renderCamera(c){
 if(!c)return;
 if(!cameraDirty&&!cameraBusy){$('cameraEnabled').checked=c.enabled;$('cameraURL').value=c.url;$('cameraUsername').value=c.username;$('cameraPassword').placeholder=c.password_set?'Để trống để giữ mật khẩu đã lưu':'Mật khẩu camera'}
 let status=c.status?.state;
 $('cameraStatus').textContent=!c.enabled?'Camera RTSP: tắt':last?.health?.state==='scheduled_wait'?'Camera RTSP: chờ lịch ghi hình':status==='online'?'● Camera RTSP: đã kết nối'+(c.status.audio_requested?(c.status.audio_online?' · Có âm thanh':' · Chưa có âm thanh'):''):status==='offline'?'Camera RTSP: mất kết nối, đang thử lại':status==='fallback'?'Camera RTSP: lỗi ghép hình; vẫn đang ghi màn hình POS':'Camera RTSP: đang kết nối…';
 $('cameraStatus').className=status==='online'?'good':'muted';
}
function cameraSettings(){
 return {enabled:$('cameraEnabled').checked,url:$('cameraURL').value.trim(),username:$('cameraUsername').value.trim(),password:$('cameraPassword').value};
}
async function cameraAction(test){
 if(cameraBusy||running||!last)return;
 if(!test&&!confirm('Lưu camera và khởi động lại ghi hình nếu cấu hình thay đổi?'))return;
 cameraBusy=true;$('cameraFields').disabled=true;
 const note=$('cameraNotice');note.className='muted';note.textContent=test?'Đang kiểm tra RTSP…':'Đang áp dụng cấu hình…';
 try{
  let r=await DvrRemote.fetch(test?'/api/camera/test':'/api/camera/config',{method:'POST',headers:{'Content-Type':'application/json','X-DVR-CSRF':token},body:JSON.stringify({camera:cameraSettings()})});
  if(r.status===401){DvrRemote.returnToDevices();return}
  let d=await r.json();if(!r.ok)throw Error(d.error||'Không thể kết nối camera');
  note.className='good';note.textContent=d.message;
  if(!test){cameraDirty=false;$('cameraPassword').value=''}
 }catch(e){note.className='danger';note.textContent=e.message}
 finally{cameraBusy=false;$('cameraFields').disabled=false;await update()}
}
$('cameraSettings').oninput=()=>{cameraDirty=true;estimate()};
$('cameraSettings').onsubmit=e=>{e.preventDefault();cameraAction(false)};
$('cameraTest').onclick=()=>cameraAction(true);
let playbackAudioChannels=1,replayAudioContext=null,replayMatrix=null;
function selectedAudioChannel(){return $('listenChannel').value}
function audioMatrix(channels,choice){
 // Channel 1 = PC, channel 2 = camera. Solo is duplicated to both speakers.
 if(channels<2)return choice==='camera'?[0,0,0,0]:[1,1,0,0];
 return choice==='pc'?[1,1,0,0]:choice==='camera'?[0,0,1,1]:[1,0,0,1];
}
function applyReplayChannel(){
 if(!replayMatrix)return;
 audioMatrix(playbackAudioChannels,selectedAudioChannel()).forEach((value,i)=>replayMatrix[i].gain.value=replayRate.silent?0:value);
}
async function ensureReplayChannel(){
 if(!replayAudioContext){
  const C=window.AudioContext||window.webkitAudioContext;if(!C)return;
  replayAudioContext=new C();
  const src=replayAudioContext.createMediaElementSource(player),split=replayAudioContext.createChannelSplitter(2),merge=replayAudioContext.createChannelMerger(2);
  replayMatrix=[];
  src.connect(split);
  for(let i=0;i<2;i++)for(let j=0;j<2;j++){const g=replayAudioContext.createGain();split.connect(g,i);g.connect(merge,0,j);replayMatrix.push(g)}
  merge.connect(replayAudioContext.destination);
 }
 applyReplayChannel();
 await replayAudioContext.resume();
}
$('listenChannel').onchange=()=>{if(!liveMode)ensureReplayChannel().catch(()=>{$('timelineMessage').textContent='Không thể chọn kênh âm thanh trên trình duyệt này.'});else applyReplayChannel()};
let listenCtx=null,listenGain=null,listenBusy=false,listenGen=0,listenAfter=0,listenNext=0,talking=false,talkStarting=false,talkId='',talkCtx=null,talkStream=null,talkNode=null,talkPending=false,talkError='';
function talkProblem(){
 if(!last)return 'Đang kiểm tra đàm thoại…';
 if(!last.active)return 'Máy POS chưa ghi hình.';
 if(!last.config.DVR_TALK_ENABLED)return 'Đàm thoại đang tắt. Bật trong Cấu hình → Âm thanh và đàm thoại.';
 if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia)return 'Trình duyệt chưa cho phép microphone. Dùng HTTPS có chứng chỉ tin cậy hoặc localhost qua SSH.';
 return '';
}
function audioButtons(){
 const eligible=!!(last&&last.active&&last.audio.mode);
 $('listenBtn').disabled=!listenCtx&&!eligible;
 $('listenBtn').textContent=listenCtx?'Tắt nghe':'Bật nghe';
 const problem=talkProblem();
 $('talkBtn').disabled=!talking&&(talkStarting||!last?.active||!last?.config?.DVR_TALK_ENABLED);
 $('talkBtn').title=problem||'Nói tới loa máy POS';
 $('talkHint').textContent=talking?'':talkError||problem;
 $('talkHint').className=talkError?'danger':'muted';
 $('talkBtn').textContent=talking?'Dừng nói':talkStarting?'Đang kết nối…':'Bắt đầu nói';
 $('talkBtn').className=talking?'stop':'primary';
 $('audioHint').textContent=talking?'● Đang nói tới loa máy POS (tạm ngắt nghe)':listenCtx?'● Đang nghe trực tiếp':eligible?'Âm thanh trực tiếp sẵn sàng':last?.audio?.fallback?'Thu âm lỗi; đang ghi hình không âm thanh. Khởi động lại để thử lại.':last?.config?.DVR_AUDIO_MODE?'Chờ áp dụng cấu hình ghi âm':'Chưa bật ghi âm trong cấu hình';
}
async function toggleListen(){
 if(listenCtx){let c=listenCtx;listenCtx=null;listenGen=listenAfter=listenNext=0;await c.close().catch(()=>{});audioButtons();return}
 try{
  const C=window.AudioContext||window.webkitAudioContext;if(!C)throw Error('Trình duyệt không hỗ trợ Web Audio.');
  listenCtx=new C();listenGain=listenCtx.createGain();listenGain.gain.value=talking?0:1;listenGain.connect(listenCtx.destination);await listenCtx.resume();listenGen=listenAfter=listenNext=0;audioButtons();listenPoll();
 }catch(e){listenCtx=null;notice(e.message,true);audioButtons()}
}
async function listenPoll(){
 if(!listenCtx||!liveMode||talking||listenBusy||document.hidden)return;
 listenBusy=true;let c=listenCtx;
 try{
  let r=await DvrRemote.fetch('/live/audio?gen='+listenGen+'&after='+listenAfter,{cache:'no-store'});
  if(r.status===401){DvrRemote.returnToDevices();return}
  if(!r.ok)return;
  let gen=Number(r.headers.get('X-DVR-Audio-Generation')),next=Number(r.headers.get('X-DVR-Audio-Next')),reset=r.headers.get('X-DVR-Audio-Reset')==='1';
  let bytes=await r.arrayBuffer();if(c!==listenCtx||talking)return;
  listenGen=gen;listenAfter=next;
  if(bytes.byteLength<2)return;
  let channels=Number(r.headers.get('X-DVR-Audio-Channels'))===2?2:1;
  if(bytes.byteLength%(channels*2))return;
  let view=new DataView(bytes),n=bytes.byteLength/(channels*2),b=c.createBuffer(2,n,16000),l=b.getChannelData(0),rr=b.getChannelData(1),m=audioMatrix(channels,selectedAudioChannel());
  for(let i=0;i<n;i++){let a=view.getInt16(i*channels*2,true)/32768,z=channels===2?view.getInt16(i*channels*2+2,true)/32768:0;l[i]=a*m[0]+z*m[2];rr[i]=a*m[1]+z*m[3]}
  let src=c.createBufferSource();src.buffer=b;src.connect(listenGain);
  let now=c.currentTime;if(reset||listenNext<now||listenNext-now>.9)listenNext=now+.12;
  src.start(listenNext);listenNext+=b.duration;
 }catch(e){}finally{listenBusy=false}
}
async function talkFetch(path,body={},extra={}){
 let r=await DvrRemote.fetch(path,{method:'POST',headers:{'X-DVR-CSRF':token,'Content-Type':'application/json',...extra},body:JSON.stringify(body)});
 if(r.status===401){DvrRemote.returnToDevices();throw Error('Phiên đăng nhập đã hết hạn.')}
 let d=await r.json();if(!r.ok)throw Error(d.error||'Không thể thực hiện đàm thoại.');return d;
}
async function stopTalk(){
 let id=talkId;talkId='';talking=false;
 if(talkStream){talkStream.getTracks().forEach(t=>t.stop());talkStream=null}
 if(talkNode){try{talkNode.disconnect()}catch(e){}talkNode=null}
 if(talkCtx){let c=talkCtx;talkCtx=null;await c.close().catch(()=>{})}
 if(listenGain){listenGain.gain.value=1;listenGen=listenAfter=listenNext=0}
 audioButtons();if(id){try{await talkFetch('/api/talk/stop',{id})}catch(e){}}
}
async function toggleTalk(){
 if(talking){await stopTalk();return}
 if(talkStarting)return;
 talkError='';talkStarting=true;audioButtons();
 try{
  const problem=talkProblem();if(problem)throw Error(problem);
  talkStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1},video:false});
  if(!liveMode||document.hidden)throw Error('Đã rời chế độ xem trực tiếp.');
  const C=window.AudioContext||window.webkitAudioContext;talkCtx=new C({sampleRate:16000});await talkCtx.resume();
  await talkCtx.audioWorklet.addModule('./talk-worklet.js');
  let mic=talkCtx.createMediaStreamSource(talkStream);talkNode=new AudioWorkletNode(talkCtx,'dvr-pcm');let silence=talkCtx.createGain();silence.gain.value=0;
  let d=await talkFetch('/api/talk/start');talkId=d.id;talking=true;talkPending=false;
  if(listenGain)listenGain.gain.value=0;
  talkNode.port.onmessage=async e=>{
   if(!talking||talkPending||!talkId)return;
   let id=talkId;talkPending=true;
   try{let r=await DvrRemote.fetch('/api/talk/audio',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-DVR-CSRF':token,'X-DVR-Talk':id},body:e.data});if(!r.ok&&id===talkId){await stopTalk();talkError='Phiên đàm thoại đã kết thúc.';audioButtons()}}
   catch(err){if(id===talkId){await stopTalk();talkError='Mất kết nối đàm thoại.';audioButtons()}}finally{talkPending=false}
  };
  mic.connect(talkNode).connect(silence).connect(talkCtx.destination);
 }catch(e){await stopTalk();talkError=e.name==='NotAllowedError'?'Microphone bị từ chối. Kiểm tra quyền micro của trang và chứng chỉ HTTPS.':e.name==='NotFoundError'?'Không tìm thấy microphone trên máy đang xem.':e.name==='NotReadableError'?'Không đọc được microphone. Kiểm tra thiết bị hoặc quyền hệ điều hành.':e.message; }finally{talkStarting=false;audioButtons()}
}
$('listenBtn').onclick=toggleListen;$('talkBtn').onclick=toggleTalk;
setInterval(listenPoll,180);
document.addEventListener('visibilitychange',()=>{if(document.hidden&&talking)stopTalk()});
window.addEventListener('pagehide',()=>{if(talkStream)talkStream.getTracks().forEach(t=>t.stop())});


async function logs(){if(!DvrRemote.connected())return;try{let r=await DvrRemote.fetch('/api/logs',{cache:'no-store'});if(r.ok)$('logs').textContent=(await r.json()).log}catch(e){}}
document.querySelector('details').ontoggle=e=>{if(e.target.open)logs()};
DvrRemote.onConnected(update);setInterval(update,5000);setInterval(()=>{if(document.querySelector('details').open)logs()},10000);

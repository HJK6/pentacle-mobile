// The one page the film player shows: a single <video> at the film's address on
// the Web host and its bar (pause, time, seek, length, sound, rotate, close). It
// loads nothing else and tells the app only its state and position.

import { VideoColors } from '../../constants/themes/shared';

export type FilmPageState = 'loading' | 'playing' | 'paused' | 'ended' | 'closed' | 'away' | 'gone' | 'unplayable';
export type FilmPageMessage = { state: FilmPageState; t: number };

const STATES: readonly string[] = ['loading', 'playing', 'paused', 'ended', 'closed', 'away', 'gone', 'unplayable'];

/** Only a message of the exact shape this page sends; anything else is ignored. */
export function readFilmPageMessage(data: unknown): FilmPageMessage | null {
  if (typeof data !== 'string' || data.length > 200) return null;
  try {
    const value = JSON.parse(data) as Partial<FilmPageMessage>;
    if (!value || typeof value !== 'object' || !STATES.includes(value.state as string)
      || typeof value.t !== 'number' || !Number.isFinite(value.t) || value.t < 0) return null;
    return { state: value.state as FilmPageState, t: value.t };
  } catch { return null; }
}

export const FILM_PAGE_PAUSE = 'window.filmPause && window.filmPause(); true;';

const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

export function filmPage({ origin, src, start, length }: { origin: string; src: string; start: number; length: string }): string {
  const allowed = origin.replace(/[^A-Za-z0-9:./-]/g, '');
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; media-src ${allowed}; connect-src ${allowed}; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<style>
html,body{margin:0;height:100%;background:${VideoColors.backdrop};overflow:hidden;-webkit-user-select:none;-webkit-touch-callout:none}
body{display:flex;flex-direction:column;color:${VideoColors.foreground};font:600 12px ui-monospace,Menlo,monospace}
body.rotated{width:100vh;height:100vw;transform-origin:top left;transform:translateX(100vw) rotate(90deg)}
video{flex:1;min-height:0;width:100%;object-fit:contain}
header,#bar{display:flex;align-items:center;justify-content:space-between;padding:0 6px;gap:4px;background:${VideoColors.controlBar}}
button{all:unset;display:flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;font:600 16px system-ui}
header button{padding:0 8px}
svg{width:20px;height:20px;fill:currentColor}
input{flex:1;min-width:0;width:0;margin:0;height:44px;accent-color:${VideoColors.foreground}}
</style></head><body>
<header><button id="c">Close</button><button id="r" aria-pressed="false">Rotate</button></header>
<video id="v" playsinline webkit-playsinline preload="none"></video>
<div id="bar">
<button id="p" aria-label="Pause"></button><span id="t">0:00</span>
<input id="s" type="range" min="0" max="1000" value="0" aria-label="Position">
<span>${length.replace(/[^0-9:]/g, '')}</span>
<button id="m" aria-label="Sound"></button>
</div>
<script>
(function(){
var src=${json(src)},start=${json(start)};
var v=document.getElementById('v'),p=document.getElementById('p'),t=document.getElementById('t'),s=document.getElementById('s'),m=document.getElementById('m');
var PLAY='<svg viewBox="0 0 16 16"><path d="M4 2l10 6-10 6z"/></svg>',PAUSE='<svg viewBox="0 0 16 16"><path d="M3 2h4v12H3zM9 2h4v12H9z"/></svg>';
var ON='<svg viewBox="0 0 16 16"><path d="M2 6h3l4-3v10l-4-3H2zM11 5a4 4 0 010 6l-1-1a2.6 2.6 0 000-4z"/></svg>',OFF='<svg viewBox="0 0 16 16"><path d="M2 6h3l4-3v10l-4-3H2zM11 6l4 4m0-4l-4 4" stroke="${VideoColors.foreground}" stroke-width="1.4"/></svg>';
var sent='',last=0,seeking=false,ok=false,released=false;
function post(state,immediate){if(released)return;var n=JSON.stringify({state:state,t:v.ended?0:start||v.currentTime||0});if(!immediate&&state==='playing'&&sent==='playing'&&Date.now()-last<1000)return;sent=state;last=Date.now();window.ReactNativeWebView.postMessage(n);}
function label(x){x=Math.max(0,Math.round(x||0));var h=Math.floor(x/3600),mm=Math.floor(x%3600/60),ss=('0'+x%60).slice(-2);return h?h+':'+('0'+mm).slice(-2)+':'+ss:mm+':'+ss;}
function draw(){p.innerHTML=v.paused?PLAY:PAUSE;p.setAttribute('aria-label',v.paused?'Play':'Pause');m.innerHTML=v.muted?OFF:ON;m.setAttribute('aria-label',v.muted?'Unmute':'Mute');t.textContent=label(v.currentTime);if(!seeking&&v.duration)s.value=String(Math.round(v.currentTime/v.duration*1000));}
function classify(){if(released)return;fetch(src,{method:'HEAD',cache:'no-store'}).then(function(r){post(r.status===410?'gone':(r.status===200||r.status===206)&&!ok?'unplayable':'away');},function(){post('away');});}
window.filmPause=function(){released=true;v.pause();v.removeAttribute('src');v.load();};
p.onclick=function(){if(released)return;if(v.paused)v.play().catch(function(){});else v.pause();};
m.onclick=function(){v.muted=!v.muted;draw();};
document.getElementById('r').onclick=function(){this.setAttribute('aria-pressed',String(document.body.classList.toggle('rotated')));};
document.getElementById('c').onclick=function(){post('closed');};
s.oninput=function(){seeking=true;if(v.duration)t.textContent=label(s.value/1000*v.duration);};
s.onchange=function(){
  seeking=false;
  if(!v.duration||released)return;
  v.currentTime=s.value/1000*v.duration;
  // System Back can dismiss the page before the next timeupdate or seeked event.
  post(v.paused?'paused':'playing',true);
};
v.addEventListener('playing',function(){ok=true;draw();post('playing');});
v.addEventListener('timeupdate',function(){draw();if(!v.paused)post('playing');});
v.addEventListener('pause',function(){draw();if(!v.ended)post('paused');});
v.addEventListener('ended',function(){draw();post('ended');});
v.addEventListener('volumechange',draw);
v.addEventListener('seeked',function(){draw();if(v.paused&&!v.ended)post('paused');});
v.addEventListener('error',classify);
draw();post('loading');
fetch(src,{method:'HEAD',cache:'no-store'}).then(function(r){
if(released)return;
if(r.status===410){post('gone');return;}
if(r.status!==200&&r.status!==206){post('away');return;}
// A refused play or an early Close can arrive before the saved time can be applied.
if(start>0)v.addEventListener('loadedmetadata',function(){
  v.currentTime=start;
  start=0;
},{once:true});
v.src=src;
v.play().catch(function(){draw();post('paused');});
},function(){post('away');});
})();
</script></body></html>`;
}

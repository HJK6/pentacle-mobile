// The one page the film player shows: a single <video> at the film's address on
// the Web host and its bar (pause, time, seek, length, sound, full screen). It
// loads nothing else and tells the app only its state and position.

import { VideoColors } from '../../constants/themes/shared';

export type FilmPageState = 'loading' | 'playing' | 'paused' | 'ended' | 'away' | 'gone' | 'unplayable';
export type FilmPageMessage = { state: FilmPageState; t: number };

const STATES: readonly string[] = ['loading', 'playing', 'paused', 'ended', 'away', 'gone', 'unplayable'];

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
video{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:${VideoColors.backdrop}}
#bar{position:absolute;left:8px;right:8px;bottom:8px;height:36px;display:flex;align-items:center;gap:8px;padding:0 10px;
border-radius:18px;background:${VideoColors.controlBar};color:${VideoColors.foreground};font:600 12px ui-monospace,Menlo,monospace}
button{all:unset;width:24px;height:24px;display:flex;align-items:center;justify-content:center}
svg{width:16px;height:16px;fill:${VideoColors.foreground}}
input{flex:1;min-width:40px;height:24px;accent-color:${VideoColors.foreground};background:transparent}
</style></head><body>
<video id="v" playsinline webkit-playsinline preload="none"></video>
<div id="bar">
<button id="p" aria-label="Pause"></button><span id="t">0:00</span>
<input id="s" type="range" min="0" max="1000" value="0" aria-label="Position">
<span>${length.replace(/[^0-9:]/g, '')}</span>
<button id="m" aria-label="Sound"></button><button id="f" aria-label="Full screen"></button>
</div>
<script>
(function(){
var src=${json(src)},start=${json(start)};
var v=document.getElementById('v'),p=document.getElementById('p'),t=document.getElementById('t'),s=document.getElementById('s'),m=document.getElementById('m');
var PLAY='<svg viewBox="0 0 16 16"><path d="M4 2l10 6-10 6z"/></svg>',PAUSE='<svg viewBox="0 0 16 16"><path d="M3 2h4v12H3zM9 2h4v12H9z"/></svg>';
var ON='<svg viewBox="0 0 16 16"><path d="M2 6h3l4-3v10l-4-3H2zM11 5a4 4 0 010 6l-1-1a2.6 2.6 0 000-4z"/></svg>',OFF='<svg viewBox="0 0 16 16"><path d="M2 6h3l4-3v10l-4-3H2zM11 6l4 4m0-4l-4 4" stroke="${VideoColors.foreground}" stroke-width="1.4"/></svg>';
document.getElementById('f').innerHTML='<svg viewBox="0 0 16 16"><path d="M2 2h5v2H4v3H2zM9 2h5v5h-2V4H9zM2 9h2v3h3v2H2zM12 9h2v5H9v-2h3z"/></svg>';
var sent='',last=0,seeking=false,ok=false,released=false;
function post(state){if(released)return;var n=JSON.stringify({state:state,t:v.currentTime||0});if(state==='playing'&&sent==='playing'&&Date.now()-last<1000)return;sent=state;last=Date.now();window.ReactNativeWebView.postMessage(n);}
function label(x){x=Math.max(0,Math.round(x||0));var h=Math.floor(x/3600),mm=Math.floor(x%3600/60),ss=('0'+x%60).slice(-2);return h?h+':'+('0'+mm).slice(-2)+':'+ss:mm+':'+ss;}
function draw(){p.innerHTML=v.paused?PLAY:PAUSE;p.setAttribute('aria-label',v.paused?'Play':'Pause');m.innerHTML=v.muted?OFF:ON;t.textContent=label(v.currentTime);if(!seeking&&v.duration)s.value=String(Math.round(v.currentTime/v.duration*1000));}
function classify(){if(released)return;fetch(src,{method:'HEAD',cache:'no-store'}).then(function(r){post(r.status===410?'gone':(r.status===200||r.status===206)&&!ok?'unplayable':'away');},function(){post('away');});}
window.filmPause=function(){released=true;v.pause();v.removeAttribute('src');v.load();};
p.onclick=function(){if(released)return;if(v.paused)v.play().catch(function(){});else v.pause();};
m.onclick=function(){v.muted=!v.muted;draw();};
document.getElementById('f').onclick=function(){if(v.webkitEnterFullscreen)v.webkitEnterFullscreen();else if(v.requestFullscreen)v.requestFullscreen();};
s.oninput=function(){seeking=true;if(v.duration)t.textContent=label(s.value/1000*v.duration);};
s.onchange=function(){seeking=false;if(v.duration)v.currentTime=s.value/1000*v.duration;};
v.addEventListener('playing',function(){ok=true;draw();post('playing');});
v.addEventListener('timeupdate',function(){draw();if(!v.paused)post('playing');});
v.addEventListener('pause',function(){draw();if(!v.ended)post('paused');});
v.addEventListener('ended',function(){draw();post('ended');});
v.addEventListener('volumechange',draw);
v.addEventListener('error',classify);
draw();post('loading');
fetch(src,{method:'HEAD',cache:'no-store'}).then(function(r){
if(released)return;
if(r.status===410){post('gone');return;}
if(r.status!==200&&r.status!==206){post('away');return;}
v.src=src;if(start>0)v.addEventListener('loadedmetadata',function(){v.currentTime=start;},{once:true});
v.play().catch(function(){draw();post('paused');});
},function(){post('away');});
})();
</script></body></html>`;
}

import type { Experiment } from './types';

// Builds the per-client JavaScript that runs on the client's website.
// Install synchronously in <head>, as high as possible:
//   <script src="https://YOUR-APP/api/snippet/<key>.js"></script>
//
// Runtime behaviour:
//  - stable visitor id + variation assignments in first-party cookies (1 year)
//  - deterministic bucketing (hash of visitor id + experiment id) respecting traffic % and weights
//  - anti-flicker: hides the page only while a matching experiment is applied (max 2s)
//  - A/B: injects variation CSS before paint and runs variation JS on DOM ready
//  - split URL: redirects to the variation URL, keeping query string and hash
//  - goals: pageview (URL match), click (CSS selector), custom (window.theInitial.track('name', revenue))
//  - QA: ?ti_preview=<experimentId>:<variationId> forces a variation (drafts too) and sends no data
//  - opt-out: ?ti_disable=1 for the session
export function buildSnippet(experiments: Experiment[], endpoint: string, key: string): string {
  const config = {
    endpoint,
    key,
    experiments: experiments.map((e) => ({
      id: e.id,
      status: e.status,
      type: e.type,
      url: e.url_pattern,
      match: e.url_match,
      device: e.device,
      traffic: e.traffic,
      variations: e.variations.map((v) => ({ id: v.id, w: v.weight, css: v.css, js: v.js, redirect: v.redirect })),
      goals: e.goals.map((g) => ({ id: g.id, type: g.type, value: g.value, match: g.match })),
    })),
  };
  // JSON.stringify can't break out of a JS context except via U+2028/2029 and "</script"; escape them.
  const json = JSON.stringify(config).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029').replace(/<\//g, '<\\/');
  return `/* The Initial testing snippet */\n(function(){\n"use strict";\nvar C=${json};\n${RUNTIME}\n})();\n`;
}

const RUNTIME = String.raw`
var w=window,d=document,loc=w.location;
if(w.__theInitial)return;
var api=w.theInitial=w.__theInitial={queue:[],track:function(n,r){api.queue.push([n,r]);}};
function getCookie(n){var m=d.cookie.match(new RegExp('(?:^|; )'+n+'=([^;]*)'));return m?decodeURIComponent(m[1]):null;}
function setCookie(n,v){d.cookie=n+'='+encodeURIComponent(v)+';path=/;max-age=31536000;SameSite=Lax'+(loc.protocol==='https:'?';Secure':'');}
var params;try{params=new URLSearchParams(loc.search);}catch(e){params={get:function(){return null;}};}
try{if(params.get('ti_disable')==='1')sessionStorage.setItem('ti_disable','1');if(sessionStorage.getItem('ti_disable')==='1')return;}catch(e){}
var preview=params.get('ti_preview');
var forced=null;if(preview&&preview.indexOf(':')>0){forced={e:preview.split(':')[0],v:preview.split(':')[1]};}
function rnd(){var s='',a='abcdefghijklmnopqrstuvwxyz0123456789';for(var i=0;i<20;i++)s+=a[Math.floor(Math.random()*36)];return s;}
var vid=getCookie('ti_vid');if(!vid){vid=rnd();setCookie('ti_vid',vid);}
function readMap(n){var m={},raw=getCookie(n);if(raw)raw.split('|').forEach(function(p){var kv=p.split(':');if(kv.length===2)m[kv[0]]=kv[1];});return m;}
function writeMap(n,m){var parts=[];for(var k in m)parts.push(k+':'+m[k]);setCookie(n,parts.join('|'));}
var assigned=readMap('ti_ab'),converted=readMap('ti_cv');
function hash(str){var h=2166136261;for(var i=0;i<str.length;i++){h^=str.charCodeAt(i);h=Math.imul(h,16777619);}return (h>>>0)/4294967296;}
function href(){return loc.href.split('#')[0];}
function matches(url,pattern,type){if(!pattern)return true;try{
 if(type==='exact')return url.replace(/\/$/,'')===pattern.replace(/\/$/,'');
 if(type==='starts_with')return url.indexOf(pattern)===0;
 if(type==='regex')return new RegExp(pattern).test(url);
 return url.indexOf(pattern)!==-1;}catch(e){return false;}}
var mobile=/Mobi|Android|iPhone|iPod/i.test(navigator.userAgent)||(w.matchMedia&&w.matchMedia('(max-width: 767px)').matches);
var device=mobile?'mobile':'desktop';
var outbox=[],flushTimer=null;
function send(ev){if(forced)return;outbox.push(ev);if(!flushTimer)flushTimer=setTimeout(flush,50);}
function flush(){flushTimer=null;if(!outbox.length)return;var body=JSON.stringify({k:C.key,vid:vid,d:device,e:outbox});outbox=[];
 try{if(navigator.sendBeacon&&navigator.sendBeacon(C.endpoint,body))return;}catch(e){}
 try{fetch(C.endpoint,{method:'POST',body:body,keepalive:true,mode:'no-cors',headers:{'Content-Type':'text/plain'}});}catch(e){}}
w.addEventListener('pagehide',flush);
function choose(exp){var r=hash(vid+':'+exp.id+':v'),total=0,acc=0,i;for(i=0;i<exp.variations.length;i++)total+=exp.variations[i].w;
 for(i=0;i<exp.variations.length;i++){acc+=exp.variations[i].w/total;if(r<acc)return exp.variations[i].id;}return exp.variations[exp.variations.length-1].id;}
function byId(exp,id){for(var i=0;i<exp.variations.length;i++)if(exp.variations[i].id===id)return exp.variations[i];return null;}
var hide=null;function hidePage(){if(hide)return;hide=d.createElement('style');hide.textContent='html{opacity:0!important}';(d.head||d.documentElement).appendChild(hide);setTimeout(showPage,2000);}
function showPage(){if(hide&&hide.parentNode)hide.parentNode.removeChild(hide);hide=null;}
var pendingJs=[],redirecting=false;
function addCss(css){if(!css)return;var s=d.createElement('style');s.setAttribute('data-ti','');s.textContent=css;(d.head||d.documentElement).appendChild(s);}
function redirectTo(target){try{var u=new URL(target,loc.href),cur=new URL(loc.href);cur.searchParams.forEach(function(v,k){if(!u.searchParams.has(k))u.searchParams.set(k,v);});if(!u.hash&&cur.hash)u.hash=cur.hash;
 if(u.href.split('#')[0]===href())return false;redirecting=true;flush();loc.replace(u.href);return true;}catch(e){return false;}}
var url=href(),dirty=false;
C.experiments.forEach(function(exp){
 var isForced=forced&&forced.e===exp.id;
 if(forced&&!isForced)return;
 if(!isForced&&exp.status!=='running')return;
 if(!matches(url,exp.url,exp.match))return;
 if(!isForced&&exp.device!=='all'&&exp.device!==device)return;
 var vId;
 if(isForced){vId=forced.v;}
 else{vId=assigned[exp.id];
  if(!vId){if(hash(vid+':'+exp.id+':t')*100>=exp.traffic){assigned[exp.id]='x';dirty=true;return;}vId=choose(exp);assigned[exp.id]=vId;dirty=true;}
  if(vId==='x')return;}
 var v=byId(exp,vId);if(!v)return;
 send({t:'visit',x:exp.id,v:v.id});
 if(exp.type==='split_url'&&v.redirect){hidePage();redirectTo(v.redirect);return;}
 if(v.css||v.js)hidePage();
 addCss(v.css);
 if(v.js)pendingJs.push(v.js);
});
if(dirty)writeMap('ti_ab',assigned);
api.waitFor=function(sel,cb,timeout){var t0=Date.now();(function poll(){var el=d.querySelector(sel);if(el)return cb(el);if(Date.now()-t0<(timeout||5000))setTimeout(poll,50);})();};
function runJs(){pendingJs.forEach(function(code){try{(new Function(code))();}catch(e){if(w.console)console.error('[The Initial] variation error',e);}});pendingJs=[];if(!redirecting)showPage();}
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',runJs);else runJs();
// ---- goals ----
function active(){var list=[];C.experiments.forEach(function(exp){var v=forced&&forced.e===exp.id?forced.v:assigned[exp.id];if(v&&v!=='x'&&(exp.status==='running'||forced))list.push({exp:exp,v:v});});return list;}
function convert(exp,v,g,revenue){var key=exp.id+'.'+g.id;if(converted[key])return;converted[key]='1';if(!forced)writeMap('ti_cv',converted);send({t:'conversion',x:exp.id,v:v,g:g.id,r:revenue||0});}
active().forEach(function(a){a.exp.goals.forEach(function(g){if(g.type==='pageview'&&matches(url,g.value,g.match))convert(a.exp,a.v,g);});});
d.addEventListener('click',function(ev){var t=ev.target;if(!t||!t.closest)return;active().forEach(function(a){a.exp.goals.forEach(function(g){if(g.type==='click'&&g.value){try{if(t.closest(g.value))convert(a.exp,a.v,g);}catch(e){}}});});
 setTimeout(flush,0);},true);
api.track=function(name,revenue){active().forEach(function(a){a.exp.goals.forEach(function(g){if(g.type==='custom'&&g.value===name)convert(a.exp,a.v,g,revenue);});});};
api.queue.forEach(function(q){api.track(q[0],q[1]);});
api.visitorId=vid;api.assignments=function(){return active().map(function(a){return {experiment:a.exp.id,variation:a.v};});};
`;

import {locations,icon,google} from './data.js';
document.querySelectorAll('[data-icon]').forEach(el=>{el.innerHTML=icon(el.dataset.icon)});
document.querySelectorAll('[data-google]').forEach(el=>{el.innerHTML=google});
document.querySelector('#year').textContent=String(new Date().getFullYear());
const tabs=document.querySelector('.shop-tabs');
const shopButtons=[...document.querySelectorAll('[data-shop]')];
const shopPanels=[...document.querySelectorAll('[data-shop-panel]')];
const setShop=id=>{
 const shop=locations.find(l=>l.id===id);if(!shop)return;
 shopButtons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.shop===id)));
 shopPanels.forEach(panel=>{panel.hidden=panel.dataset.shopPanel!==id;panel.classList.toggle('is-active',!panel.hidden)});
 const call=document.querySelector('.dock-call');call.href=`tel:${shop.tel}`;call.setAttribute('aria-label',`Call Hairflix ${shop.label}`);
 document.querySelector('.dock-book').href='https://getsquire.com/booking/brands/hairflix-barbershop';
};
if(tabs){tabs.hidden=false;setShop('university');shopButtons.forEach(b=>b.addEventListener('click',()=>setShop(b.dataset.shop)))}
const motion=matchMedia('(prefers-reduced-motion: reduce)');
if(!motion.matches&&'IntersectionObserver'in window){const observer=new IntersectionObserver(entries=>{entries.filter(e=>e.isIntersecting).forEach((entry,i)=>{entry.target.animate([{opacity:.8,transform:'translateY(12px)'},{opacity:1,transform:'translateY(0)'}],{duration:550,delay:Math.min(i,3)*65,easing:'cubic-bezier(.16,1,.3,1)'});observer.unobserve(entry.target)})},{threshold:.1});document.querySelectorAll('[data-reveal]').forEach(el=>observer.observe(el))}
// Keep the fixed booking controls clear of existing actions and focused content.
// A phone browser's visible viewport can differ from its fixed-position layout viewport.
function dockViewportInset(layoutHeight,viewport){return viewport?Math.max(0,layoutHeight-viewport.height-viewport.offsetTop):0;}
const dock=document.querySelector('.book-dock');
if(dock){let scheduled=false;const update=()=>{scheduled=false;dock.style.setProperty('--dock-viewport-inset',dockViewportInset(innerHeight,window.visualViewport)+'px');if(dock.contains(document.activeElement))return;dock.hidden=false;const d=dock.getBoundingClientRect();const targets=[...document.querySelectorAll('h1,h2,.button,.shop-tabs button,.shop-call,.shop-proof')].filter(el=>!el.closest('[hidden]'));dock.hidden=targets.some(el=>{const r=el.getBoundingClientRect();return r.width&&r.top<d.bottom+8&&r.bottom>d.top-8&&r.left<d.right&&r.right>d.left})};const queue=()=>{if(!scheduled){scheduled=true;requestAnimationFrame(update)}};addEventListener('scroll',queue,{passive:true});addEventListener('resize',queue);window.visualViewport?.addEventListener('resize',queue);window.visualViewport?.addEventListener('scroll',queue);document.fonts.ready.then(queue);document.addEventListener('click',queue);document.addEventListener('focusin',event=>{if(dock.contains(event.target)||dock.hidden)return;const r=event.target.getBoundingClientRect(),d=dock.getBoundingClientRect();if(r.top<d.bottom&&r.bottom>d.top)event.target.scrollIntoView({block:'center',behavior:'instant'})});queue()}

// A quiet, dismissible app announcement. Booking remains on the live Squire flow.
const appPromo=document.querySelector('#hairflix-app-promo');
if(appPromo&&typeof appPromo.showModal==='function'){
 const seenKey='hairflix.app-promo.seen.v1',dismissKey='hairflix.app-promo.dismissed.v1',week=7*24*60*60*1000;
 let previousFocus=null,previousOverflow='',timer=null,opened=false,ignoreAuto=false;
 const read=(storage,key)=>{try{return storage.getItem(key)}catch{return null}};
 const write=(storage,key,value)=>{try{storage.setItem(key,value)}catch{}};
 // Browsers can deny even access to the storage objects in private contexts.
 const storage=(kind)=>{try{return window[kind]}catch{return null}};
 const open=()=>{if(appPromo.open||document.querySelector('dialog[open]'))return;previousFocus=document.activeElement;previousOverflow=document.documentElement.style.overflow;document.documentElement.style.overflow='hidden';appPromo.showModal();opened=true;write(storage('sessionStorage'),seenKey,'1');};
 const close=()=>{if(appPromo.open)appPromo.close()};
 const dismiss=()=>{clearTimeout(timer);write(storage('localStorage'),dismissKey,String(Date.now()));document.documentElement.style.overflow=previousOverflow;opened=false;if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});};
 appPromo.addEventListener('close',dismiss);
 appPromo.querySelector('.app-promo-close').addEventListener('click',close);
 appPromo.addEventListener('click',event=>{if(event.target!==appPromo)return;const r=appPromo.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)close()});
 document.querySelectorAll('[data-open-app-promo]').forEach(button=>button.addEventListener('click',()=>{clearTimeout(timer);open()}));
 appPromo.querySelectorAll('a').forEach(link=>link.addEventListener('click',()=>{write(storage('localStorage'),dismissKey,String(Date.now()));close()}));
 document.querySelectorAll('a[href*="getsquire.com"],.dock-call').forEach(link=>link.addEventListener('click',()=>{ignoreAuto=true;clearTimeout(timer)}));
 const dismissed=Number(read(storage('localStorage'),dismissKey)||0),recentlyDismissed=dismissed>0&&Date.now()-dismissed<week;
 if(!recentlyDismissed&&!read(storage('sessionStorage'),seenKey)&&!location.hash){timer=setTimeout(()=>{if(!ignoreAuto&&!document.hidden&&!opened&&!document.querySelector('dialog[open]')&&!document.activeElement?.matches('input,textarea,select,[contenteditable="true"]'))open()},6500)}
}

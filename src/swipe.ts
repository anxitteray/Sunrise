import type { Point } from './gestures';

/** A horizontal date gesture must never steal vertical scrolling or a 450ms hold. */
export function swipeDirection(dx:number,dy:number,elapsed:number,width:number):number {
  return elapsed<450&&Math.abs(dx)>=Math.max(40,Math.min(72,width*0.18))&&Math.abs(dx)>Math.abs(dy)*1.6?(dx<0?1:-1):0;
}
export function dateSwipe(element:HTMLElement,options:{allowed:()=>boolean;motion:()=>boolean;navigate:(direction:number)=>void;cancel:(transform:string)=>void}):()=>void {
  let start:Point|undefined,current:Point|undefined,since=0,horizontal=false,abandoned=false;
  const reset=()=>{start=current=undefined;horizontal=false;abandoned=false;element.style.removeProperty('transform');};
  const eligible=(target:EventTarget|null,x:number)=>{
    if(!(target instanceof Element)||target.closest('button,a,input,textarea,select,summary,.rise-event,.rise-overflow-slot,.rise-today-drawer,.rise-motion-layer'))return false;
    const bounds=element.getBoundingClientRect();return x-bounds.left>=24&&bounds.right-x>=24;
  };
  // Obsidian's sidebar recognizer also listens above the plugin. Own a calendar
  // touch from its START (including PointerEvents), not only after horizontal
  // intent, while leaving the native vertical-scroll default entirely intact.
  const pointer=(event:PointerEvent)=>{if(event.pointerType==='touch'&&options.allowed()&&eligible(event.target,event.clientX))event.stopPropagation();};
  const begin=(event:TouchEvent)=>{
    reset();if(event.touches.length!==1||!options.allowed())return;
    const touch=event.touches[0];if(!eligible(event.target,touch.clientX))return;
    event.stopPropagation();
    start=current={x:touch.clientX,y:touch.clientY};since=performance.now();
  };
  const move=(event:TouchEvent)=>{
    if(!start)return;event.stopPropagation();if(abandoned)return;if(event.touches.length!==1){reset();return;}
    const touch=event.touches[0];current={x:touch.clientX,y:touch.clientY};const dx=current.x-start.x,dy=current.y-start.y;
    if(!horizontal){
      if(performance.now()-since>=450||Math.abs(dy)>12&&Math.abs(dy)>=Math.abs(dx)){abandoned=true;return;}
      if(Math.abs(dx)<12||Math.abs(dx)<Math.abs(dy)*1.6)return;horizontal=true;
    }
    event.preventDefault();
    if(options.motion())element.style.transform=`translate3d(${Math.max(-96,Math.min(96,dx*0.45))}px,0,0)`;else element.style.removeProperty('transform');
  };
  const end=(event:TouchEvent)=>{
    if(!start)return;event.stopPropagation();const touch=event.changedTouches[0];if(touch)current={x:touch.clientX,y:touch.clientY};
    // Once horizontal intent cancels the hold, a slower deliberate drag is safe.
    const direction=!abandoned&&current?swipeDirection(current.x-start.x,current.y-start.y,horizontal?Math.min(449,performance.now()-since):performance.now()-since,element.clientWidth):0;
    if(horizontal)event.preventDefault();
    if(direction)options.navigate(direction);
    else if(horizontal&&options.motion()&&typeof element.animate==='function'){
      options.cancel(element.style.transform);
    }
    reset();
  };
  element.addEventListener('pointerdown',pointer);element.addEventListener('touchstart',begin,{passive:true});element.addEventListener('touchmove',move,{passive:false});element.addEventListener('touchend',end,{passive:false});element.addEventListener('touchcancel',reset);
  return ()=>{reset();element.removeEventListener('pointerdown',pointer);element.removeEventListener('touchstart',begin);element.removeEventListener('touchmove',move);element.removeEventListener('touchend',end);element.removeEventListener('touchcancel',reset);};
}

export interface Point {x:number;y:number}
/** A hold alone never scrolls. Intentional edge drags dwell, then scroll in px/sec. */
export class DragAutoScroll {
  private lastTime:number|undefined;
  private edge=0;
  private edgeSince=0;
  private dragged=false;
  private remainder=0;
  constructor(private origin:Point){}
  step(point:Point,top:number,bottom:number,now:number):number {
    const seconds=Math.min(50,Math.max(0,now-(this.lastTime??now)))/1000;
    this.lastTime=now;
    if(!this.dragged&&Math.abs(point.y-this.origin.y)<10)return 0;
    this.dragged=true;
    const band=Math.min(20,Math.max(1,(bottom-top)/5));
    let edge=point.y<top+band?-1:point.y>bottom-band?1:0;
    // Moving away from the starting edge must not scroll in the opposite direction.
    if(edge<0&&point.y>=this.origin.y||edge>0&&point.y<=this.origin.y)edge=0;
    if(edge!==this.edge){this.edge=edge;this.edgeSince=now;this.remainder=0;return 0;}
    if(!edge||now-this.edgeSince<300)return 0;
    const penetration=edge<0?top+band-point.y:point.y-(bottom-band);
    // Webviews may round scrollTop on every assignment. Carry the fraction so
    // high-refresh displays cannot turn 0.67px/frame into 1px/frame.
    this.remainder+=edge*80*Math.min(1,Math.max(0,penetration/band))*seconds;
    const pixels=Math.trunc(this.remainder);this.remainder-=pixels;
    return pixels;
  }
}
export interface HoldGesture {mouse?:boolean;mouseHold?:boolean;holdMs?:number;captureTouch?:boolean;canStart:(target:EventTarget|null)=>boolean;start:(point:Point)=>void;move:(point:Point)=>void;end:(point:Point)=>void;cancel:()=>void}
export const DRAG_GHOST_SELECTOR='.rise-trello-column-ghost,.rise-trello-card-ghost,.rise-calendar-reorder-ghost,.rise-trello-card-placeholder,.rise-touch-ghost';
export function clearDragGhosts(scope?:ParentNode):void {
  const roots:ParentNode[]=scope?[scope]:[];
  if(typeof document!=='undefined'&&!roots.includes(document))roots.push(document);
  for(const root of roots){
    root.querySelectorAll?.(DRAG_GHOST_SELECTOR).forEach(el=>el.remove());
    root.querySelectorAll?.('.is-trello-placeholder,.is-trello-origin,.is-reordering,.rise-is-dragging,.is-drop-target').forEach(el=>{
      el.classList.remove('is-trello-placeholder','is-trello-origin','is-reordering','rise-is-dragging','is-drop-target');
    });
  }
}
let suppressClickUntil=0;
let installed=false;
/** Normal touch keeps scrolling until held; dedicated handles may own touchstart. */
export function holdGesture(el:HTMLElement,options:HoldGesture):()=>void {
  const doc=el.ownerDocument||(typeof document!=='undefined'?document:undefined);
  const win=doc?.defaultView||(typeof window!=='undefined'?window:undefined);
  if(!installed&&doc){doc.addEventListener('click',event=>{if(performance.now()<suppressClickUntil){event.preventDefault();event.stopImmediatePropagation();}},true);installed=true;}
  let origin:Point|null=null,current:Point|null=null,active=false,timer:ReturnType<typeof setTimeout>|undefined,pointer:number|undefined,frame=0,globalBound=false;
  const unbindGlobal=()=>{
    if(!globalBound||!win)return;
    globalBound=false;
    win.removeEventListener('pointermove',pmove,true);
    win.removeEventListener('pointerup',up,true);
    win.removeEventListener('pointercancel',cancel,true);
    win.removeEventListener('blur',cancel);
    win.removeEventListener('keydown',onKey,true);
    win.removeEventListener('touchmove',touchmove,true);
    win.removeEventListener('touchend',touchend,true);
    win.removeEventListener('touchcancel',cancel,true);
    doc?.removeEventListener('visibilitychange',cancel);
  };
  const off=()=>{
    clearTimeout(timer);timer=undefined;
    if(frame&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(frame);
    frame=0;origin=null;current=null;active=false;
    el.classList.remove('rise-gesture-active');
    if(pointer!==undefined&&typeof el.hasPointerCapture==='function'&&el.hasPointerCapture(pointer))try{el.releasePointerCapture(pointer);}catch{}
    pointer=undefined;
    unbindGlobal();
  };
  const cancel=()=>{const wasActive=active;off();if(wasActive)options.cancel();};
  const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape')cancel();};
  const bindGlobal=()=>{
    if(globalBound||!win)return;
    globalBound=true;
    win.addEventListener('pointermove',pmove,true);
    win.addEventListener('pointerup',up,true);
    win.addEventListener('pointercancel',cancel,true);
    win.addEventListener('blur',cancel);
    win.addEventListener('keydown',onKey,true);
    win.addEventListener('touchmove',touchmove,{capture:true,passive:false});
    win.addEventListener('touchend',touchend,{capture:true,passive:false});
    win.addEventListener('touchcancel',cancel,true);
    doc?.addEventListener('visibilitychange',cancel);
  };
  const tick=()=>{
    if(!active||!current)return;
    try{options.move(current);}catch{cancel();return;}
    if(active&&typeof requestAnimationFrame==='function')frame=requestAnimationFrame(tick);
  };
  const activate=()=>{
    if(!origin||!el.isConnected){off();return;}
    active=true;el.classList.add('rise-gesture-active');
    try{options.start(origin);tick();}catch{cancel();}
  };
  const begin=(point:Point,target:EventTarget|null,hold:boolean)=>{
    if(origin||!options.canStart(target))return;
    origin=current=point;
    bindGlobal();
    if(hold)timer=setTimeout(activate,options.holdMs??450);
  };
  const move=(point:Point,touch:boolean)=>{
    if(!origin)return;
    current=point;
    const slop=touch?10:5;
    if(!active&&Math.hypot(point.x-origin.x,point.y-origin.y)>slop){
      if(touch)cancel();
      else if(!options.mouseHold)activate();
    }
  };
  const finish=(point:Point)=>{
    const wasActive=active;
    off();
    if(!wasActive)return;
    suppressClickUntil=performance.now()+700;
    try{options.move(point);}catch{}
    try{options.end(point);}catch{try{options.cancel();}catch{}}
  };
  const down=(event:PointerEvent)=>{if(event.pointerType==='touch'||!options.mouse||event.button!==0)return;begin({x:event.clientX,y:event.clientY},event.target,options.mouseHold===true);if(origin)pointer=event.pointerId;};
  const pmove=(event:PointerEvent)=>{
    if(pointer!==event.pointerId)return;
    if(active&&event.buttons===0){finish({x:event.clientX,y:event.clientY});return;}
    move({x:event.clientX,y:event.clientY},false);
    if(active)event.preventDefault();
  };
  const up=(event:PointerEvent)=>{if(pointer===event.pointerId)finish({x:event.clientX,y:event.clientY});};
  const touchstart=(event:TouchEvent)=>{if(event.touches.length!==1){cancel();return;}const t=event.touches[0];begin({x:t.clientX,y:t.clientY},event.target,true);if(origin&&options.captureTouch&&event.cancelable)event.preventDefault();};
  const touchmove=(event:TouchEvent)=>{if(!origin)return;if(event.touches.length!==1){cancel();return;}const t=event.touches[0];move({x:t.clientX,y:t.clientY},true);if(active&&event.cancelable)event.preventDefault();};
  const touchend=(event:TouchEvent)=>{if(!origin)return;const t=event.changedTouches[0];if(!t){cancel();return;}if(active&&event.cancelable)event.preventDefault();finish({x:t.clientX,y:t.clientY});};
  const context=(event:Event)=>{if(origin)event.preventDefault();};
  el.addEventListener('pointerdown',down);
  el.addEventListener('touchstart',touchstart,{passive:!options.captureTouch});
  el.addEventListener('contextmenu',context);
  return ()=>{cancel();el.removeEventListener('pointerdown',down);el.removeEventListener('touchstart',touchstart);el.removeEventListener('contextmenu',context);};
}
export function selectedTimeRange(a:number,b:number):{start:number;end:number}{const start=Math.max(0,Math.min(1425,Math.floor(Math.min(a,b)/15)*15));return {start,end:Math.min(1439,Math.max(start+15,Math.ceil(Math.max(a,b)/15)*15))};}
export function isEventDraggable(event:{path?:string;readOnly?:boolean}):boolean {return !!event.path&&!event.readOnly;}
export function shouldClearDropHighlight(container:{contains:(node:Node|null)=>boolean},relatedTarget:EventTarget|null):boolean {return !relatedTarget||!container.contains(relatedTarget as Node);}
export function settleDragAnimation(ghost:HTMLElement|null|undefined,dest:{left:number;top:number}|undefined,onFinish:()=>void,timeoutMs=260):void {
  let settled=false;
  const finish=()=>{if(settled)return;settled=true;onFinish();};
  if(ghost&&dest&&typeof ghost.animate==='function'){
    const anim=ghost.animate([
      {transform:ghost.style.transform,boxShadow:'0 14px 32px rgba(33,31,59,.22)'},
      {transform:`translate3d(${dest.left}px,${dest.top}px,0) scale(1)`,boxShadow:'0 2px 6px rgba(33,31,59,.08)'}
    ],{duration:150,easing:'cubic-bezier(0.22, 1, 0.36, 1)',fill:'forwards'});
    setTimeout(finish,timeoutMs);
    void anim.finished.then(finish,finish);
  }else finish();
}
export function resolveSiblingInsertAnchor<T extends {nextElementSibling?:unknown}>(
  siblings:T[],insertBefore:T|null,row:T,placeholder:T|null,stopBefore?:T|null
):T|null {
  if(insertBefore)return insertBefore;
  if(stopBefore)return stopBefore;
  let tail=(siblings.length?siblings[siblings.length-1].nextElementSibling:null) as T|null;
  while(tail&&(tail===placeholder||tail===row))tail=(tail.nextElementSibling??null) as T|null;
  return tail;
}
export function installHorizontalPan(board:HTMLElement,canPan:(target:EventTarget|null)=>boolean):()=>void {
  const win=board.ownerDocument?.defaultView||(typeof window!=='undefined'?window:undefined);
  let activeStop:(()=>void)|undefined;
  const onDown=(event:PointerEvent)=>{
    if(event.pointerType==='touch'||event.button!==0||!canPan(event.target))return;
    const startX=event.clientX,startScroll=board.scrollLeft,pointerId=event.pointerId;
    board.classList.add('is-panning');
    const onMove=(e:PointerEvent)=>{
      if(e.pointerId!==pointerId)return;
      if(e.buttons===0){stop();return;}
      e.preventDefault();
      board.scrollLeft=startScroll-(e.clientX-startX);
    };
    const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape')stop();};
    const stop=()=>{
      board.classList.remove('is-panning');
      win?.removeEventListener('pointermove',onMove,true);
      win?.removeEventListener('pointerup',stop,true);
      win?.removeEventListener('pointercancel',stop,true);
      win?.removeEventListener('blur',stop);
      win?.removeEventListener('keydown',onKey,true);
      if(activeStop===stop)activeStop=undefined;
    };
    activeStop=stop;
    win?.addEventListener('pointermove',onMove,true);
    win?.addEventListener('pointerup',stop,true);
    win?.addEventListener('pointercancel',stop,true);
    win?.addEventListener('blur',stop);
    win?.addEventListener('keydown',onKey,true);
  };
  board.addEventListener('pointerdown',onDown);
  return ()=>{activeStop?.();board.removeEventListener('pointerdown',onDown);};
}

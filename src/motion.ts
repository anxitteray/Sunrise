/** Local, interruptible compositor motion; never owns state or delays a vault write. */
export type MotionKind='view'|'date'|'page'|'panel'|'drawer'|'editor';
export interface MotionRequest {kind:MotionKind;direction?:number}
export interface MotionSnapshot {copy:HTMLElement;rect:DOMRect;scrolls:{element:Element;top:number;left:number}[]}
const EASE='cubic-bezier(0.22, 1, 0.36, 1)';
const SCROLLERS='.rise-time-scroll,.rise-list-scroll,.rise-workspace-list,.rise-today-list,.rise-note-scroll,.rise-editor-form';

export function nextTheme(current:'system'|'light'|'dark',hostIsDark:boolean):'light'|'dark' {
  const isDark=current==='dark'||(current==='system'&&hostIsDark);
  return isDark?'light':'dark';
}
export class SunriseMotion {
  private animations=new Set<Animation>();
  private layers=new Set<HTMLElement>();
  private media:MediaQueryList|undefined;
  private disposed=false;
  constructor(private root:HTMLElement){
    this.media=root.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.media?.addEventListener('change',this.preferenceChanged);
  }
  get enabled():boolean {return !this.disposed&&!this.media?.matches;}
  private preferenceChanged=()=>{if(this.media?.matches)this.cancel();};
  cancel():void {
    for(const animation of this.animations)animation.cancel();this.animations.clear();
    for(const layer of this.layers)layer.remove();this.layers.clear();
  }
  destroy():void {this.disposed=true;this.cancel();this.media?.removeEventListener('change',this.preferenceChanged);}
  animate(element:HTMLElement|undefined|null,frames:Keyframe[],duration=240,finished?:()=>void):void {
    if(!this.enabled||!element?.isConnected||typeof element.animate!=='function'){finished?.();return;}
    try{
      const animation=element.animate(frames,{duration,easing:EASE});this.animations.add(animation);
      const clean=()=>{this.animations.delete(animation);finished?.();};
      void animation.finished.then(clean,clean);
    }catch{finished?.();} // Older webviews simply render the final, fully usable UI.
  }
  capture(element:HTMLElement|null|undefined):MotionSnapshot|undefined {
    if(!this.enabled||!element?.isConnected)return;
    const rect=element.getBoundingClientRect();if(!rect.width||!rect.height)return;
    const copy=element.cloneNode(true) as HTMLElement;
    // Visual only: no live forms, duplicate IDs, focus targets or event identities.
    for(const node of [copy,...Array.from(copy.querySelectorAll<HTMLElement>('*'))]){
      node.removeAttribute('id');node.removeAttribute('data-event-id');
      if(node.matches('input,textarea,select,button,a,[tabindex]'))node.setAttribute('tabindex','-1');
    }
    const originals=element.querySelectorAll<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>('input,textarea,select');
    copy.querySelectorAll<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>('input,textarea,select').forEach((field,index)=>{field.value=originals[index].value;});
    const sources=element.querySelectorAll(SCROLLERS),scrolls:MotionSnapshot['scrolls']=[];
    copy.querySelectorAll(SCROLLERS).forEach((node,index)=>{scrolls.push({element:node,top:sources[index].scrollTop,left:sources[index].scrollLeft});});
    return {copy,rect,scrolls};
  }
  private mount(snapshot:MotionSnapshot):HTMLElement {
    const bounds=this.root.getBoundingClientRect(),layer=this.root.ownerDocument.createElement('div');
    layer.className='rise-motion-layer';layer.setAttribute('aria-hidden','true');layer.setAttribute('inert','');
    Object.assign(layer.style,{left:snapshot.rect.left-bounds.left+'px',top:snapshot.rect.top-bounds.top+'px',width:snapshot.rect.width+'px',height:snapshot.rect.height+'px'});
    Object.assign(snapshot.copy.style,{position:'absolute',inset:'0',margin:'0',width:'100%',height:'100%',minHeight:'0',maxHeight:'none',transform:'none',flex:'none'});
    layer.appendChild(snapshot.copy);this.root.appendChild(layer);this.layers.add(layer);
    for(const scroll of snapshot.scrolls){scroll.element.scrollTop=scroll.top;scroll.element.scrollLeft=scroll.left;}
    layer.addEventListener('submit',event=>event.preventDefault(),true);
    return layer;
  }
  private remove(layer:HTMLElement):void {layer.remove();this.layers.delete(layer);}
  transition(before:MotionSnapshot|undefined,after:HTMLElement|null,request:MotionRequest):void {
    if(!this.enabled)return;
    const kind=request.kind,direction=Math.sign(request.direction??1)||1;
    const vertical=kind==='drawer'||kind==='editor'&&this.root.classList.contains('rise-compact');
    const panel=kind==='panel'||kind==='editor';
    const distance=vertical?48:panel?42:kind==='view'?12:36;
    const translate=(amount:number)=>vertical?`translate3d(0,${amount}px,0)`:`translate3d(${amount}px,0,0)`;
    const duration=kind==='drawer'?260:panel?280:240;
    if(before){
      const layer=this.mount(before),exit=panel||kind==='drawer'?distance:-direction*distance;
      this.animate(layer,[{opacity:1,transform:translate(0)},{opacity:0,transform:translate(exit)}],duration,()=>this.remove(layer));
    }
    if(after)this.animate(after,[{opacity:0,transform:translate(direction*distance)},{opacity:1,transform:translate(0)}],duration);
  }
  lift(element:HTMLElement|null):void {this.animate(element,[{transform:'scale(0.98)',opacity:0.75},{transform:'scale(1)',opacity:1}],160);}
  appear(elements:HTMLElement[]):void {for(const element of elements)this.animate(element,[{transform:'translate3d(0,6px,0) scale(0.98)'},{transform:'translate3d(0,0,0) scale(1)'}],160);}
  settle(before:DOMRect|undefined,after:HTMLElement):void {
    if(!before){this.appear([after]);return;}
    const rect=after.getBoundingClientRect(),x=before.left-rect.left,y=before.top-rect.top;
    // Do not fly a card across the screen or through unrelated dates.
    if(Math.abs(x)>120||Math.abs(y)>120){this.appear([after]);return;}
    this.animate(after,[{transform:`translate3d(${x}px,${y}px,0)`},{transform:'translate3d(0,0,0)'}],160);
  }
  taskExit(snapshot:MotionSnapshot):void {
    if(!this.enabled)return;const layer=this.mount(snapshot);
    this.animate(layer,[{opacity:1,transform:'translate3d(0,0,0)'},{opacity:0,transform:'translate3d(12px,0,0)'}],160,()=>this.remove(layer));
  }
  fadeTheme(snapshot:MotionSnapshot|undefined,duration=900):void {
    if(!this.enabled||!snapshot)return;
    this.cancel();
    const layer=this.mount(snapshot);
    layer.addClass('rise-theme-fade-layer');
    if(!layer.isConnected||typeof layer.animate!=='function'){this.remove(layer);return;}
    try{
      const animation=layer.animate(
        [{clipPath:'inset(0% 0% 0% 0%)'},{clipPath:'inset(100% 0% 0% 0%)'}],
        {duration,easing:EASE,fill:'forwards'}
      );
      this.animations.add(animation);
      const clean=()=>{this.animations.delete(animation);this.remove(layer);};
      void animation.finished.then(clean,clean);
    }catch{this.remove(layer);}
  }
  check(element:HTMLElement):void {for(const mark of Array.from(element.querySelectorAll<HTMLElement>('.rise-task-check svg')))this.animate(mark,[{transform:'scale(0.5)',opacity:0},{transform:'scale(1)',opacity:1}],160);}
}

/** Idle mouse/pen hover and touch-hold names for icon-only buttons.
 * Do not gate on matchMedia(hover): some real desktop Electron/X11 hosts report
 * hover:none despite delivering ordinary mouse PointerEvents. */
export function installTooltips(root:HTMLElement):()=>void {
  let timer=0,active:HTMLButtonElement|null=null,tip:HTMLElement|null=null,warmUntil=0;
  let touch:{id:number;x:number;y:number;node:HTMLButtonElement;shown:boolean}|null=null;
  let blocked:HTMLButtonElement|null=null,blockedUntil=0;
  const doc=root.ownerDocument,view=doc.defaultView||window;
  const surface=(target:EventTarget|null)=>target instanceof Element?target.closest<HTMLElement>('.rise-app,.sunrise-calendar-modal,.rise-prompt,.sunrise-native-fields'):null;
  const clear=()=>{view.clearTimeout(timer);timer=0;};
  const hide=()=>{clear();if(tip){active?.removeAttribute('aria-describedby');tip.remove();tip=null;warmUntil=Date.now()+150;}};
  const eligible=(target:EventTarget|null):HTMLButtonElement|null=>{const node=target instanceof Element?target.closest<HTMLButtonElement>('button'):null;return node&&surface(node)&&root.contains(node)&&node.querySelector('svg')&&!node.textContent?.trim()&&node.getAttribute('aria-label')&&!node.disabled?node:null;};
  const show=()=>{if(!active?.isConnected)return;const text=active.getAttribute('aria-label');if(!text)return;
    tip=doc.createElement('div');tip.className='rise-delayed-tooltip';tip.id='rise-tooltip-'+crypto.randomUUID();tip.setAttribute('role','tooltip');tip.textContent=text;doc.body.appendChild(tip);active.setAttribute('aria-describedby',tip.id);
    const rect=active.getBoundingClientRect(),bounds=tip.getBoundingClientRect();tip.style.left=Math.max(6,Math.min(view.innerWidth-bounds.width-6,rect.left+(rect.width-bounds.width)/2))+'px';tip.style.top=(rect.bottom+bounds.height+10<view.innerHeight?rect.bottom+6:Math.max(6,rect.top-bounds.height-6))+'px';
  };
  const schedule=()=>{clear();timer=view.setTimeout(show,Date.now()<warmUntil?0:600);};
  const over=(event:PointerEvent)=>{const area=surface(event.target);
    if(event.pointerType==='touch'){area?.classList.remove('rise-mouse-hover');cancel();return;}
    area?.classList.add('rise-mouse-hover');const node=eligible(event.target);
    // Avoid a second browser title bubble; aria-label remains the accessible name.
    const titled=event.target instanceof Element?event.target.closest('[title]'):null;if(titled&&area?.contains(titled))titled.removeAttribute('title');
    if(node===active)return;hide();active=node;if(active)schedule();
  };
  const move=(event:PointerEvent)=>{if(event.pointerType!=='touch'&&active&&(event.movementX||event.movementY)){if(tip){hide();warmUntil=0;}schedule();}};
  const out=(event:PointerEvent)=>{if(event.pointerType!=='touch'&&active&&!active.contains(event.relatedTarget as Node)){hide();active=null;}};
  const cancel=()=>{hide();active=null;touch=null;warmUntil=0;};
  // Touch events survive the compatibility pointer cancellation emitted by some
  // native long-press recognizers. Never prevent touchstart/move: scrolling and
  // pinch zoom keep their normal browser behavior.
  const down=(event:PointerEvent)=>{blocked=null;if(event.pointerType!=='touch')cancel();};
  const touchStart=(event:TouchEvent)=>{cancel();blocked=null;if(event.touches.length!==1)return;const node=eligible(event.target);if(!node)return;
    surface(node)?.classList.remove('rise-mouse-hover');const point=event.touches[0];touch={id:point.identifier,x:point.clientX,y:point.clientY,node,shown:false};active=node;
    timer=view.setTimeout(()=>{if(!touch)return;show();if(tip)touch.shown=true;},600);
  };
  const touchMove=(event:TouchEvent)=>{if(!touch)return;const point=Array.from(event.touches).find(p=>p.identifier===touch!.id);if(!point||Math.hypot(point.clientX-touch.x,point.clientY-touch.y)>8)cancel();};
  const touchEnd=()=>{if(!touch?.shown){cancel();return;}blocked=touch.node;blockedUntil=Date.now()+700;touch=null;clear();timer=view.setTimeout(cancel,1200);};
  const click=(event:MouseEvent)=>{if(blocked&&Date.now()<blockedUntil&&event.target instanceof Node&&blocked.contains(event.target)){event.preventDefault();event.stopImmediatePropagation();blocked=null;}};
  const context=(event:MouseEvent)=>{if(touch&&eligible(event.target)===touch.node)event.preventDefault();};
  root.addEventListener('pointerover',over);root.addEventListener('pointermove',move);root.addEventListener('pointerout',out);root.addEventListener('pointerdown',down);root.addEventListener('keydown',cancel);
  root.addEventListener('touchstart',touchStart,{capture:true,passive:true});root.addEventListener('touchmove',touchMove,{capture:true,passive:true});root.addEventListener('touchend',touchEnd,true);root.addEventListener('touchcancel',cancel,true);root.addEventListener('click',click,true);root.addEventListener('contextmenu',context,true);doc.addEventListener('scroll',cancel,true);doc.addEventListener('wheel',cancel,true);
  return ()=>{cancel();for(const area of root.querySelectorAll('.rise-mouse-hover'))area.classList.remove('rise-mouse-hover');root.removeEventListener('pointerover',over);root.removeEventListener('pointermove',move);root.removeEventListener('pointerout',out);root.removeEventListener('pointerdown',down);root.removeEventListener('keydown',cancel);root.removeEventListener('touchstart',touchStart,true);root.removeEventListener('touchmove',touchMove,true);root.removeEventListener('touchend',touchEnd,true);root.removeEventListener('touchcancel',cancel,true);root.removeEventListener('click',click,true);root.removeEventListener('contextmenu',context,true);doc.removeEventListener('scroll',cancel,true);doc.removeEventListener('wheel',cancel,true);};
}

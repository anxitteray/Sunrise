import { Platform } from 'obsidian';

type Control=HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement;
const scope='.rise-app,.sunrise-calendar-modal,.rise-prompt,.sunrise-native-fields';
const controls='input,textarea,select';
const records=new Map<Control,{wrapper:HTMLElement;style:string|null;scale:number}>();
/** Native app flag plus WebKit capability detection (also covers iPad desktop mode).
 * Date/time controls open pickers rather than keyboards, so they are excluded from
 * this text-input scaling and follow the shared left-aligned control rules.
 * Never change the host viewport or disable user pinch zoom. */
function iosInputs():boolean {return !Platform.isAndroidApp&&(Platform.isIosApp||typeof CSS!=='undefined'&&CSS.supports('-webkit-touch-callout','none')&&navigator.maxTouchPoints>0);}

/** Reserve the original control's layout/hit area, but paint a 16px native input
 * scaled to its original type role. Setting 16px only on :focus is too late for
 * WebKit's focus-zoom decision and would also enlarge the visible text.
 * The actual input, label association, value, selection and event handlers stay.
 */
export function prepareNativeInput(element:HTMLElement|undefined):void {
  if(!element||!iosInputs()||!element.isConnected||!element.closest(scope))return;
  if(!(element instanceof HTMLInputElement||element instanceof HTMLTextAreaElement||element instanceof HTMLSelectElement))return;
  if(element instanceof HTMLInputElement&&!['text','search','email','url','tel','password','number'].includes(element.type))return;
  if(records.has(element)||element.classList.contains('rise-native-input'))return;
  const css=getComputedStyle(element),size=parseFloat(css.fontSize);
  if(!Number.isFinite(size)||size>=16||size<=0||css.transform!=='none')return;
  const scale=size/16,unscale=(value:string)=>value.replace(/(-?[\d.]+)px/g,(_,n:string)=>(Number(n)/scale)+'px');
  const wrapper=document.createElement('div');wrapper.className='rise-native-control';
  const previousStyle=element.getAttribute('style'),focused=document.activeElement===element;
  wrapper.style.flex=css.flex;wrapper.style.alignSelf=css.alignSelf;
  wrapper.style.gridArea=css.gridArea;wrapper.style.order=css.order;
  wrapper.style.margin=css.margin;wrapper.style.minWidth='0';wrapper.style.maxWidth='100%';
  wrapper.style.width=element.closest('.rise-app')?'100%':css.width;
  // A hidden search can report its preferred 32px height even though its
  // min-height is 36px. Preserve the used/minimum box, not just css.height.
  const pixels=(value:string)=>value.endsWith('px')?parseFloat(value)||0:0;
  const height=Math.max(element.getBoundingClientRect().height,element.offsetHeight,pixels(css.height),pixels(css.minHeight))||32;
  wrapper.style.height=height+'px';
  if(!(element instanceof HTMLTextAreaElement))wrapper.style.minHeight=height+'px';
  wrapper.style.borderRadius=css.borderRadius;
  if(element.classList.contains('rise-note-body'))wrapper.classList.add('rise-native-note-body');
  // Invisible native date input over the visible No date chip must remain an overlay.
  if(css.position==='absolute'){wrapper.style.position='absolute';for(const key of ['top','right','bottom','left'] as const)wrapper.style[key]=css[key];}
  const paint:Record<string,string>={
    'font-size':'16px','line-height':unscale(css.lineHeight),'letter-spacing':unscale(css.letterSpacing),
    'padding':unscale(css.padding),'border-width':unscale(css.borderWidth),'border-radius':unscale(css.borderRadius),
    'border-style':css.borderStyle,'border-color':css.borderColor,'background':css.background,'color':css.color,
    'box-sizing':'border-box','position':'absolute','top':'0','left':'0','right':'auto','bottom':'auto',
    'width':(100/scale)+'%','height':(100/scale)+'%','min-width':'0','min-height':element instanceof HTMLTextAreaElement?'0':(100/scale)+'%','max-width':'none','max-height':'none',
    'margin':'0','transform-origin':'top left','transform':`scale(${scale})`,'outline':'none'
  };
  records.set(element,{wrapper,style:previousStyle,scale});
  for(const [name,value] of Object.entries(paint))element.style.setProperty(name,value,'important');
  element.classList.add('rise-native-input');element.before(wrapper);wrapper.append(element);
  if(focused)element.focus({preventScroll:true});
}

/** Autosizing must resize the reserved visual box, not replace the scaled
 * native control's percentage height with an unscaled scrollHeight. */
export function growNativeTextarea(input:HTMLTextAreaElement,minHeight:number):boolean {
  const record=records.get(input);if(!record)return false;
  input.style.setProperty('height','auto','important');
  record.wrapper.style.height=Math.max(minHeight,Math.ceil(input.scrollHeight*record.scale))+'px';
  input.style.setProperty('height',(100/record.scale)+'%','important');return true;
}

export function installNativeInputs(root:HTMLElement):()=>void {
  if(!iosInputs())return()=>{};
  const scan=(node:HTMLElement)=>{if(node.matches(controls))prepareNativeInput(node);for(const input of node.querySelectorAll<HTMLElement>(controls))prepareNativeInput(input);};
  scan(root);
  const observer=new MutationObserver(changes=>{
    for(const change of changes)for(const node of change.addedNodes)if(node instanceof HTMLElement)scan(node);
    for(const [input] of records)if(!input.isConnected)records.delete(input);
  });observer.observe(root,{childList:true,subtree:true});
  const beforePointer=(event:Event)=>{if(event.target instanceof HTMLElement)prepareNativeInput(event.target);};
  root.addEventListener('pointerdown',beforePointer,true);
  return()=>{observer.disconnect();root.removeEventListener('pointerdown',beforePointer,true);for(const [input,{wrapper,style}] of records){input.classList.remove('rise-native-input');if(style===null)input.removeAttribute('style');else input.setAttribute('style',style);if(wrapper.isConnected)wrapper.replaceWith(input);}records.clear();};
}

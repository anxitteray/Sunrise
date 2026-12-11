import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SunriseMotion, nextTheme} from '../src/motion';

function harness(){
  const media=Object.assign(new EventTarget(),{matches:false});
  const root={ownerDocument:{defaultView:{matchMedia:()=>media}}} as unknown as HTMLElement;
  const motion=new SunriseMotion(root);let calls=0,cancelled=0,finish!:()=>void;
  const element={isConnected:true,animate:()=>{
    calls++;let reject!:(reason:Error)=>void;
    const finished=new Promise<void>((resolve,no)=>{finish=resolve;reject=no;});
    return {finished,cancel:()=>{cancelled++;reject(new Error('cancelled'));}} as unknown as Animation;
  }} as unknown as HTMLElement;
  return {media,motion,element,finish:()=>finish(),calls:()=>calls,cancelled:()=>cancelled};
}
test('changing reduced motion cancels in-flight effects and makes new interactions immediate',async()=>{
  const h=harness();let cleaned=0;h.motion.animate(h.element,[{opacity:0},{opacity:1}],240,()=>cleaned++);
  h.media.matches=true;h.media.dispatchEvent(new Event('change'));await Promise.resolve();
  assert.equal(h.cancelled(),1);assert.equal(cleaned,1);assert.equal(h.motion.enabled,false);
  h.motion.animate(h.element,[],240,()=>cleaned++);assert.equal(h.calls(),1);assert.equal(cleaned,2);
  h.media.matches=false;h.media.dispatchEvent(new Event('change'));assert.equal(h.motion.enabled,true);h.motion.destroy();
});
test('rapid cancellation owns only active effects, with no stale finish callback or queued motion',async()=>{
  const h=harness();let cleaned=0;h.motion.animate(h.element,[],240,()=>cleaned++);h.motion.cancel();await Promise.resolve();
  h.motion.animate(h.element,[],240,()=>cleaned++);h.finish();await Promise.resolve();h.motion.cancel();
  assert.equal(h.calls(),2);assert.equal(h.cancelled(),1);assert.equal(cleaned,2);h.motion.destroy();
});
test('closing a view cancels its animation and never starts effects after disposal',async()=>{
  const h=harness();h.motion.animate(h.element,[]);h.motion.destroy();await Promise.resolve();h.motion.animate(h.element,[]);
  assert.equal(h.cancelled(),1);assert.equal(h.calls(),1);
});
test('unsupported or detached animation targets degrade to final UI without throwing',()=>{
  const h=harness();let complete=0;h.motion.animate({isConnected:true} as HTMLElement,[],240,()=>complete++);
  h.motion.animate({...h.element,isConnected:false} as HTMLElement,[],240,()=>complete++);
  assert.equal(h.calls(),0);assert.equal(complete,2);h.motion.destroy();
});
test('fadeTheme runs a 900ms top-to-bottom clip-path wipe and removes its layer on finish',async()=>{
  const media=Object.assign(new EventTarget(),{matches:false});
  let finish!:()=>void,capturedFrames:unknown,capturedOpts:unknown,removed=false,addedClass='';
  const layer={
    className:'',style:{} as Record<string,string>,isConnected:true,
    setAttribute:()=>{},addEventListener:()=>{},appendChild:()=>{},
    addClass:(c:string)=>{addedClass=c;},remove:()=>{removed=true;},
    animate:(frames:unknown,opts:unknown)=>{capturedFrames=frames;capturedOpts=opts;return {finished:new Promise<void>(r=>{finish=r;}),cancel:()=>{}} as unknown as Animation;}
  };
  const root={
    getBoundingClientRect:()=>({left:0,top:0,width:1280,height:800}),
    appendChild:()=>{},
    ownerDocument:{defaultView:{matchMedia:()=>media},createElement:()=>layer}
  } as unknown as HTMLElement;
  const motion=new SunriseMotion(root);
  motion.fadeTheme({copy:{style:{}} as HTMLElement,rect:{left:0,top:0,width:1280,height:800} as DOMRect,scrolls:[]});
  assert.equal(addedClass,'rise-theme-fade-layer');
  assert.deepEqual(capturedFrames,[{clipPath:'inset(0% 0% 0% 0%)'},{clipPath:'inset(100% 0% 0% 0%)'}]);
  assert.deepEqual(capturedOpts,{duration:900,easing:'cubic-bezier(0.22, 1, 0.36, 1)',fill:'forwards'});
  finish();await Promise.resolve();
  assert.equal(removed,true);
  motion.destroy();
});
test('nextTheme toggles to the opposite appearance on the first tap',()=>{
  assert.equal(nextTheme('system',false),'dark');
  assert.equal(nextTheme('system',true),'light');
  assert.equal(nextTheme('light',false),'dark');
  assert.equal(nextTheme('dark',true),'light');
});

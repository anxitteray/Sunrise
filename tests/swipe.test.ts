import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dateSwipe,swipeDirection} from '../src/swipe';

test('horizontal mobile swipes follow reading direction for next/previous dates',()=>{
  assert.equal(swipeDirection(-80,8,200,390),1);
  assert.equal(swipeDirection(80,-8,200,390),-1);
});
test('vertical, diagonal and short touches do not navigate dates',()=>{
  for(const [x,y] of [[5,150],[90,90],[-100,90],[38,0],[0,0]])assert.equal(swipeDirection(x,y,200,390),0);
});
test('long presses remain scheduling gestures, never date swipes',()=>{
  assert.equal(swipeDirection(150,0,450,390),0);
  assert.equal(swipeDirection(-150,0,1600,390),0);
});
test('small and large layouts keep an intentional swipe threshold',()=>{
  assert.equal(swipeDirection(-45,0,200,240),1);
  assert.equal(swipeDirection(-71,0,200,700),0);
  assert.equal(swipeDirection(-73,0,200,700),1);
});

test('calendar owns touch/pointer starts so date swipes cannot also open a host sidebar',()=>{
  const old=globalThis.Element;
  class Surface extends EventTarget {
    style={removeProperty:()=>{},transform:''};clientWidth=390;
    closest(){return null;}getBoundingClientRect(){return {left:0,right:390};}
  }
  globalThis.Element=Surface as unknown as typeof Element;
  try{
    const surface=new Surface(),navigations:number[]=[];
    const clean=dateSwipe(surface as unknown as HTMLElement,{allowed:()=>true,motion:()=>false,navigate:direction=>navigations.push(direction),cancel:()=>{}});
    const fire=(type:string,properties:object)=>{let stopped=false;const event=Object.assign(new Event(type,{cancelable:true}),properties,{stopPropagation:()=>{stopped=true;}});surface.dispatchEvent(event);return {stopped,prevented:event.defaultPrevented};};
    assert.equal(fire('pointerdown',{pointerType:'touch',clientX:280}).stopped,true);
    assert.deepEqual(fire('touchstart',{touches:[{clientX:280,clientY:100}]}),{stopped:true,prevented:false});
    assert.deepEqual(fire('touchmove',{touches:[{clientX:170,clientY:103}]}),{stopped:true,prevented:true});
    assert.deepEqual(fire('touchend',{changedTouches:[{clientX:160,clientY:103}]}),{stopped:true,prevented:true});
    assert.deepEqual(navigations,[1]);clean();
    assert.equal(fire('pointerdown',{pointerType:'touch',clientX:280}).stopped,false);
  }finally{globalThis.Element=old;}
});

test('screen-edge gestures reach the host and vertical calendar drags keep native scrolling',()=>{
  const old=globalThis.Element;
  class Surface extends EventTarget {
    style={removeProperty:()=>{}};clientWidth=390;
    closest(){return null;}getBoundingClientRect(){return {left:0,right:390};}
  }
  globalThis.Element=Surface as unknown as typeof Element;
  try{
    const surface=new Surface(),navigations:number[]=[];
    const clean=dateSwipe(surface as unknown as HTMLElement,{allowed:()=>true,motion:()=>false,navigate:direction=>navigations.push(direction),cancel:()=>{}});
    const fire=(type:string,properties:object)=>{let stopped=false;const event=Object.assign(new Event(type,{cancelable:true}),properties,{stopPropagation:()=>{stopped=true;}});surface.dispatchEvent(event);return {stopped,prevented:event.defaultPrevented};};
    assert.deepEqual(fire('touchstart',{touches:[{clientX:5,clientY:100}]}),{stopped:false,prevented:false});
    assert.deepEqual(fire('touchmove',{touches:[{clientX:100,clientY:100}]}),{stopped:false,prevented:false});
    fire('touchstart',{touches:[{clientX:220,clientY:100}]});
    assert.deepEqual(fire('touchmove',{touches:[{clientX:225,clientY:180}]}),{stopped:true,prevented:false});
    assert.deepEqual(fire('touchend',{changedTouches:[{clientX:225,clientY:240}]}),{stopped:true,prevented:false});
    assert.deepEqual(navigations,[]);clean();
  }finally{globalThis.Element=old;}
});

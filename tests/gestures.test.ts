import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
 DragAutoScroll, holdGesture, clearDragGhosts,
 isEventDraggable, shouldClearDropHighlight, settleDragAnimation,
 resolveSiblingInsertAnchor, installHorizontalPan
} from '../src/gestures';

test('holding a range origin near the top does not race toward midnight',()=>{
 const scroll=new DragAutoScroll({x:100,y:5});
 for(const now of [0,450,1000,4000])assert.equal(scroll.step({x:100,y:5},0,180,now),0);
 for(const now of [4100,4500,8000])assert.equal(scroll.step({x:100,y:15},0,180,now),0);
 assert.equal(scroll.step({x:100,y:69},0,180,8100),0);
});
test('edge scroll needs an intentional vertical drag and a dwell, then is speed-limited',()=>{
 const scroll=new DragAutoScroll({x:100,y:90});
 assert.equal(scroll.step({x:110,y:179},0,180,0),0);
 assert.equal(scroll.step({x:110,y:179},0,180,299),0);
 const value=scroll.step({x:110,y:179},0,180,350);assert.ok(value>0&&value<=4);
 assert.equal(scroll.step({x:110,y:90},0,180,400),0);
 assert.equal(scroll.step({x:110,y:1},0,180,450),0);
 assert.ok(scroll.step({x:110,y:1},0,180,800)<0);
});
test('edge scrolling is time-based rather than dependent on 30/120Hz refresh rates',()=>{
 const distance=(hz:number)=>{const scroll=new DragAutoScroll({x:100,y:90});let sum=0;for(let frame=0;frame<=hz;frame++)sum+=scroll.step({x:100,y:179},0,180,frame*1000/hz);return sum;};
 assert.ok(Math.abs(distance(30)-distance(120))<4);
});
test('a webview rounding scrollTop per frame cannot exceed the scroll-speed cap',()=>{
 const scroll=new DragAutoScroll({x:100,y:90});let top=0;
 for(let frame=0;frame<=120;frame++)top=Math.round(top+scroll.step({x:100,y:179},0,180,frame*1000/120));
 assert.ok(top>40&&top<=80*0.7+1,`scrolled ${top}px after a 300ms dwell in one second`);
});

test('holdGesture cleans up ghosts on window pointerup, pointercancel, blur, Escape, and clearDragGhosts',()=>{
 const win=new EventTarget();
 const doc=new EventTarget() as EventTarget & {defaultView:EventTarget};
 doc.defaultView=win;
 const makeEl=()=>{
  const classes=new Set<string>();
  const target=new EventTarget() as EventTarget & {
   ownerDocument:typeof doc;isConnected:boolean;
   classList:{add:(c:string)=>void;remove:(...c:string[])=>void;has:(c:string)=>boolean};
  };
  target.ownerDocument=doc;target.isConnected=true;
  target.classList={add:(c:string)=>classes.add(c),remove:(...c:string[])=>c.forEach(x=>classes.delete(x)),has:(c:string)=>classes.has(c)};
  return target as unknown as HTMLElement;
 };
 const runScenario=(terminate:()=>void,expectEnd:boolean)=>{
  const el=makeEl();
  let ghostAlive=false,ended=0,cancelled=0;
  const cleanup=holdGesture(el,{
   mouse:true,mouseHold:false,canStart:()=>true,
   start:()=>{ghostAlive=true;},
   move:()=>{},
   end:()=>{ghostAlive=false;ended++;},
   cancel:()=>{ghostAlive=false;cancelled++;}
  });
  el.dispatchEvent(Object.assign(new Event('pointerdown'),{pointerType:'mouse',button:0,pointerId:1,clientX:10,clientY:10}));
  // Move past 5px threshold on window (even if element moved in DOM and lost capture)
  win.dispatchEvent(Object.assign(new Event('pointermove'),{pointerId:1,clientX:30,clientY:10,preventDefault:()=>{}}));
  assert.equal(ghostAlive,true);
  terminate();
  assert.equal(ghostAlive,false);
  if(expectEnd)assert.equal(ended,1);else assert.equal(cancelled,1);
  cleanup();
 };
 // Drop on window even after DOM relocation drops element pointer capture
 runScenario(()=>win.dispatchEvent(Object.assign(new Event('pointerup'),{pointerId:1,clientX:80,clientY:10})),true);
 // pointercancel on window
 runScenario(()=>win.dispatchEvent(new Event('pointercancel')),false);
 // window blur
 runScenario(()=>win.dispatchEvent(new Event('blur')),false);
 // Escape key
 runScenario(()=>win.dispatchEvent(Object.assign(new Event('keydown'),{key:'Escape'})),false);
 // Missed pointerup (mouse released outside window -> pointermove with buttons === 0)
 runScenario(()=>win.dispatchEvent(Object.assign(new Event('pointermove'),{pointerId:1,buttons:0,clientX:60,clientY:20,preventDefault:()=>{}})),true);

 // Throwing inside move() cancels cleanly instead of leaving a stuck ghost
 {
  const el=makeEl();
  let ghostAlive=false,cancelled=0;
  const cleanup=holdGesture(el,{
   mouse:true,mouseHold:false,canStart:()=>true,
   start:()=>{ghostAlive=true;},
   move:()=>{throw new Error('NotFoundError');},
   end:()=>{ghostAlive=false;},
   cancel:()=>{ghostAlive=false;cancelled++;}
  });
  el.dispatchEvent(Object.assign(new Event('pointerdown'),{pointerType:'mouse',button:0,pointerId:2,clientX:10,clientY:10}));
  win.dispatchEvent(Object.assign(new Event('pointermove'),{pointerId:2,buttons:1,clientX:30,clientY:10,preventDefault:()=>{}}));
  assert.equal(ghostAlive,false);
  assert.equal(cancelled,1);
  cleanup();
 }

 // clearDragGhosts sweeps any leftover ghost/placeholder across view switches
 let removed=0;
 const leftoverClasses=new Set(['is-trello-placeholder','is-drop-target']);
 const fakeScope={
  querySelectorAll:(sel:string)=>sel.includes('ghost')
   ?[{remove:()=>{removed++;}},{remove:()=>{removed++;}}]
   :[{classList:{remove:(...cs:string[])=>cs.forEach(c=>leftoverClasses.delete(c))}}]
 } as unknown as ParentNode;
 clearDragGhosts(fakeScope);
 assert.equal(removed,2);
 assert.equal(leftoverClasses.size,0);
});

test('calendar event drag blocks read-only recurring events on desktop and phone and ignores child dragleave',()=>{
 assert.equal(isEventDraggable({path:'Calendars/Work/meeting.md',readOnly:false}),true);
 assert.equal(isEventDraggable({path:'Calendars/Work/recurring.md',readOnly:true}),false);
 assert.equal(isEventDraggable({readOnly:false}),false);

 const child={};
 const outside={};
 const dropZone={contains:(node:Node|null)=>node===child};
 assert.equal(shouldClearDropHighlight(dropZone,child as EventTarget),false);
 assert.equal(shouldClearDropHighlight(dropZone,outside as EventTarget),true);
 assert.equal(shouldClearDropHighlight(dropZone,null),true);
});

test('sidebar reorder skips hidden row and placeholder at list bottom and settles even when animation hangs',async()=>{
 type FakeNode={id:string;nextElementSibling:FakeNode|null};
 const footer:FakeNode={id:'footer',nextElementSibling:null};
 const dragged:FakeNode={id:'dragged',nextElementSibling:footer};
 const placeholder:FakeNode={id:'placeholder',nextElementSibling:dragged};
 const lastSibling:FakeNode={id:'last',nextElementSibling:placeholder};
 const firstSibling:FakeNode={id:'first',nextElementSibling:lastSibling};

 // Dragging past the last visible sibling skips placeholder and hidden dragged row to land before footer
 assert.equal(resolveSiblingInsertAnchor([firstSibling,lastSibling],null,dragged,placeholder),footer);
 // Dragging before an explicit sibling returns that sibling
 assert.equal(resolveSiblingInsertAnchor([firstSibling,lastSibling],firstSibling,dragged,placeholder),firstSibling);

 // Hung WebView animation still settles once via timeout fallback
 let finished=0;
 const hungGhost={
  style:{transform:'translate3d(0px,0px,0)'},
  animate:()=>({finished:new Promise<void>(()=>{})})
 } as unknown as HTMLElement;
 settleDragAnimation(hungGhost,{left:10,top:20},()=>{finished++;},25);
 assert.equal(finished,0);
 await new Promise(r=>setTimeout(r,45));
 assert.equal(finished,1);
});

test('cross-list card drag past the bottom active card stops before Completed section',()=>{
 type FakeNode={id:string;nextElementSibling:FakeNode|null};
 const completedDetails:FakeNode={id:'completed',nextElementSibling:null};
 const active2:FakeNode={id:'active2',nextElementSibling:completedDetails};
 const active1:FakeNode={id:'active1',nextElementSibling:active2};
 const dragged:FakeNode={id:'dragged',nextElementSibling:null};
 const placeholder:FakeNode={id:'placeholder',nextElementSibling:null};

 // Dragging below all active cards inserts right before .rise-task-completed, never inside/after it
 assert.equal(resolveSiblingInsertAnchor([active1,active2],null,dragged,placeholder,completedDetails),completedDetails);
 // Dropping onto an empty list that only has Completed still inserts before Completed
 assert.equal(resolveSiblingInsertAnchor([],null,dragged,placeholder,completedDetails),completedDetails);
 // Dropping above an active card still inserts before that active card
 assert.equal(resolveSiblingInsertAnchor([active1,active2],active1,dragged,placeholder,completedDetails),active1);
});

test('blank-area horizontal board pan releases cleanly on outside-window mouseup (buttons===0), Escape, and blur',()=>{
 const win=new EventTarget();
 const doc=new EventTarget() as EventTarget & {defaultView:EventTarget};
 doc.defaultView=win;
 const classes=new Set<string>();
 const board=Object.assign(new EventTarget(),{
  ownerDocument:doc,
  scrollLeft:100,
  classList:{add:(c:string)=>classes.add(c),remove:(...c:string[])=>c.forEach(x=>classes.delete(x)),has:(c:string)=>classes.has(c)}
 }) as unknown as HTMLElement;

 let allowPan=false;
 const cleanup=installHorizontalPan(board,()=>allowPan);

 // Clicking a card does not start panning
 board.dispatchEvent(Object.assign(new Event('pointerdown'),{pointerType:'mouse',button:0,pointerId:1,clientX:200}));
 assert.equal(classes.has('is-panning'),false);

 // Dragging blank area pans board, then releasing outside window (buttons===0) stops panning
 allowPan=true;
 board.dispatchEvent(Object.assign(new Event('pointerdown'),{pointerType:'mouse',button:0,pointerId:2,clientX:200}));
 assert.equal(classes.has('is-panning'),true);
 win.dispatchEvent(Object.assign(new Event('pointermove',{cancelable:true}),{pointerId:2,buttons:1,clientX:160,preventDefault:()=>{}}));
 assert.equal(board.scrollLeft,140);
 win.dispatchEvent(Object.assign(new Event('pointermove',{cancelable:true}),{pointerId:2,buttons:0,clientX:120,preventDefault:()=>{}}));
 assert.equal(classes.has('is-panning'),false);
 assert.equal(board.scrollLeft,140);

 // Escape cancels active pan
 board.dispatchEvent(Object.assign(new Event('pointerdown'),{pointerType:'mouse',button:0,pointerId:3,clientX:200}));
 assert.equal(classes.has('is-panning'),true);
 win.dispatchEvent(Object.assign(new Event('keydown'),{key:'Escape'}));
 assert.equal(classes.has('is-panning'),false);

 // Window blur cancels active pan
 board.dispatchEvent(Object.assign(new Event('pointerdown'),{pointerType:'mouse',button:0,pointerId:4,clientX:200}));
 assert.equal(classes.has('is-panning'),true);
 win.dispatchEvent(new Event('blur'));
 assert.equal(classes.has('is-panning'),false);

 cleanup();
});

test('phone app-switch (visibilitychange) cancels active long-press drag',async()=>{
 const win=new EventTarget();
 const doc=new EventTarget() as EventTarget & {defaultView:EventTarget};
 doc.defaultView=win;
 const classes=new Set<string>();
 const el=Object.assign(new EventTarget(),{
  ownerDocument:doc,isConnected:true,
  classList:{add:(c:string)=>classes.add(c),remove:(...c:string[])=>c.forEach(x=>classes.delete(x)),has:(c:string)=>classes.has(c)}
 }) as unknown as HTMLElement;

 let started=0,cancelled=0;
 const cleanup=holdGesture(el,{
  mouse:true,mouseHold:false,holdMs:25,captureTouch:false,canStart:()=>true,
  start:()=>{started++;},move:()=>{},end:()=>{},cancel:()=>{cancelled++;}
 });
 el.dispatchEvent(Object.assign(new Event('touchstart',{cancelable:true}),{touches:[{clientX:100,clientY:400}],preventDefault:()=>{}}));
 await new Promise(r=>setTimeout(r,45));
 assert.equal(started,1);
 assert.equal(classes.has('rise-gesture-active'),true);
 doc.dispatchEvent(new Event('visibilitychange'));
 assert.equal(cancelled,1);
 assert.equal(classes.has('rise-gesture-active'),false);
 cleanup();
});

test('phone bottom-card long press tolerates <=10px thumb wobble, cancels on scroll swipe, never blocks touchstart, and does not auto-scroll down',async()=>{
 const win=new EventTarget();
 const doc=new EventTarget() as EventTarget & {defaultView:EventTarget};
 doc.defaultView=win;
 const makeEl=()=>{
  const classes=new Set<string>();
  return Object.assign(new EventTarget(),{
   ownerDocument:doc,isConnected:true,
   classList:{add:(c:string)=>classes.add(c),remove:(...c:string[])=>c.forEach(x=>classes.delete(x)),has:(c:string)=>classes.has(c)}
  }) as unknown as HTMLElement;
 };

 // 1) <=10px thumb wobble still activates; touchstart is not prevented; once active touchmove prevents scroll
 {
  const el=makeEl();
  let started=0,startPrevented=false,movePrevented=false;
  const cleanup=holdGesture(el,{
   mouse:true,mouseHold:false,holdMs:25,captureTouch:false,canStart:()=>true,
   start:()=>{started++;},move:()=>{},end:()=>{},cancel:()=>{}
  });
  el.dispatchEvent(Object.assign(new Event('touchstart',{cancelable:true}),{touches:[{clientX:100,clientY:400}],preventDefault:()=>{startPrevented=true;}}));
  assert.equal(startPrevented,false);
  win.dispatchEvent(Object.assign(new Event('touchmove',{cancelable:true}),{touches:[{clientX:105,clientY:406}],preventDefault:()=>{movePrevented=true;}}));
  assert.equal(movePrevented,false);
  await new Promise(r=>setTimeout(r,45));
  assert.equal(started,1);
  win.dispatchEvent(Object.assign(new Event('touchmove',{cancelable:true}),{touches:[{clientX:105,clientY:360}],preventDefault:()=>{movePrevented=true;}}));
  assert.equal(movePrevented,true);
  cleanup();
 }

 // 2) Real >10px vertical scroll swipe cancels hold before activation
 {
  const el=makeEl();
  let started=0;
  const cleanup=holdGesture(el,{
   mouse:true,mouseHold:false,holdMs:25,captureTouch:false,canStart:()=>true,
   start:()=>{started++;},move:()=>{},end:()=>{},cancel:()=>{}
  });
  el.dispatchEvent(Object.assign(new Event('touchstart',{cancelable:true}),{touches:[{clientX:100,clientY:400}],preventDefault:()=>{}}));
  win.dispatchEvent(Object.assign(new Event('touchmove',{cancelable:true}),{touches:[{clientX:100,clientY:385}],preventDefault:()=>{}}));
  await new Promise(r=>setTimeout(r,45));
  assert.equal(started,0);
  cleanup();
 }

 // 3) DragAutoScroll holding a bottom-most card never auto-scrolls downward against upward drags
 {
  const scroll=new DragAutoScroll({x:100,y:175});
  for(const now of [0,300,600,1000])assert.equal(scroll.step({x:100,y:175},0,180,now),0);
  assert.equal(scroll.step({x:100,y:165},0,180,1400),0);
 }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { ImagePicker } from '../src/workspace/image-picker';
class NativeInput extends EventTarget {
  type='';accept='';multiple=false;hidden=false;files:File[]=[];connected=false;clicked=false;value='content://native/image';
  setAttribute(){}click(){this.clicked=true;}remove(){this.connected=false;}
}
function fixture(){const input=new NativeInput();const doc={createElement:()=>input,body:{appendChild:()=>{input.connected=true;}}} as unknown as Document;return {input,doc};}
test('native image picker retains input/selection until asynchronous image reads and insertion finish',async()=>{
  const {input,doc}=fixture(),file=new File(['image'],'image.png',{type:'image/png'});input.files=[file];let finish!:()=>void,closed=0;
  const pending=new Promise<void>(resolve=>{finish=resolve;});
  const picker=new ImagePicker(doc,async files=>{assert.equal(files[0],file);await pending;assert.equal(input.connected,true);assert.equal(input.value,'content://native/image');},()=>closed++,error=>assert.fail(String(error)));
  picker.open();assert.equal(input.clicked,true);input.dispatchEvent(new Event('change'));await Promise.resolve();assert.equal(input.connected,true);assert.equal(closed,0);
  finish();await pending;await Promise.resolve();assert.equal(input.connected,false);assert.equal(closed,1);picker.close();assert.equal(closed,1);
});
test('cancel and failed reads dispose their native input without delivering a stale selection',async()=>{
  const cancelled=fixture();let calls=0,closed=0;
  const picker=new ImagePicker(cancelled.doc,async()=>{calls++;},()=>closed++,()=>{});picker.open();cancelled.input.dispatchEvent(new Event('cancel'));assert.equal(cancelled.input.connected,false);assert.equal(closed,1);assert.equal(calls,0);
  const failure=fixture(),errors:unknown[]=[];const other=new ImagePicker(failure.doc,async()=>{throw new Error('Read failed');},()=>closed++,error=>errors.push(error));other.open();failure.input.dispatchEvent(new Event('change'));await Promise.resolve();await Promise.resolve();assert.equal(errors.length,1);assert.equal(failure.input.connected,false);assert.equal(closed,2);
});

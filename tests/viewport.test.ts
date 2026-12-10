import {test} from 'node:test';
import assert from 'node:assert/strict';
import {horizontalInsets,keyboardInset} from '../src/viewport';
test('a dismissed native keyboard restores navigation clearance despite subpixel viewport residue',()=>{
 assert.equal(keyboardInset(851.2727279663,851.2727050781),0);
 assert.equal(keyboardInset(393.1,393),0);
 assert.equal(keyboardInset(393,397),0);
});
test('a real visual-viewport keyboard overlap remains reserved',()=>{
 assert.equal(keyboardInset(851.27,602.91),248);
 assert.equal(keyboardInset(851,851),0);
});
test('Android landscape reserves its right system navigation strip without doubling the host left inset',()=>{
 assert.deepEqual(horizontalInsets({left:49.454547882,right:851.272724152},851,49.454544,48),{left:0,right:48});
});
test('already inset or interior panes need no extra side clearance',()=>{
 assert.deepEqual(horizontalInsets({left:49.454544,right:803},851,49.454544,48),{left:0,right:0});
 assert.deepEqual(horizontalInsets({left:200,right:700},851,49.454544,48),{left:0,right:0});
});
test('full-bleed panes reserve both safe edges and zero-inset portrait panes stay unchanged',()=>{
 assert.deepEqual(horizontalInsets({left:0,right:851},851,49.454544,48),{left:49,right:48});
 assert.deepEqual(horizontalInsets({left:0,right:393},393,0,0),{left:0,right:0});
});

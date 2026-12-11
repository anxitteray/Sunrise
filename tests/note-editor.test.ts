import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeFormats,
  applyHeading,
  applyList,
  clearFormatting,
  handleBackspaceListPrefix,
  handleEnterListContinuation,
  parseLiveLine,
  toggleInline
} from '../src/workspace/note-editor';
import { wrapCanvasText } from '../src/workspace/tasks-capture';

test('applyHeading toggles H1, H2, and Normal text cleanly while preserving text',()=>{
  const h1=applyHeading('Hello world',0,0,1);
  assert.equal(h1.doc,'# Hello world');
  const h2=applyHeading(h1.doc,h1.from,h1.to,2);
  assert.equal(h2.doc,'## Hello world');
  const toggleOff=applyHeading(h2.doc,h2.from,h2.to,2);
  assert.equal(toggleOff.doc,'Hello world');
  const normalFromBullet=applyHeading('- Buy milk',2,2,0);
  assert.equal(normalFromBullet.doc,'Buy milk');
});

test('applyList toggles bullets and checkboxes and converts cleanly between them',()=>{
  const b=applyList('Task one',0,0,'bullet');
  assert.equal(b.doc,'- Task one');
  const cb=applyList(b.doc,b.from,b.to,'checkbox');
  assert.equal(cb.doc,'- [ ] Task one');
  const off=applyList(cb.doc,cb.from,cb.to,'checkbox');
  assert.equal(off.doc,'Task one');
});

test('toggleInline wraps and unwraps bold, italic, underline (<u>), and strikethrough',()=>{
  const bold=toggleInline('hello world',6,11,'**','**');
  assert.equal(bold.doc,'hello **world**');
  assert.equal(toggleInline(bold.doc,bold.from,bold.to,'**','**').doc,'hello world');

  const italic=toggleInline('hello world',6,11,'*','*');
  assert.equal(italic.doc,'hello *world*');
  assert.equal(toggleInline(italic.doc,italic.from,italic.to,'*','*').doc,'hello world');

  const under=toggleInline('hello world',6,11,'<u>','</u>');
  assert.equal(under.doc,'hello <u>world</u>');
  assert.equal(toggleInline(under.doc,under.from,under.to,'<u>','</u>').doc,'hello world');

  const strike=toggleInline('hello world',6,11,'~~','~~');
  assert.equal(strike.doc,'hello ~~world~~');
  assert.equal(toggleInline(strike.doc,strike.from,strike.to,'~~','~~').doc,'hello world');
});

test('clearFormatting removes heading, list, and inline syntax on selection or current line',()=>{
  const line='## **Bold** *it* <u>un</u> ~~st~~';
  const clearedLine=clearFormatting(line,5,5);
  assert.equal(clearedLine.doc,'Bold it un st');

  const sel='Keep **bold** and <u>under</u>';
  const clearedSel=clearFormatting(sel,5,sel.length);
  assert.equal(clearedSel.doc,'Keep bold and under');
});

test('parseLiveLine and activeFormats recognize H1, H2, bullets, checkboxes, inline formats, and leave other syntax plain',()=>{
  const h1=parseLiveLine('# **Title**');
  assert.equal(h1.block,'h1');
  assert.equal(h1.prefixLen,2);
  assert.equal(h1.inlines.length,1);
  assert.equal(h1.inlines[0].kind,'bold');

  const cb=parseLiveLine('- [x] ~~Done~~ <u>note</u>');
  assert.equal(cb.block,'checkbox');
  assert.equal(cb.checked,true);
  assert.deepEqual(cb.inlines.map(i=>i.kind),['strike','underline']);

  const starBullet=parseLiveLine('* *italic* item');
  assert.equal(starBullet.block,'bullet');
  assert.deepEqual(starBullet.inlines.map(i=>i.kind),['italic']);

  const plain=parseLiveLine('> quote and [[wikilink]] and `**code**`');
  assert.equal(plain.block,null);
  assert.equal(plain.inlines.length,0);

  const fmt=activeFormats('## **Bold** text',6,9);
  assert.equal(fmt.h2,true);
  assert.equal(fmt.normal,false);
  assert.equal(fmt.bold,true);
  assert.equal(fmt.italic,false);
});

test('handleEnterListContinuation continues bullets/checkboxes and exits empty items',()=>{
  const nextCb=handleEnterListContinuation('- [ ] Buy milk',14);
  assert.equal(nextCb?.doc,'- [ ] Buy milk\n- [ ] ');
  const exitCb=handleEnterListContinuation('- [ ] ',6);
  assert.equal(exitCb?.doc,'');

  const nextBullet=handleEnterListContinuation('* First',7);
  assert.equal(nextBullet?.doc,'* First\n* ');
  const exitBullet=handleEnterListContinuation('- ',2);
  assert.equal(exitBullet?.doc,'');
});

test('handleBackspaceListPrefix removes bullet, checkbox, and heading prefixes on a single backspace',()=>{
  assert.equal(handleBackspaceListPrefix('* ',2)?.doc,'');
  assert.equal(handleBackspaceListPrefix('- item',2)?.doc,'item');
  assert.equal(handleBackspaceListPrefix('- [ ] task',6)?.doc,'task');
  assert.equal(handleBackspaceListPrefix('## Heading',3)?.doc,'Heading');
  assert.equal(handleBackspaceListPrefix('* item',4),null);
});

test('wrapCanvasText wraps English and CJK lines within maxWidth for long board capture',()=>{
  const measure=(s:string)=>[...s].length*10;
  assert.deepEqual(wrapCanvasText(measure,'Buy milk and eggs today',100),['Buy milk','and eggs','today']);
  assert.deepEqual(wrapCanvasText(measure,'今晚買牛奶同麵包返屋企',50),['今晚買牛奶','同麵包返屋','企']);
});

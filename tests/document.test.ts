import test from 'node:test';
import assert from 'node:assert/strict';
import { splitEventDocument, eventBody, eventYaml } from '../src/document';
import { CalendarEvent, mergeEventChanges } from '../src/model';
const base:CalendarEvent={id:'a',title:'[ ] Task',date:'2026-11-27',start:'09:00',end:'10:00',allDay:false,calendar:'personal',location:'',notes:'    code\n\nlast line  \n'};
test('metadata-only saves preserve body bytes, indentation, trailing spaces and CRLF',()=>{
  for(const body of ['\n    code\n\nlast line  \n','    code\n','\r\n    code\r\n\r\nend  \r\n','\n\n\n','']){
    const content=`---\ntype: rise-event\n---\n${body}`;
    const parsed=splitEventDocument(content)!;
    assert.equal(eventBody(content,parsed.notes),body);
    assert.equal(parsed.body,body);
  }
});
test('edited body retains user-supplied leading indentation and trailing whitespace',()=>{
  assert.equal(eventBody(undefined,base.notes),'\n'+base.notes);
  const content='---\ntype: rise-event\n---\n\nold';
  assert.equal(eventBody(content,base.notes),'\n'+base.notes);
});
test('a location edit merges an agent’s newer title, task check state and full notes',()=>{
  const draft={...base,location:'Home'};
  const latest={...base,title:'[x] Agent renamed this',notes:'    code\n\nAgent added this.  \n'};
  const merged=mergeEventChanges(base,draft,latest);
  assert.equal(merged.location,'Home');assert.equal(merged.title,latest.title);assert.equal(merged.notes,latest.notes);
});
test('conflicting edits to one field fail instead of silently overwriting either copy',()=>{
  assert.throws(()=>mergeEventChanges(base,{...base,title:'My edit'},{...base,title:'Agent edit'}),/title changed/);
  assert.throws(()=>mergeEventChanges(base,{...base,notes:'My notes'},{...base,notes:'Agent notes'}),/notes changed/);
  assert.throws(()=>mergeEventChanges(base,base,{...base,id:'another'}),/ID changed/);
  assert.equal(mergeEventChanges(base,{...base,title:'[x] Task'},{...base,title:'[x] Task'}).title,'[x] Task');
});
test('all known strings are quoted to prevent YAML 1.1 timestamp and base-60 coercion',()=>{
  const yaml=eventYaml({...base,title:'[ ] Quote "this"\nand that'},'gcal_event_id: external-123\ntags:\n  - agent');
  assert.match(yaml,/date: "2026-11-27"/);assert.match(yaml,/start: "09:00"/);assert.match(yaml,/end: "10:00"/);
  assert.match(yaml,/title: "\[ \] Quote \\"this\\"\\nand that"/);assert.match(yaml,/gcal_event_id: external-123/);
  assert.ok(!yaml.includes('source:'));assert.ok(!yaml.includes('notes:'));
});

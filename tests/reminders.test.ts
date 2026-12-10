import test from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarEvent } from '../src/model';
import { localInstant, prepareReminder, reminderYaml } from '../src/reminders';
import { matchesNote, noteTags } from '../src/workspace/note-search';
const event=(extra:Partial<CalendarEvent>={}):CalendarEvent=>({id:'reminder-test',title:'A meeting',date:'2026-12-01',start:'10:00',end:'11:00',allDay:false,calendar:'work',location:'',notes:'',remind:true,remindTimezone:'Asia/Hong_Kong',...extra});
test('timed reminders store an absolute offset timestamp and recalculate on a time/date edit',()=>{
  const first=prepareReminder(event({remindBefore:15}));assert.equal(first.remindAt,'2026-12-01T09:45:00+08:00');
  assert.equal(prepareReminder({...first,start:'11:00',date:'2026-12-02'}).remindAt,'2026-12-02T10:45:00+08:00');
});
test('all-day reminders use the configured local time, snapshot it, and ignore timed lead minutes',()=>{
  const value=prepareReminder(event({allDay:true,remindBefore:60}),{time:'09:00',timezone:'UTC'});assert.equal(value.remindAt,'2026-12-01T09:00:00+08:00');assert.equal(value.remindTime,'09:00');
  assert.equal(prepareReminder(value,{time:'08:00',timezone:'UTC'}).remindAt,value.remindAt);
});
test('lead times cross midnight and daylight-saving boundaries as elapsed minutes',()=>{
  assert.equal(prepareReminder(event({start:'00:10',remindBefore:30})).remindAt,'2026-11-30T23:40:00+08:00');
  assert.equal(prepareReminder(event({date:'2027-03-14',start:'03:15',remindBefore:30,remindTimezone:'America/New_York'})).remindAt,'2027-03-14T01:45:00-05:00');
});
test('DST gaps reject a nonexistent time; repeated fall-back hour picks the earlier occurrence',()=>{
  assert.throws(()=>localInstant('2027-03-14T02:30','America/New_York'),/does not exist/);
  assert.equal(localInstant('2026-11-01T01:30','America/New_York').toISOString(),'2026-11-01T05:30:00.000Z');
});
test('custom reminders allow undated tasks without assigning them a calendar date',()=>{
  const value=prepareReminder(event({title:'[ ] Read',date:'',remindMode:'custom',remindAt:'2026-12-01T09:00:00+08:00'}));assert.equal(value.date,'');assert.equal(value.remindAt,'2026-12-01T09:00:00+08:00');
  assert.throws(()=>prepareReminder(event({date:''})),/Add a task date/);
});
test('invalid zones, floating custom timestamps and lead times cannot silently schedule the wrong instant',()=>{
  assert.throws(()=>prepareReminder(event({remindTimezone:'Not/AZone'})),/valid reminder time zone/);
  assert.throws(()=>prepareReminder(event({remindBefore:-1})),/lead time/);
  assert.throws(()=>prepareReminder(event({remindMode:'custom',remindAt:'2026-12-01T09:00'})),/custom reminder/);
});
test('disabling clears the actionable timestamp, while ordinary old files gain no reminder YAML',()=>{
  const value=prepareReminder(event({remind:false,remindAt:'2026-12-01T09:00:00+08:00'}));assert.equal(value.remindAt,undefined);assert.equal(reminderYaml(value).remind,false);assert.equal('remind_at' in reminderYaml(value),false);
  assert.deepEqual(reminderYaml(event({remind:undefined})),{});
});
test('Obsidian inline/frontmatter tags support exact and nested matching, without prefix false positives',()=>{
  const note={title:'A meeting',body:'Unrelated plain text',tags:noteTags([{tag:'#work/meeting'}],['reading','work/meeting'])};
  assert.deepEqual(note.tags,['#work/meeting','#reading']);assert.ok(matchesNote(note,'#work meeting'));assert.ok(matchesNote(note,'#work/meeting'));assert.ok(matchesNote(note,'#reading'));
  assert.equal(matchesNote(note,'#wor'),false);assert.equal(matchesNote(note,'#work/meeting/sub'),false);assert.equal(matchesNote({...note,tags:[]},'#work'),false);
});

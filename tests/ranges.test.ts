import test from 'node:test';
import assert from 'node:assert/strict';
import { CalendarEvent, dayDistance, daySegment, eventEndDate, eventError, eventFileName, mergeEventChanges, moveToDate, occursOn, timedMove } from '../src/model';
import { eventBody, eventYaml, splitEventDocument } from '../src/document';
import { exportIcs, parseIcs } from '../src/ics';

const event=(extra:Partial<CalendarEvent>={}):CalendarEvent=>({id:'unique-id',title:'[ ] 寫好 proposal',date:'2026-12-31',start:'23:00',end:'23:45',allDay:false,calendar:'work',location:'',notes:'    code  \n\n[[Project]] #tag\n',...extra});
test('old notes remain single-day; invalid ends are rejected, overnight ends are valid',()=>{
  assert.equal(eventEndDate(event()),'2026-12-31');assert.equal(eventError(event()),null);
  assert.ok(eventError(event({end:'01:00'})));assert.equal(eventError(event({endDate:'2027-01-01',end:'01:00'})),null);
  assert.ok(eventError(event({endDate:'2026-12-30'})));assert.ok(eventError(event({endDate:'2027-02-30'})));assert.ok(eventError(event({endDate:''})));
});
test('all-day includes final day; midnight timed end does not create a phantom next-day card',()=>{
  const all=event({allDay:true,endDate:'2027-01-02'});
  assert.deepEqual(['2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03'].map(day=>occursOn(all,day)),[false,true,true,true,false]);
  const midnight=event({endDate:'2027-01-01',end:'00:00'});
  assert.equal(occursOn(midnight,'2026-12-31'),true);assert.equal(occursOn(midnight,'2027-01-01'),false);
  assert.equal(daySegment(midnight,'2027-01-01'),null);
});
test('per-day geometry clips full ranges without modifying the persisted original',()=>{
  const original=event({endDate:'2027-01-02',end:'01:00'});const copy={...original};
  assert.equal(daySegment(original,'2026-12-31')?.end,'24:00');
  assert.equal(daySegment(original,'2027-01-01')?.start,'00:00');assert.equal(daySegment(original,'2027-01-01')?.end,'24:00');
  assert.equal(daySegment(original,'2027-01-02')?.end,'01:00');assert.deepEqual(original,copy);
});
test('whole-range date moves preserve calendar-day spans over DST and the year boundary',()=>{
  assert.equal(dayDistance('2026-03-07','2026-03-09'),2);
  const original=event({date:'2026-03-07',endDate:'2026-03-09',end:'01:00'});
  const moved=moveToDate(original,'2026-12-31');assert.equal(moved.endDate,'2027-01-02');assert.equal(moved.start,'23:00');assert.equal(moved.end,'01:00');
  const timed=timedMove(original,'2026-12-31',22*60)!;assert.equal(timed.endDate,'2027-01-02');assert.equal(timed.end,'00:00');assert.equal(eventError(timed),null);
  assert.equal(timedMove(event({start:'22:00',end:'23:00'}),'2027-01-01',23*60+30),null);
});
test('end date edits merge with external notes but conflict rather than overwriting another date edit',()=>{
  const base=event(),draft={...base,endDate:'2027-01-01',end:'01:00'},latest={...base,notes:base.notes+'Agent wrote this.\n'};
  const merged=mergeEventChanges(base,draft,latest);assert.equal(merged.endDate,draft.endDate);assert.equal(merged.notes,latest.notes);
  assert.throws(()=>mergeEventChanges(base,draft,{...base,endDate:'2027-01-02'}),/endDate changed/);
  assert.match(eventYaml(draft),/endDate: "2027-01-01"/);assert.ok(!eventYaml(base).includes('endDate:'));
  const doc='---\ntype: rise-event\n---\n\r\n    code\r\n\r\n[[Project]] #tag  \r\n';
  assert.equal(eventBody(doc,splitEventDocument(doc)!.notes),splitEventDocument(doc)!.body);
});
test('new names contain date, searchable title and ID without unsafe paths or excessive UTF-8 bytes',()=>{
  assert.equal(eventFileName(event()),'2026-12-31 寫好 proposal unique-id.md');
  const name=eventFileName(event({title:'[x] ../a\\b:c?*<>|[#^] '.repeat(100),id:'../malicious/id'}));
  assert.ok(!/[<>:"/\\|?*\[\]#^]/.test(name));assert.ok(new TextEncoder().encode(name).length<=255);assert.ok(name.endsWith('malicious id.md'));
  assert.ok(new TextEncoder().encode(eventFileName(event({title:'筆記'.repeat(200),id:'識別'.repeat(200)}))).length<=255);
});
test('multi-day and overnight ICS round-trip their local date/time bounds and Markdown',()=>{
  for(const item of [event({endDate:'2027-01-02',end:'01:00'}),event({allDay:true,endDate:'2027-01-02'}),event({endDate:'2027-01-01',end:'00:00'})]){
    const text=exportIcs([item]);const result=parseIcs(text,'destination');assert.deepEqual(result.warnings,[]);assert.equal(result.events.length,1);
    const loaded=result.events[0];for(const key of ['date','endDate','allDay','notes'] as const)assert.equal(loaded[key],item[key]);
    if(!item.allDay){assert.equal(loaded.start,item.start);assert.equal(loaded.end,item.end);}else assert.match(text,/DTEND;VALUE=DATE:20270103/);
  }
});


test('recurring iCloud events occur on later recurrence dates but stay read-only',()=>{
  const recurring:CalendarEvent={id:'r',title:'Repeat',date:'2026-12-07',start:'09:00',end:'10:00',allDay:false,calendar:'work',location:'',notes:'',recurrence:'FREQ=WEEKLY;COUNT=3',readOnly:true};
  assert.deepEqual(['2026-12-06','2026-12-07','2026-12-14','2026-12-21','2026-12-28'].map(day=>occursOn(recurring,day)),[false,true,true,true,false]);
});

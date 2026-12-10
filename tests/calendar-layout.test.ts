import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarOrder, calendarVisible, dateSpans, dateBandEvent, reorderCalendars } from '../src/calendar-layout';
import { CalendarEvent, CALENDARS, layoutEvents, readableLayout } from '../src/model';

const event=(values:Partial<CalendarEvent>={}):CalendarEvent=>({id:'one',title:'Trip',date:'2026-12-01',endDate:'2026-12-05',start:'09:00',end:'10:00',allDay:true,calendar:'personal',location:'',notes:'[[Unchanged note]]',...values});
const days=['2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-05','2026-12-06','2026-12-07'];
const compare=calendarOrder(CALENDARS);

test('only all-day and 24h-plus events use the top date band; shorter overnight events stay in the time grid',()=>{
  assert.equal(dateBandEvent(event()),true);
  assert.equal(dateBandEvent(event({allDay:false,date:'2026-11-28',endDate:'2026-11-30',start:'10:00',end:'12:00'})),true);
  assert.equal(dateBandEvent(event({allDay:false,endDate:'2026-12-02',start:'10:00',end:'10:00'})),true);
  assert.equal(dateBandEvent(event({allDay:false,endDate:'2026-12-02',start:'10:00',end:'09:59'})),false);
  assert.equal(dateBandEvent(event({allDay:false,endDate:'2026-12-02',start:'22:00',end:'02:00'})),false);
  assert.equal(dateBandEvent(event({allDay:false,endDate:undefined})),false);
});

test('a five-day event is one continuous rectangle, clipped at either view boundary without changing its source',()=>{
  const original=event({path:'Sunrise/Personal/trip.md',source:'original Markdown'}),before=structuredClone(original);
  const full=dateSpans([original],days,compare);assert.equal(full.length,1);assert.equal(full[0].event,original);
  assert.deepEqual({...full[0],event:undefined},{event:undefined,start:0,end:4,row:0,before:false,after:false});
  const middle=dateSpans([original],days.slice(1,4),compare)[0];assert.deepEqual([middle.start,middle.end,middle.before,middle.after],[0,2,true,true]);
  assert.deepEqual(original,before);
});
test('month week splits preserve continuation arrows and midnight end exclusivity',()=>{
  const original=event({date:'2026-11-29',endDate:'2026-12-03'});
  assert.deepEqual(dateSpans([original],['2026-11-29','2026-11-30'],compare).map(s=>[s.start,s.end,s.before,s.after]),[[0,1,false,true]]);
  assert.deepEqual(dateSpans([original],days,compare).map(s=>[s.start,s.end,s.before,s.after]),[[0,2,true,false]]);
  const overnight=event({allDay:false,endDate:'2026-12-03',end:'00:00'});
  assert.deepEqual(dateSpans([overnight],days,compare).map(s=>[s.start,s.end,s.after]),[[0,1,false]]);
  assert.equal(dateSpans([overnight],days.slice(2),compare).length,0);
});
test('overlapping span rectangles reserve rows across every covered day; adjacent rectangles reuse a row',()=>{
  const one=event({id:'a'}),two=event({id:'b',date:'2026-12-03',endDate:'2026-12-06'}),adjacent=event({id:'c',date:'2026-12-06',endDate:'2026-12-07'});
  const spans=dateSpans([one,two,adjacent],days,compare);assert.deepEqual(spans.map(s=>[s.event.id,s.row]),[['a',0],['b',1],['c',0]]);
  assert.equal(dateSpans([],days,compare).length,0);
});
test('Tasks-only, events-only and all-hidden use disjoint buckets, including completed tasks in hidden calendars',()=>{
  const normal=event(),task=event({title:'[ ] Read'}),done=event({title:'[x] Read',calendar:'work'}),none=new Set<string>();
  assert.equal(calendarVisible(normal,none,true),false);assert.equal(calendarVisible(task,none,true),true);assert.equal(calendarVisible(done,none,true),true);
  assert.equal(calendarVisible(task,new Set(['personal']),false),false);assert.equal(calendarVisible(normal,new Set(['personal']),false),true);
  assert.equal(calendarVisible(normal,none,false),false);assert.equal(calendarVisible(done,none,false),false);
});
test('calendar reorder preserves IDs, folders and colours, and its event priority applies before start times',()=>{
  const original=structuredClone(CALENDARS),target=reorderCalendars(original,original[1].id,original[0].id);
  assert.deepEqual(target,[original[1],original[0],...original.slice(2)]);assert.deepEqual(original,CALENDARS);
  assert.deepEqual(reorderCalendars(target,target[0].id,target[1].id,true),original);
  assert.deepEqual(reorderCalendars(original,'missing',original[0].id),original);
  const high=event({id:'high',calendar:target[0].id,start:'14:00'}),low=event({id:'low',calendar:target[1].id,start:'08:00'});
  assert.deepEqual([low,high].sort(calendarOrder(target)).map(e=>e.id),['high','low']);
  assert.deepEqual(dateSpans([low,high],days,calendarOrder(target)).map(s=>[s.event.id,s.row]),[['high',0],['low',1]]);
});
test('a later higher-priority overlapping event takes the first lane while non-overlaps keep full width',()=>{
  const low=event({id:'low',calendar:CALENDARS[1].id,allDay:false,start:'08:00',end:'11:00',endDate:undefined});
  const high=event({id:'high',calendar:CALENDARS[0].id,allDay:false,start:'09:00',end:'10:00',endDate:undefined});
  const later=event({id:'later',allDay:false,start:'15:00',end:'16:00',endDate:undefined});
  const layout=layoutEvents([low,high,later],compare);
  assert.deepEqual(layout.map(s=>[s.event.id,s.lane,s.lanes]),[['low',1,2],['high',0,2],['later',0,1]]);
  const crowded=readableLayout([low,high,event({...low,id:'extra',calendar:CALENDARS[2].id})],2,compare);
  assert.equal(crowded.visible.some(s=>s.event.id==='high'),true);assert.equal(crowded.overflow.length,1);
});

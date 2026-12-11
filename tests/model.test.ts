import test from 'node:test';
import assert from 'node:assert/strict';
import { CalendarEvent, taskTitle, toggleTitle, isTaskDone, toggleEventTask, weekStart, dateKey, localDate, addDays, shiftMonths, monthDays, layoutEvents, eventError, timedMove, readableLayout } from '../src/model';
import { eventYaml } from '../src/document';
import { iCloudEventHash } from '../src/icloud-core';

const event=(id:string,start='09:00',end='10:00'):CalendarEvent=>({id,title:'A meeting',date:'2026-11-27',start,end,allDay:false,calendar:'work',location:'',notes:''});
test('the literal [ ] prefix becomes a task and completion round-trips without losing its title',()=>{
  const title='[ ] 寫好 proposal [draft]';
  assert.deepEqual(taskTitle(title),{task:true,done:false,label:'寫好 proposal [draft]'});
  assert.equal(toggleTitle(title),'[x] 寫好 proposal [draft]');
  assert.equal(toggleTitle(toggleTitle(title)),title);
  assert.equal(taskTitle('[X] Done').done,true);
  assert.equal(taskTitle('[] Legacy Rise task').task,true);
  for(const regular of ['Meeting [ ] notes','[ ]missing space','[abc] Notes','Plain meeting']) assert.equal(taskTitle(regular).task,false);
  assert.equal(toggleTitle('Plain meeting'),'Plain meeting');
});
test('date arithmetic uses local calendar days and handles year and week boundaries',()=>{
  assert.equal(dateKey(weekStart(localDate('2027-01-03'))),'2026-12-28');
  assert.equal(dateKey(weekStart(localDate('2027-01-03'),false)),'2027-01-03');
  assert.equal(dateKey(weekStart(localDate('2026-11-23'))),'2026-11-23');
  assert.equal(dateKey(addDays(localDate('2026-03-07'),2)),'2026-03-09');
});
test('month navigation clamps end dates across short months, leap years and year changes',()=>{
  assert.equal(dateKey(shiftMonths(localDate('2027-01-31'),1)),'2027-02-28');
  assert.equal(dateKey(shiftMonths(localDate('2028-01-31'),1)),'2028-02-29');
  assert.equal(dateKey(shiftMonths(localDate('2026-12-15'),1)),'2027-01-15');
  assert.equal(dateKey(shiftMonths(localDate('2027-01-15'),-1)),'2026-12-15');
});
test('rescheduling preserves duration and refuses a midnight overflow rather than shortening',()=>{
  const item=event('night','14:00','16:00');
  assert.equal(timedMove(item,'2026-11-28',22*60+30),null);
  const moved=timedMove(item,'2026-11-28',21*60+45)!;
  assert.equal(moved.start,'21:45');assert.equal(moved.end,'23:45');assert.equal(moved.date,'2026-11-28');
});
test('forty overlapping events have readable overflow access without hiding disconnected events',()=>{
  const crowded=Array.from({length:40},(_,i)=>event('overlap-'+i,'14:00','16:00'));
  const result=readableLayout([...crowded,event('later','18:00','19:00')],3);
  assert.equal(result.overflow.length,1);assert.equal(result.overflow[0].events.length,38);
  assert.equal(result.overflow[0].start,14*60);assert.equal(result.overflow[0].end,16*60);
  assert.equal(result.visible.length,3);assert.equal(result.visible.find(item=>item.event.id==='later')?.lanes,1);
  const ids=[...result.visible.map(item=>item.event.id),...result.overflow.flatMap(group=>group.events.map(item=>item.id))];
  assert.equal(new Set(ids).size,41);assert.equal(ids.length,41);
});
test('month grids include every day once, whole weeks, and the correct week-start convention',()=>{
  for(const key of ['2026-11-27','2027-02-15','2028-02-15','2026-08-31']) for(const monday of [true,false]){
    const anchor=localDate(key),days=monthDays(anchor,monday);
    assert.equal(days.length%7,0);assert.ok(days.length>=28&&days.length<=42);
    assert.equal(days[0].getDay(),monday?1:0);
    const month=days.filter(d=>d.getMonth()===anchor.getMonth());
    assert.equal(month.length,new Date(anchor.getFullYear(),anchor.getMonth()+1,0).getDate());
    assert.equal(month[0].getDate(),1);assert.equal(new Set(days.map(dateKey)).size,days.length);
  }
});
test('overlapping events get distinct lanes, adjacent and disconnected events regain full width',()=>{
  const items=layoutEvents([event('c','12:00','13:00'),event('b','09:30','10:30'),event('a','09:00','10:00'),event('d','13:00','14:00')]);
  const a=items.find(e=>e.event.id==='a')!,b=items.find(e=>e.event.id==='b')!;
  assert.notEqual(a.lane,b.lane);assert.equal(a.lanes,2);assert.equal(b.lanes,2);
  assert.equal(items.find(e=>e.event.id==='c')!.lanes,1);assert.equal(items.find(e=>e.event.id==='d')!.lanes,1);
});
test('connected overlap chains reserve lanes only for their own group',()=>{
  const items=layoutEvents([event('a','09:00','12:00'),event('b','09:30','10:30'),event('c','10:00','11:00'),event('d','11:00','13:00'),event('e','14:00','15:00')]);
  assert.ok(items.slice(0,4).every(e=>e.lanes===3));assert.equal(items[4].lanes,1);
});
test('invalid dates, blank task titles, and backwards time ranges cannot be saved',()=>{
  assert.equal(eventError(event('ok')),null);
  assert.ok(eventError({...event('x'),title:'[ ] '}));
  assert.ok(eventError({...event('x'),date:'2026-02-30'}));
  assert.ok(eventError(event('x','10:00','09:00')));
  assert.ok(eventError(event('x','09:00','09:00')));
  assert.ok(eventError(event('x','25:00','26:00')));
  assert.equal(eventError({...event('x','10:00','09:00'),allDay:true}),null);
});
test('ticking a Calendar Task stores completion locally without mutating event title or iCloud hash',()=>{
  const calTask:CalendarEvent={...event('cal-1'),title:'[ ] Shared family errand',icsUid:'apple-uid-123'};
  assert.equal(isTaskDone(calTask),false);
  const ticked=toggleEventTask(calTask);
  assert.equal(ticked.title,'[ ] Shared family errand');
  assert.equal(ticked.taskDone,true);
  assert.equal(isTaskDone(ticked),true);
  assert.equal(iCloudEventHash(ticked),iCloudEventHash(calTask));
  assert.match(eventYaml(ticked),/taskDone: true/);
  const unticked=toggleEventTask(ticked);
  assert.equal(unticked.title,'[ ] Shared family errand');
  assert.equal(unticked.taskDone,false);
  assert.equal(isTaskDone(unticked),false);
  const localTask:CalendarEvent={...event('local-1'),date:'',title:'[ ] Sunrise only task'};
  const localTicked=toggleEventTask(localTask);
  assert.equal(localTicked.title,'[x] Sunrise only task');
  assert.equal(isTaskDone(localTicked),true);
});

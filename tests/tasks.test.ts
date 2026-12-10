import test from 'node:test';
import assert from 'node:assert/strict';
import { CalendarEvent, eventError } from '../src/model';
import { TASKS_ID, parseTask, taskYaml, tasksFor, reorderLists } from '../src/task-model';
import { calendarVisible } from '../src/calendar-layout';
const task=(extra:Partial<CalendarEvent>={}):CalendarEvent=>({id:'t',title:'[ ] Think',date:'',start:'09:00',end:'10:00',allDay:true,calendar:TASKS_ID,list:'default',notes:'[[Linked note]]',location:'',...extra});
test('undated Tasks are valid plain Markdown records, never calendar cards',()=>{
  const value=task();assert.equal(eventError(value),null);assert.equal(calendarVisible(value,new Set(),true),false);assert.equal(calendarVisible({...value,date:'2026-12-01'},new Set(),true),true);assert.equal(calendarVisible({...value,date:'2026-12-01',archived:true},new Set(),true),false);
  const yaml=taskYaml(value);assert.match(yaml,/type: "sunrise-task"/);assert.match(yaml,/list: "default"/);assert.doesNotMatch(yaml,/calendar:|\ndate:|\[ \]/);
  const parsed=parseTask({type:'sunrise-task',id:'t',title:'Think',list:'reading',completed:true},'task.md','source','[[Linked note]]')!;assert.equal(parsed.date,'');assert.equal(parsed.title,'[x] Think');assert.equal(parsed.list,'reading');
});
test('smart views separate undated, starred, overdue, upcoming, completed and archived Tasks',()=>{
  const items=[task({id:'undated'}),task({id:'star',starred:true}),task({id:'due',date:'2026-11-30'}),task({id:'late',date:'2026-11-29'}),task({id:'future',date:'2026-12-01'}),task({id:'done',title:'[x] Done'}),task({id:'archive',archived:true}),task({id:'reserved',list:'today'})];
  const ids=(filter:string)=>tasksFor(items,filter,'2026-11-30').map(item=>item.id).sort();
  assert.deepEqual(ids('starred'),['star']);assert.deepEqual(ids('today'),['due','late']);assert.deepEqual(ids('upcoming'),['future']);assert.deepEqual(ids('completed'),['done']);assert.deepEqual(ids('archive'),['archive']);assert.deepEqual(ids('list:today'),['reserved']);assert.ok(ids('all').includes('undated'));
});
test('list reorder preserves records and permits before/after without mutating the source',()=>{
  const lists=[{id:'a',name:'A'},{id:'b',name:'B'},{id:'c',name:'C'}];assert.deepEqual(reorderLists(lists,'c','a').map(item=>item.id),['c','a','b']);assert.deepEqual(reorderLists(lists,'a','c',true).map(item=>item.id),['b','c','a']);assert.deepEqual(lists.map(item=>item.id),['a','b','c']);assert.deepEqual(reorderLists(lists,'missing','b'),lists);
});
test('calendar filter (cal:<id>) isolates active [ ] tasks from an Apple calendar without pulling regular events',()=>{
  const appleCalId='icloud-apple-agenda';
  const items:CalendarEvent[]=[
    task({id:'agenda-task',title:'[ ] Call dentist',date:'2026-12-09',calendar:appleCalId,list:'default'}),
    task({id:'agenda-done',title:'[x] Paid bill',date:'2026-12-09',calendar:appleCalId,list:'default'}),
    task({id:'agenda-archived',title:'[ ] Old item',date:'2026-12-09',calendar:appleCalId,list:'default',archived:true}),
    {id:'agenda-event',title:'Team standup',date:'2026-12-09',start:'10:00',end:'10:30',allDay:false,calendar:appleCalId,notes:'',location:''},
    task({id:'other-cal-task',title:'[ ] Buy milk',date:'2026-12-09',calendar:'personal',list:'default'})
  ];
  assert.deepEqual(tasksFor(items,'cal:'+appleCalId,'2026-12-09').map(i=>i.id),['agenda-task']);
  assert.deepEqual(tasksFor(items,'all','2026-12-09').map(i=>i.id).sort(),['agenda-task','other-cal-task']);
  assert.deepEqual(tasksFor(items,'cal:personal','2026-12-09').map(i=>i.id),['other-cal-task']);
});

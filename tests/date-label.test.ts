import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dateLabel} from '../src/date-label';

test('cached display labels preserve the local civil day near midnight and a year boundary',()=>{
  const day=new Date(2025,0,1,0,15),before=day.getTime();
  assert.equal(dateLabel(day,{dateStyle:'full'}),'Wednesday, January 1, 2025');
  assert.equal(dateLabel(new Date(2024,11,31,23,45),{month:'short',day:'numeric'}),'Dec 31');
  assert.equal(day.getTime(),before);
});
test('reused formatters keep local calendar labels across DST, short/long headings and early years',()=>{
  for(const hour of [0,12,23])assert.equal(dateLabel(new Date(2026,2,8,hour,30),{weekday:'short',month:'short',day:'numeric'}),'Sun, Mar 8');
  const day=new Date(2026,10,29,23,45);
  assert.equal(dateLabel(day,{month:'short'}),'Nov');assert.equal(dateLabel(day,{month:'long',year:'numeric'}),'November 2026');
  const early=new Date(0);early.setFullYear(42,0,1);assert.equal(dateLabel(early,{year:'numeric'}),'42');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { editDistance, fuzzyTextMatch, searchDocuments, tokenMatch } from '../src/search-core';
import type { SearchDocument } from '../src/search-core';

const docs:SearchDocument[]=[
  {kind:'note',id:'n1',path:'Sunrise/Notes/braindump.md',title:'braindump',body:'loose notes'},
  {kind:'event',id:'e1',path:'Sunrise/Events/Personal/a.md',title:'Brainstorm launch',body:'party'},
  {kind:'task',id:'t1',path:'Sunrise/Tasks/My tasks/a.md',title:'buy milk',body:'brainstorm later'},
];

test('prefix and typo-tolerant matching find braindump',()=>{
  for(const query of ['brai','brian'])assert.equal(searchDocuments(docs,query).notes[0]?.path,'Sunrise/Notes/braindump.md');
  assert.equal(editDistance('brian','brain'),1);
});

test('title matches rank above body matches and results stay grouped',()=>{
  const results=searchDocuments(docs,'brain');
  assert.equal(results.events[0]?.title,'Brainstorm launch');
  assert.equal(results.tasks[0]?.title,'buy milk');
  assert.ok((results.events[0]?.score??0)>(results.tasks[0]?.score??0));
});

test('matching ranges support bolding',()=>{
  const match=tokenMatch('brian','the braindump note');
  assert.deepEqual(match&&{start:match.start,end:match.end},{start:4,end:9});
});

test('title contains ranks above body prefix matches',()=>{
  const ranked=searchDocuments([
    {kind:'note',id:'a',path:'a',title:'abc brain',body:''},
    {kind:'note',id:'b',path:'b',title:'other',body:'brain first'},
  ],'brain');
  assert.equal(ranked.notes[0]?.id,'a');
});

test('module filters can use the same fuzzy matcher',()=>{
  assert.equal(fuzzyTextMatch('braindump','','brian'),true);
  assert.equal(fuzzyTextMatch('unrelated','','brian'),false);
  assert.equal(fuzzyTextMatch('any task','',''),true);
  assert.equal(fuzzyTextMatch('any task','','   '),true);
});

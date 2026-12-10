import test from 'node:test';
import assert from 'node:assert/strict';
import type { App } from 'obsidian';
import { CalendarEvent, CALENDARS } from '../src/model';
import { eventYaml, splitEventDocument } from '../src/document';
import { DEFAULT_TASK_LIST, TASKS_ID } from '../src/task-model';
import { loadStore, parseYaml, vaultMock } from './vault-mock';
const {EventStore}=loadStore<typeof import('../src/store')>('src/store.ts');
const {NoteStore}=loadStore<typeof import('../src/workspace/note-store')>('src/workspace/note-store.ts');
const event=(extra:Partial<CalendarEvent>={}):CalendarEvent=>({id:'event-id',title:'A meeting',date:'2026-11-30',start:'09:00',end:'10:00',allDay:false,calendar:'work',notes:'',location:'',...extra});
const document=(value:CalendarEvent,body='\r\n[[Linked note]] #existing\r\n    code  \r\n')=>'---\n'+eventYaml(value,'custom: {"nested":[1,"keep"]}')+'\n---\n'+body;
test('reminder saves recalculate dates atomically and retain external IDs, unknown YAML and exact body bytes',async()=>{
  const body='\r\n[[Linked note]] #existing\r\n    code  \r\n',value=event({remind:true,remindBefore:15,remindTimezone:'Asia/Hong_Kong'}),mock=vaultMock({'Sunrise/Events/Work/test.md':document(value,body)}),store=new EventStore(mock.app as unknown as App,'Sunrise',()=>CALENDARS);
  const file=mock.files.get('Sunrise/Events/Work/test.md')!.file,draft=store.parse(mock.read(file),file.path)!;
  mock.modify(file,mock.read(file).replace('---\n'+body,'reminder_id: "external-42"\n---\n'+body));
  await store.save({...draft,date:'2026-12-02'});let source=mock.read(file),data=parseYaml(splitEventDocument(source)!.yaml);
  assert.equal(data.remind_at,'2026-12-02T08:45:00+08:00');assert.equal(data.reminder_id,'external-42');assert.deepEqual(data.custom,{nested:[1,'keep']});assert.equal(splitEventDocument(source)!.body,body);
  await store.save({...store.parse(source,file.path)!,remind:false});source=mock.read(file);data=parseYaml(splitEventDocument(source)!.yaml);assert.equal(data.remind,false);assert.equal(data.remind_at,undefined);assert.equal(data.reminder_id,'external-42');assert.equal(splitEventDocument(source)!.body,body);
});
test('hashtag search reads cache tags but never expands Notes sources to the whole vault',async()=>{
  const mock=vaultMock({'Sunrise/Notes/in.md':'---\ntags: ["research"]\n---\n#work/meeting\n','Outside/out.md':'#work/meeting\n'});
  Object.assign(mock.app,{metadataCache:{getFileCache:()=>({tags:[{tag:'#work/meeting'}],frontmatter:{tags:['research']}})}});
  const store=new NoteStore(mock.app as unknown as App),notes=await store.list();assert.equal(notes.length,1);assert.equal(notes[0].path,'Sunrise/Notes/in.md');assert.deepEqual(notes[0].tags,['#work/meeting','#research']);
});
test('migration separates old checkbox tasks and owned Notes, preserves IDs/body/unknown YAML and is restartable',async()=>{
  const body='\r\n[[Linked note]] #existing\r\n    code  \r\n',external='---\nsunrise_note: true\nsunrise_id: "external"\n---\nExternal [[note]]\n';
  const mock=vaultMock({'Sunrise/Work/meeting.md':document(event(),body),'Sunrise/Personal/task.md':document(event({id:'task-id',title:'[x] 與 John 見面',calendar:'personal'}),body),'Sunrise Notes/old.md':'---\nsunrise_note: true\nsunrise_id: "note-id"\n---\n'+body,'Other/adopted.md':external,'Sunrise Notes/unrelated.md':'Ordinary untouched note'});
  const app=mock.app as unknown as App,store=new EventStore(app,'Sunrise',()=>CALENDARS),notes=new NoteStore(app);
  await store.migrate();await notes.migrate();
  assert.ok(mock.files.has('Sunrise/Events/Work/meeting.md'));assert.ok(mock.files.has('Sunrise/Events/My tasks/task.md'));assert.ok(mock.files.has('Sunrise/Notes/old.md'));assert.ok(mock.files.has('Sunrise Notes/unrelated.md'));assert.equal(mock.read(mock.files.get('Other/adopted.md')!.file),external);
  const taskSource=mock.read(mock.files.get('Sunrise/Events/My tasks/task.md')!.file),task=store.parse(taskSource,'Sunrise/Events/My tasks/task.md')!,data=parseYaml(splitEventDocument(taskSource)!.yaml);
  assert.equal(task.id,'task-id');assert.equal(task.title,'[x] 與 John 見面');assert.equal(task.calendar,'personal');assert.equal(task.list,'default');assert.equal(data.type,'rise-event');assert.equal(data.calendar,'personal');assert.deepEqual(data.custom,{nested:[1,'keep']});assert.equal(splitEventDocument(taskSource)!.body,body);
  const moves=mock.moves.length;await store.migrate();await notes.migrate();assert.equal(mock.moves.length,moves);assert.equal(mock.read(mock.files.get('Sunrise/Events/My tasks/task.md')!.file),taskSource);
});
test('adding/removing a task date never moves its file; list and calendar changes use FileManager rename',async()=>{
  const mock=vaultMock(),lists=[DEFAULT_TASK_LIST,{id:'reading',name:'Reading',folder:'Reading'}],store=new EventStore(mock.app as unknown as App,'Sunrise',()=>CALENDARS,()=>lists);
  const value=event({title:'[ ] Read',date:'',allDay:true,calendar:TASKS_ID,list:'default'});await store.save(value);const original=value.path!;
  assert.match(original,/^Sunrise\/Events\/My tasks\/\d{4}-\d{2}-\d{2} Read event-id\.md$/);
  let task=store.parse(value.source!,original)!;await store.save({...task,date:'2026-12-01'});assert.equal(mock.moves.length,0);task=store.parse(mock.read(mock.files.get(original)!.file),original)!;await store.save({...task,date:'',endDate:undefined});assert.equal(mock.moves.length,0);
  task=store.parse(mock.read(mock.files.get(original)!.file),original)!;const moved={...task,list:'reading'};await store.save(moved);assert.equal(moved.path,original.replace('My tasks','Reading'));assert.deepEqual(mock.moves[0],{from:original,to:moved.path});assert.equal(parseYaml(splitEventDocument(moved.source!)!.yaml).list,'Reading');assert.equal(parseYaml(splitEventDocument(moved.source!)!.yaml).calendar,TASKS_ID);
  const meeting=event({id:'another-id'});await store.save(meeting);const old=meeting.path!;await store.save({...meeting,calendar:'personal'});assert.ok(mock.moves.some(move=>move.from===old&&move.to.startsWith('Sunrise/Events/Personal/')));
});
test('task pin/check/list edits merge agent body changes, but conflicting list changes cannot overwrite either side',async()=>{
  const mock=vaultMock(),lists=[DEFAULT_TASK_LIST,{id:'b',name:'B',folder:'B'},{id:'c',name:'C',folder:'C'}],store=new EventStore(mock.app as unknown as App,'Sunrise',()=>CALENDARS,()=>lists),task=event({id:'t',title:'[ ] Read',calendar:TASKS_ID,list:'default'});
  await store.save(task);const original=task.source!,file=mock.files.get(task.path!)!.file;mock.modify(file,original.replace('---\n\n','---\n\nAgent [[link]]\r\n'));
  await store.save({...task,starred:true});const current=store.parse(mock.read(file),file.path)!;assert.equal(current.starred,true);assert.match(current.notes,/Agent \[\[link\]\]/);
  const base={...current};await store.save({...current,list:'b'});const next=mock.files.get(base.path!.replace('My tasks','B'))!.file;
  // An external agent changes the same field in place while this editor keeps its base.
  const source=mock.read(next);mock.modify(next,source.replace('list: "B"','list: "C"'));const stale=store.parse(source,next.path)!;
  await assert.rejects(()=>store.save({...stale,list:'default'}),/list changed outside/);assert.match(mock.read(next),/list: "C"/);
});
test('task YAML writes human-readable list name, reads legacy UUIDs and agent list names, and migrates UUIDs to names',async()=>{
  const uuid='e7afb6d4-8504-4eb7-beca-3b5a0d5900e1';
  const lists=[DEFAULT_TASK_LIST,{id:uuid,name:'Launch',folder:'Launch'}];
  const legacy='---\ntype: "rise-event"\nid: "t-legacy"\ntitle: "[ ] Xmas"\ndate: "2026-12-25"\nstart: "09:00"\nend: "10:00"\nallDay: true\ncalendar: "personal"\nlocation: ""\nlist: "'+uuid+'"\nstarred: true\narchived: false\norder: -3\n---\n\nKeep body\n';
  const mock=vaultMock({'Sunrise/Events/Launch/2026-12-25 Xmas t-legacy.md':legacy});
  const store=new EventStore(mock.app as unknown as App,'Sunrise',()=>CALENDARS,()=>lists);
  const before=await store.list();
  assert.equal(before[0].list,uuid);
  await store.migrate();
  const migratedSource=mock.read(mock.files.get('Sunrise/Events/Launch/2026-12-25 Xmas t-legacy.md')!.file);
  assert.equal(parseYaml(splitEventDocument(migratedSource)!.yaml).list,'Launch');
  assert.equal(splitEventDocument(migratedSource)!.notes,'Keep body\n');
  const after=await store.list();
  assert.equal(after[0].list,uuid);
});
test('automatic Notes sources do not write, hidden notes stay removed, source-off hides automatic pins, explicit adoption persists',async()=>{
  const mock=vaultMock({'Clippings/old.md':'Old note\n','Clippings/new.md':'---\ntitle: "Clipped"\ncustom: ["keep"]\n---\n![Cover](photo.png)\n','Other/manual.md':'A manually selected note'});
  let enabled=true;const options=()=>({folder:'Sunrise/Notes',extraFolders:[] as string[],clippings:enabled,clippingsFolder:'Clippings'}),store=new NoteStore(mock.app as unknown as App,options);
  let notes=await store.list();assert.deepEqual(notes.map(note=>note.path),['Clippings/new.md','Clippings/old.md']);assert.equal(mock.writes.length,0);
  await store.save({...notes[1],pinned:true});notes=await store.list();assert.equal(notes[0].path,'Clippings/old.md');assert.equal(notes[0].origin,'folder');enabled=false;assert.equal((await store.list()).length,0);enabled=true;
  const newest=(await store.list()).find(note=>note.path==='Clippings/new.md')!;await store.remove(newest);assert.ok(mock.files.has('Clippings/new.md'));assert.ok(!(await store.list()).some(note=>note.path===newest.path));
  const adopted=await store.adopt(mock.files.get('Clippings/new.md')!.file as never);assert.equal(adopted.removed,false);const id=adopted.id;enabled=false;assert.ok((await store.list()).some(note=>note.id===id));assert.equal(splitEventDocument(mock.read(mock.files.get('Clippings/new.md')!.file))!.notes,'![Cover](photo.png)\n');
  await store.remove(adopted);await store.adopt(mock.files.get('Clippings/new.md')!.file as never);assert.equal((await store.list())[0].id,id);
});
test('Notes trash refuses stale snapshots and delegates confirmed deletion to Obsidian FileManager',async()=>{
  const mock=vaultMock({'Sunrise/Notes/note.md':'A [[linked]] note\n'}),store=new NoteStore(mock.app as unknown as App),note=(await store.list())[0],file=mock.files.get(note.path!)!.file;
  mock.modify(file,'Agent change\n');await assert.rejects(()=>store.trash(note),/changed/);assert.equal(mock.trashed.length,0);await store.trash((await store.list())[0]);assert.deepEqual(mock.trashed,['Sunrise/Notes/note.md']);
});
test('undated tasks keep separate task list from default iCloud calendar, and dated tasks retain calendar and reminders',async()=>{
  const calendars=[{id:'icloud-home',name:'Home',color:'blue',folder:'Home',icloudHref:'https://caldav.icloud.com/1/calendars/home/'},...CALENDARS];
  const lists=[DEFAULT_TASK_LIST,{id:'errands',name:'Errands',folder:'Errands'}];
  const mock=vaultMock(),store=new EventStore(mock.app as unknown as App,'Sunrise',()=>calendars,()=>lists,()=>({time:'09:00',timezone:'Asia/Hong_Kong'}));
  const undated=event({id:'t-undated',title:'[ ] Buy milk',date:'',allDay:true,calendar:'icloud-home',list:'errands'});
  await store.save(undated);
  assert.match(undated.path!,/^Sunrise\/Events\/Errands\//);
  const parsedUndated=store.parse(mock.read(mock.files.get(undated.path!)!.file),undated.path!)!;
  assert.equal(parsedUndated.list,'errands');
  assert.equal(parsedUndated.calendar,'icloud-home');
  const dated={...parsedUndated,date:'2026-12-09',remind:true,remindMode:'start' as const,remindAt:'2026-12-09T09:00:00+08:00',remindTimezone:'Asia/Hong_Kong'};
  await store.save(dated);
  const parsedDated=store.parse(mock.read(mock.files.get(dated.path!)!.file),dated.path!)!;
  assert.equal(parsedDated.list,'errands');
  assert.equal(parsedDated.calendar,'icloud-home');
  assert.equal(parsedDated.remind,true);
  assert.equal(parsedDated.remindAt,'2026-12-09T09:00:00+08:00');
});
test('a native false trash result is a failure, not a successful Notes deletion',async()=>{
  const mock=vaultMock({'Sunrise/Notes/note.md':'Keep this note\n'}),store=new NoteStore(mock.app as unknown as App),note=(await store.list())[0];
  (mock.app.fileManager as unknown as {trashFile:()=>Promise<boolean>}).trashFile=async()=>false;
  await assert.rejects(()=>store.trash(note),/could not trash/);assert.equal((await store.list()).length,1);assert.ok(mock.files.has('Sunrise/Notes/note.md'));
});

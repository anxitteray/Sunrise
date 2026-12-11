import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkspaceNote, clampCoverPosition, mergeNote, noteDocument, noteError } from '../src/workspace/note-model';
import { splitEventDocument } from '../src/document';

const note=(extra:Partial<WorkspaceNote>={}):WorkspaceNote=>({id:'note-id',path:'My note.md',title:'A thought',body:'[[Other note]] #tag\r\n    code  \r\n',pinned:false,archived:false,modified:0,...extra});
test('pinning and archiving preserve Markdown body bytes, CRLF and unrelated YAML fields',()=>{
  const body='\r\n    code  \r\n\r\n[[Other note]] #tag\r\n',source='---\r\ntype: book\r\ntags: [reading]\r\n---\r\n'+body;
  const saved=noteDocument(note({body:body.slice(2),pinned:true,archived:true}),source,'type: book\ntags: [reading]\ncustom: {nested: yes}\n');
  assert.equal(splitEventDocument(saved)?.body,body);assert.ok(saved.includes('type: book\ntags: [reading]\ncustom: {nested: yes}'));
  assert.ok(saved.includes('sunrise_pinned: true'));assert.ok(saved.includes('sunrise_archived: true'));
});
test('adopting an ordinary Markdown note never trims or inserts body bytes',()=>{
  const body='  first line  \r\n\r\n[[Keep link]]\r\n';const saved=noteDocument(note({body}),body);
  assert.equal(splitEventDocument(saved)?.body,body);
});
test('note titles and IDs use quoted YAML strings, including date-like titles and line breaks',()=>{
  const saved=noteDocument(note({title:'2026-12-01\n"quoted"',id:'yes'}),undefined);
  assert.ok(saved.includes('sunrise_title: "2026-12-01\\n\\"quoted\\""'));
  assert.ok(saved.includes('sunrise_id: "yes"'));assert.ok(saved.includes('sunrise_note: true'));
});
test('a pin edit merges an external body/title edit without losing either side',()=>{
  const base=note(),draft=note({pinned:true}),latest=note({title:'Agent title',body:'New [[link]]\n',source:'new source'});
  assert.deepEqual(mergeNote(base,draft,latest),{...latest,pinned:true});assert.equal(draft.body,base.body);
});
test('concurrent edits to the same note text fail instead of overwriting an agent or the draft',()=>{
  const base=note(),draft=note({body:'My draft'}),latest=note({body:'Agent draft'});
  assert.throws(()=>mergeNote(base,draft,latest),/body changed outside Sunrise/);assert.equal(draft.body,'My draft');assert.equal(latest.body,'Agent draft');
});
test('a note may have body only or title only, but empty captures are rejected',()=>{
  assert.equal(noteError(note({title:'',body:'A thought'})),null);assert.equal(noteError(note({title:'Title',body:''})),null);
  assert.ok(noteError(note({title:'  ',body:'\n  '})));
});
test('pin timestamps are stored as namespaced metadata and survive merge conflict checks',()=>{
  const at=Date.UTC(2026,11,2,10,0,0),saved=noteDocument(note({pinned:true,pinnedAt:at}),undefined);
  assert.ok(saved.includes('sunrise_pinned_at: "2026-12-02T10:00:00.000Z"'));
  const base=note(),draft=note({pinned:true,pinnedAt:at}),latest=note({title:'Outside title'});
  assert.deepEqual(mergeNote(base,draft,latest),{...latest,pinned:true,pinnedAt:at});
});
test('cover position clamps to 0-100, persists in frontmatter without altering body, and merges cleanly',()=>{
  assert.equal(clampCoverPosition(-15),0);
  assert.equal(clampCoverPosition(142.6),100);
  assert.equal(clampCoverPosition(34.7),35);
  const body='Keep **exact** markdown.\n';
  const saved=noteDocument(note({body,cover:'img/banner.jpg',coverPosition:28.4}),undefined);
  assert.ok(saved.includes('cover: "img/banner.jpg"'));
  assert.ok(saved.includes('sunrise_cover_position: 28'));
  assert.equal(splitEventDocument(saved)?.body,'\n'+body);
  const noCover=noteDocument(note({body,cover:undefined,coverPosition:28}),undefined);
  assert.ok(!noCover.includes('sunrise_cover_position'));
  const base=note({cover:'img/banner.jpg',coverPosition:50}),draft=note({cover:'img/banner.jpg',coverPosition:20}),latest=note({cover:'img/banner.jpg',coverPosition:50,title:'Edited externally'});
  assert.deepEqual(mergeNote(base,draft,latest),{...latest,coverPosition:20});
});

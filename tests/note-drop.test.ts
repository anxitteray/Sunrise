import test from 'node:test';
import assert from 'node:assert/strict';
import { droppedNotePath } from '../src/note-drop';
test('file explorer URI and wikilink drops resolve one note without losing Unicode or nested folders',()=>{
  assert.equal(droppedNotePath('obsidian://open?vault=My%20vault&file=Projects%2F%E6%97%A5%E7%A8%8B%20note.md','My vault'),'Projects/日程 note.md');
  assert.equal(droppedNotePath('# URI list\nobsidian://open?file=Folder%2Fnote\n','vault'),'Folder/note');
  assert.equal(droppedNotePath('[[Folder/note#Section|A label]]','vault'),'Folder/note');
});
test('other vaults, remote URLs, raw text, multiple drops and missing paths are not note imports',()=>{
  for(const value of ['obsidian://open?vault=Other&file=note','https://example.com/note.md','My random note','obsidian://open?vault=vault','obsidian://advanced-uri?file=note','[[a]]\n[[b]]'])assert.equal(droppedNotePath(value,'vault'),null);
});

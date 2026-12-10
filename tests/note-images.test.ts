import test from 'node:test';
import assert from 'node:assert/strict';
import type { App } from 'obsidian';
import { noteImages, imageExcerpt } from '../src/workspace/image-model';
import { loadStore, vaultMock } from './vault-mock';
const {NoteStore}=loadStore<typeof import('../src/workspace/note-store')>('src/workspace/note-store.ts');
const {NoteImages}=loadStore<typeof import('../src/workspace/note-images')>('src/workspace/note-images.ts');
test('covers recognize source-order Markdown and wikilink image embeds, escaped URLs, spaces and parenthesized URLs',()=>{
  const images=noteImages('![First](https://example.org/a_(b).png "Title")\n![[圖片.png|200]]\n![](<images/my photo.png>)\n![](path\\ with\\ spaces.png)');
  assert.deepEqual(images.map(image=>image.target),['https://example.org/a_(b).png','圖片.png','images/my photo.png','path with spaces.png']);assert.equal(images[0].alt,'First');
  assert.equal(imageExcerpt('Title\n![[photo.png]]\nSome text'),'Title\n\nSome text');
});
test('code examples, escaped embeds, comments and plain links cannot become covers',()=>{
  const source='```md\n![[example.png]]\n```\n`![](code.png)`\n\\![[escaped.png]]\n<!-- ![[hidden.png]] -->\n[link](photo.png)\n![](real.png)';assert.deepEqual(noteImages(source).map(image=>image.target),['real.png']);
});
test('explicit covers resolve relative to the source note; cardCover falls back to first body image while open-note cover stays explicit',async()=>{
  const mock=vaultMock({'Clippings/note.md':'![[Other.md]]\n![](javascript:alert(1))\n![Local](images/圖片.png)','Clippings/Other.md':'A note'});mock.put('Clippings/images/圖片.png',new ArrayBuffer(2));
  const app=mock.app as unknown as App,store=new NoteStore(app,()=>({folder:'Sunrise/Notes',extraFolders:['Clippings'],clippings:false,clippingsFolder:'Clippings'})),images=new NoteImages(app,store),note=(await store.list()).find(note=>note.path==='Clippings/note.md')!;
  assert.equal(images.cover(note),undefined);
  assert.equal(images.cardCover(note)?.src,'app://test-vault/Clippings/images/%E5%9C%96%E7%89%87.png');
  assert.equal(images.cardCover({...note,cover:'https://example.org/photo?id=1'})?.src,'https://example.org/photo?id=1');
  assert.equal(images.cover({...note,cover:'images/圖片.png'})?.src,'app://test-vault/Clippings/images/%E5%9C%96%E7%89%87.png');
  assert.equal(images.cover({...note,cover:'https://example.org/photo?id=1'})?.src,'https://example.org/photo?id=1');
  assert.equal(images.cover({...note,cover:'file:///secret.png'}),undefined);
});
test('adding images saves vault files and Markdown embeds, preserving successful files when another selection fails',async()=>{
  const mock=vaultMock(),app=mock.app as unknown as App,store=new NoteStore(app),images=new NoteImages(app,store),note={id:'n',title:'A photo',body:'',pinned:false,archived:false,modified:0,added:Date.now()};
  const result=await images.add([new File([new Uint8Array([137,80,78,71])],'照片.png',{type:'image/png'}),new File(['not an image'],'document.html',{type:'text/html'})],note);
  assert.equal(result.links.length,1);assert.equal(result.errors.length,1);assert.match(result.links[0],/^!\[\[Sunrise\/Notes\/Attachments\/\d{4}-\d{2}-\d{2} 照片 .*\.png\]\]$/);assert.equal([...mock.files.values()].filter(entry=>entry.file.extension==='png').length,1);
  await store.save({...note,body:result.links[0]});assert.equal((await store.list()).length,1);
});
test('image removal helpers strip every card image or exactly the cover embed',async()=>{
  const {withoutImageRange,withoutNoteImages}=loadStore<typeof import('../src/workspace/image-model')>('src/workspace/image-model.ts');
  const source='Before\n![[one.png]]\nMiddle\n![Two](two.png)\nAfter';
  assert.equal(withoutNoteImages(source),'Before\n\nMiddle\n\nAfter');
  const first=noteImages(source)[0];assert.equal(withoutImageRange(source,first.start,first.end),'Before\n\nMiddle\n![Two](two.png)\nAfter');
});
test('drawing embeds preserve #invert flag and Obsidian drawing command picks draw or Insert attachment',async()=>{
  const {hasInvertFragment,findObsidianDrawingCommand}=loadStore<typeof import('../src/workspace/note-images')>('src/workspace/note-images.ts');
  assert.equal(hasInvertFragment('Drawing.png#invert'),true);
  assert.equal(hasInvertFragment('Drawing.png#INVERT'),true);
  assert.equal(hasInvertFragment('Drawing.png'),false);
  const mock=vaultMock({'Sunrise/Notes/sketch.md':'![[Drawing.png#invert]]'});mock.put('Sunrise/Notes/Drawing.png',new ArrayBuffer(2));
  const app=mock.app as unknown as App,store=new NoteStore(app),images=new NoteImages(app,store),note=(await store.list())[0];
  const cover=images.cover({...note,cover:'[[Drawing.png#invert]]'});
  assert.equal(cover?.invert,true);
  assert.equal(cover?.src,'app://test-vault/Sunrise/Notes/Drawing.png');
  assert.equal(findObsidianDrawingCommand({'editor:attach-file':{id:'editor:attach-file',name:'Insert attachment'}}),'editor:attach-file');
  assert.equal(findObsidianDrawingCommand({'editor:attach-file':{id:'editor:attach-file',name:'Insert attachment'},'editor:insert-drawing':{id:'editor:insert-drawing',name:'Insert drawing'}}),'editor:insert-drawing');
  assert.equal(findObsidianDrawingCommand(undefined),'editor:attach-file');
});

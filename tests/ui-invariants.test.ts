import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const viewTs = fs.readFileSync(path.join(root, 'src/view.ts'), 'utf8');

test('phone Month view keeps 5 events per day and never crushes week rows', () => {
  assert.match(viewTs, /limit\s*=\s*this\.compact\s*\?\s*5\s*:\s*6/, 'compact Month limit must stay 5 events per day');
});

test('compact mobile calendar header stays single-row with no leftover second grid row', () => {
  const toolbarMatch = css.match(/\.rise-compact \.rise-toolbar \{([^}]+)\}/);
  assert.ok(toolbarMatch, '.rise-compact .rise-toolbar rule must exist');
  assert.doesNotMatch(toolbarMatch[1], /grid-template-rows:\s*\d+px\s+\d+px/, 'compact toolbar must not reserve an empty second row');
});

test('mobile bottom tab buttons and floating + button share the same corner radius', () => {
  const fabMatch = css.match(/\.rise-mobile-fab \{([^}]+)\}/);
  const tabMatch = css.match(/\.rise-bottom-tab \{([^}]+)\}/);
  assert.ok(fabMatch && tabMatch, 'both .rise-mobile-fab and .rise-bottom-tab rules must exist');
  const fabRadius = fabMatch[1].match(/border-radius:([^;!]+)/)?.[1]?.trim();
  const tabRadius = tabMatch[1].match(/border-radius:([^;!]+)/)?.[1]?.trim();
  assert.ok(fabRadius && tabRadius, 'both must declare explicit border-radius');
  assert.equal(fabRadius, tabRadius, `FAB radius (${fabRadius}) must match bottom tab radius (${tabRadius})`);
});

test('opened-note preview checkbox preserves right gap and never zeros margin-right', () => {
  assert.doesNotMatch(css, /\.rise-note-preview li\.task-list-item input\.task-list-item-checkbox\s*\{\s*margin-right:\s*0/, 'preview checkbox must not zero margin-right');
  assert.match(css, /\.rise-note-preview.*input\.task-list-item-checkbox[\s\S]*margin-inline-end:\s*10px!important/, 'preview checkbox must enforce margin-inline-end gap');
});

test('updateViewport measures Obsidian .mobile-navbar into --rise-host-inset', () => {
  assert.match(viewTs, /\.status-bar,\.embedded-backlinks,\.mobile-navbar/, 'updateViewport must measure .mobile-navbar so bottom bar never clips');
});

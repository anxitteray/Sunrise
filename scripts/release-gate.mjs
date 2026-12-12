#!/usr/bin/env node
/**
 * Pre-release visual regression gate for Sunrise.
 *
 * Captures all 10 main screens at phone (390x844) and desktop (1280x860) widths
 * in real Linux Obsidian (CDP port 9222) and compares them pixel-by-pixel against
 * the previous release's baseline in `.release-gate/baseline/`.
 *
 * Usage:
 *   node scripts/release-gate.mjs --baseline
 *   node scripts/release-gate.mjs --allow calendar-month,note-preview
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const saveBaseline = args.includes('--baseline');
const allowIdx = args.indexOf('--allow');
const allowed = new Set(
  allowIdx >= 0 && args[allowIdx + 1]
    ? args[allowIdx + 1].split(',').map(s => s.trim()).filter(Boolean)
    : []
);
const thresholdPct = 0.25; // allow <= 0.25% pixel jitter (clock/caret/AA)

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const gateDir = path.join(root, '.release-gate');
const baselineDir = path.join(gateDir, 'baseline');
const currentDir = path.join(gateDir, 'current');
const diffDir = path.join(gateDir, 'diffs');
const qaPluginDir = '/home/ubuntu/obsidian-qa/vault/.obsidian/plugins/sunrise';
const qaNotePath = '/home/ubuntu/obsidian-qa/vault/Sunrise/Notes/QA Gate Note.md';

fs.mkdirSync(baselineDir, { recursive: true });
fs.mkdirSync(currentDir, { recursive: true });
fs.mkdirSync(diffDir, { recursive: true });

const wait = ms => new Promise(r => setTimeout(r, ms));

async function connectCdpTo(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(res => ws.addEventListener('open', res, { once: true }));
  let seq = 1;
  const pending = new Map();
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = seq++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception));
    }
    return r.result?.value;
  };
  return { ws, send, evalJs, targetId: target.id };
}

async function connectCdp() {
  const targets = await (await fetch('http://127.0.0.1:9222/json')).json();
  const target = targets.find(t => t.url && t.url.includes('index.html')) || targets[0];
  if (!target) throw new Error('No Obsidian CDP target found on http://127.0.0.1:9222');
  return connectCdpTo(target);
}

async function captureScreen(send, filePath) {
  await wait(250);
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
}

async function captureViewport(cdp, name, width, height, mobile) {
  const { send, evalJs } = cdp;
  const out = [];
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  await evalJs(`(async () => {
    app.setting.close();
    for (const leaf of app.workspace.getLeavesOfType('sunrise-calendar-view')) leaf.detach();
    await app.plugins.plugins.sunrise.openCalendar();
  })()`);
  await wait(450);

  const setCompact = async (mode, page = 'calendar') => {
    await evalJs(`(() => {
      const v = app.workspace.getLeavesOfType('sunrise-calendar-view')[0].view;
      v.compact = ${mobile ? 'true' : 'false'};
      if (v.extension) v.extension.active = '${page}';
      if ('${mode}') v.mode = '${mode}';
      v.render();
      v.updateViewport();
    })()`);
    await wait(300);
  };

  const snap = async (screen) => {
    const key = `${name}-${screen}`;
    const file = path.join(currentDir, `${key}.png`);
    await captureScreen(send, file);
    out.push({ key, screen, file });
  };

  // 1-4. Calendar views
  for (const [mode, label] of [['month', 'calendar-month'], ['three', 'calendar-3days'], ['day', 'calendar-1day'], ['agenda', 'calendar-agenda']]) {
    await setCompact(mode, 'calendar');
    await snap(label);
  }

  // 5. Tasks
  await setCompact('month', 'tasks');
  await snap('tasks');

  // 6. Notes list
  await setCompact('month', 'notes');
  await snap('notes-list');

  // 7. Note preview
  const cardPt = await evalJs(`(() => {
    const cards = Array.from(document.querySelectorAll('.rise-note-card'));
    const target = cards.find(c => c.textContent.includes('QA Gate Note')) || cards[0];
    if (!target) return null;
    const r = target.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(32, r.height / 2)) };
  })()`);
  if (cardPt) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cardPt.x, y: cardPt.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cardPt.x, y: cardPt.y, button: 'left', clickCount: 1 });
    await wait(450);
  }
  await snap('note-preview');

  // 8. Note editor (click preview to enter edit mode)
  const prevPt = await evalJs(`(() => {
    const el = document.querySelector('.rise-note-preview');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + 40), y: Math.round(r.top + 30) };
  })()`);
  if (prevPt) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: prevPt.x, y: prevPt.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: prevPt.x, y: prevPt.y, button: 'left', clickCount: 1 });
    await wait(450);
  }
  await snap('note-editor');

  // Close editor and capture Focus
  await evalJs(`(() => {
    const cancel = Array.from(document.querySelectorAll('.rise-note-footer button')).find(b => b.textContent.includes('Cancel'));
    if (cancel) cancel.click();
  })()`);
  await wait(300);

  // 9. Focus
  await setCompact('month', 'focus');
  await snap('focus');

  // 10. Settings (Obsidian 1.15+ may open Settings in a popout window target)
  await evalJs(`(() => {
    app.setting.open();
    app.setting.openTabById('sunrise');
  })()`);
  await wait(550);
  const targets = await (await fetch('http://127.0.0.1:9222/json')).json();
  const popout = targets.find(t => t.type === 'page' && t.id !== cdp.targetId && (t.title === 'Settings' || t.url === 'about:blank'));
  if (popout) {
    const popCdp = await connectCdpTo(popout);
    try {
      await popCdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      await wait(350);
      const { data } = await popCdp.send('Page.captureScreenshot', { format: 'png' });
      const key = `${name}-settings`;
      const file = path.join(currentDir, `${key}.png`);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      out.push({ key, screen: 'settings', file });
    } finally {
      popCdp.ws.close();
    }
  } else {
    await snap('settings');
  }
  await evalJs(`app.setting.close()`);
  await wait(200);

  return out;
}

function comparePng(baseFile, currFile, diffOut) {
  const py = `
import sys
from PIL import Image, ImageChops
a = Image.open(sys.argv[1]).convert('RGB')
b = Image.open(sys.argv[2]).convert('RGB')
if a.size != b.size:
    print('100.0000')
    sys.exit(0)
diff = ImageChops.difference(a, b)
raw = diff.tobytes()
total = len(raw) // 3
changed = sum(1 for i in range(0, len(raw), 3) if raw[i] > 6 or raw[i+1] > 6 or raw[i+2] > 6)
pct = (changed / max(1, total)) * 100.0
if pct > float(sys.argv[4]):
    diff.save(sys.argv[3])
print(f'{pct:.4f}')
`;
  const out = execFileSync('python3', ['-c', py, baseFile, currFile, diffOut, String(thresholdPct)], { encoding: 'utf8' }).trim();
  return parseFloat(out);
}

async function main() {
  // Deploy latest build to QA vault and create deterministic QA note
  for (const file of ['main.js', 'manifest.json', 'styles.css']) {
    fs.copyFileSync(path.join(root, file), path.join(qaPluginDir, file));
  }
  fs.writeFileSync(qaNotePath, `---\nid: qa-gate-note\ntitle: QA Gate Note\n---\n- Bullet item one\n- Bullet item two\n\n- [ ] Unchecked item\n- [x] Checked item\n`);
  const fixedTime = new Date('2026-12-12T00:00:00Z');
  fs.utimesSync(qaNotePath, fixedTime, fixedTime);

  const cdp = await connectCdp();
  try {
    await cdp.evalJs(`(async () => {
      await app.plugins.loadManifests();
      await app.plugins.disablePlugin('sunrise');
      await app.plugins.enablePlugin('sunrise');
      for (let i = 0; i < 20; i++) {
        if (app.vault.getAbstractFileByPath('Sunrise/Notes/QA Gate Note.md')) break;
        await new Promise(r => setTimeout(r, 150));
      }
    })()`);
    await wait(700);

    const phoneShots = await captureViewport(cdp, 'phone', 390, 844, true);
    const desktopShots = await captureViewport(cdp, 'desktop', 1280, 860, false);
    const allShots = [...phoneShots, ...desktopShots];

    await cdp.send('Emulation.clearDeviceMetricsOverride');

    if (saveBaseline) {
      for (const s of allShots) {
        fs.copyFileSync(s.file, path.join(baselineDir, `${s.key}.png`));
      }
      const ver = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')).version;
      fs.writeFileSync(path.join(baselineDir, 'version.txt'), ver + '\n');
      console.log(`Baseline saved for Sunrise ${ver}: ${allShots.length} screens in ${baselineDir}`);
      return;
    }

    const baseVer = fs.existsSync(path.join(baselineDir, 'version.txt'))
      ? fs.readFileSync(path.join(baselineDir, 'version.txt'), 'utf8').trim()
      : 'unknown';

    let failures = 0;
    console.log(`Comparing ${allShots.length} screens against baseline (${baseVer}), allowed: [${[...allowed].join(', ')}]`);
    for (const s of allShots) {
      const baseFile = path.join(baselineDir, `${s.key}.png`);
      if (!fs.existsSync(baseFile)) {
        console.error(`FAIL ${s.key}: missing baseline (run with --baseline first)`);
        failures++;
        continue;
      }
      const diffOut = path.join(diffDir, `${s.key}-diff.png`);
      const pct = comparePng(baseFile, s.file, diffOut);
      const isAllowed = allowed.has(s.screen) || allowed.has(s.key);
      if (pct > thresholdPct && !isAllowed) {
        console.error(`BLOCKED ${s.key}: ${pct.toFixed(3)}% pixels changed outside --allow list (diff: ${diffOut})`);
        failures++;
      } else {
        console.log(`PASS ${s.key}: ${pct.toFixed(3)}%${isAllowed ? ' (allowed)' : ''}`);
      }
    }

    if (failures > 0) {
      console.error(`\nRELEASE GATE BLOCKED: ${failures} screen(s) changed outside approved scope.`);
      process.exit(1);
    }
    console.log(`\nRELEASE GATE PASSED (${allShots.length}/${allShots.length} screens verified).`);
  } finally {
    cdp.ws.close();
    if (fs.existsSync(qaNotePath)) fs.unlinkSync(qaNotePath);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

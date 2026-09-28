// Checks the live in-tab upscaler without YouTube (which may bot-check test browsers).
//
//   node scripts/live-harness.mjs
//
// Bundles lib/live/upscaler.ts, makes a 320×180 VP9 test clip with ffmpeg, serves both from
// two local origins and drives the real LiveUpscaler in Chromium (WebGPU on Metal):
//   1. same-origin video  -> "on", canvas over the letterboxed picture, frames keep coming
//   2. cross-origin video without CORS -> "unavailable: tainted", no canvas left behind
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';

const ROOT = resolve(import.meta.dirname, '..');
const dir = mkdtempSync(join(tmpdir(), 'grabbr-live-'));

execFileSync(join(ROOT, 'node_modules/.bin/rolldown'), [join(ROOT, 'lib/live/upscaler.ts'), '--file', join(dir, 'upscaler.js'), '--format', 'esm'], { stdio: 'ignore' });
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-t', '3', '-c:v', 'libvpx-vp9', '-b:v', '400k', join(dir, 'clip.webm')]);
writeFileSync(
  join(dir, 'index.html'),
  `<!doctype html><body style="margin:0;background:#222">
<div id="player" style="position:relative;width:960px;height:540px;background:#000">
  <video id="v" muted playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:contain"></video>
</div>
<script type="module">
import { LiveUpscaler } from './upscaler.js';
const v = document.getElementById('v');
window.live = new LiveUpscaler(() => {});
window.load = (src) => new Promise((r) => { v.addEventListener('loadeddata', () => r(true), { once: true }); v.src = src; v.load(); });
window.start = () => window.live.start(v, document.getElementById('player')).then(() => window.live.status);
</script></body>`,
);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.webm': 'video/webm' };
const serve = (port) =>
  new Promise((ready) => {
    const server = createServer((req, res) => {
      try {
        const body = readFileSync(join(dir, new URL(req.url, 'http://x').pathname.slice(1) || 'index.html'));
        res.writeHead(200, { 'content-type': TYPES[extname(req.url)] ?? 'application/octet-stream' });
        res.end(body);
      } catch {
        res.writeHead(404).end();
      }
    });
    server.listen(port, '127.0.0.1', () => ready(server));
  });
// 127.0.0.1 and localhost are different origins (both count as secure contexts for WebGPU).
const servers = [await serve(8765), await serve(8766)];

let failed = false;
const check = (label, ok, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` · ${detail}` : ''}`);
  if (!ok) failed = true;
};

const browser = await chromium.launch({ channel: 'chromium', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 2 });
  const gpuErrors = [];
  page.on('console', (m) => m.text().includes('GRABBR live upscale') && gpuErrors.push(m.text()));
  await page.goto('http://127.0.0.1:8765/index.html');
  const adapter = await page.evaluate(async () => !!(await navigator.gpu?.requestAdapter()));
  check('WebGPU adapter', adapter);

  await page.evaluate(() => window.load('clip.webm'));
  await page.evaluate(() => { const v = document.getElementById('v'); v.currentTime = 1.2; return new Promise((r) => v.addEventListener('seeked', r, { once: true })); });
  const on = await page.evaluate(() => window.start());
  check('same-origin video turns on', on.state === 'on', JSON.stringify(on));
  const geometry = () => page.evaluate(() => { const c = document.querySelector('[data-grabbr-live] canvas'); return c && { w: c.width, h: c.height, left: c.style.left, width: c.style.width, frame: c.parentElement.style.width }; });
  const canvas = await geometry();
  check('canvas covers the picture at device pixels', canvas?.w === 1920 && canvas?.h === 1080 && canvas.width === '960px', JSON.stringify(canvas));
  // TikTok-style portrait box with object-fit: cover: the picture overflows and the frame clips it
  await page.evaluate(() => { document.getElementById('player').style.width = '400px'; document.getElementById('v').style.objectFit = 'cover'; });
  await page.waitForTimeout(200);
  const cover = await geometry();
  check('object-fit: cover is followed and clipped', cover?.frame === '400px' && cover.width === '960px' && cover.left === '-280px', JSON.stringify(cover));
  await page.evaluate(() => { document.getElementById('player').style.width = '960px'; document.getElementById('v').style.objectFit = 'contain'; });
  await page.waitForTimeout(200);
  await page.waitForTimeout(200);
  const frames = await page.evaluate(async () => {
    const v = document.getElementById('v');
    let n = 0;
    const count = () => { n++; v.requestVideoFrameCallback(count); };
    v.requestVideoFrameCallback(count);
    await v.play();
    await new Promise((r) => setTimeout(r, 1000));
    v.pause();
    return n;
  });
  check('keeps drawing while playing', frames > 10 && gpuErrors.length === 0, `${frames} frames, ${gpuErrors.length} GPU errors`);
  await page.evaluate(() => window.live.stop());
  check('off removes the canvas', !(await page.evaluate(() => !!document.querySelector('[data-grabbr-live]'))));

  await page.evaluate(() => window.load('http://localhost:8766/clip.webm'));
  const tainted = await page.evaluate(() => window.start());
  check('cross-origin video is refused', tainted.state === 'unavailable' && tainted.reason === 'tainted', tainted.message);
  check('no canvas on a refused video', !(await page.evaluate(() => !!document.querySelector('[data-grabbr-live]'))));
} finally {
  await browser.close();
  for (const s of servers) s.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);

// Smoke test: does the content script find TikTok's player and answer playhead requests?
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const EXT = resolve(import.meta.dirname, '../.output/chrome-mv3');
const URL = process.argv[2] ?? 'https://www.tiktok.com/@scout2015/video/6718335390845095173';
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'tt-')), {
  channel: 'chromium', headless: true, viewport: { width: 1280, height: 860 },
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});
try {
  let [worker] = ctx.serviceWorkers();
  worker ??= await ctx.waitForEvent('serviceworker');
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(8000);
  const videos = await page.evaluate(() => [...document.querySelectorAll('video')].map((v) => { const r = v.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), v.paused]; }));
  console.log('videos on page:', JSON.stringify(videos));
  console.log('pill hosts:', await page.locator('grabbr-player').count());
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ url: '*://*.tiktok.com/*' }))[0]?.id);
  const head = await worker.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'player:get' }).catch((e) => String(e)), tabId);
  console.log('player:get ->', JSON.stringify(head));
  await page.mouse.move(400, 400);
  await page.screenshot({ path: resolve(import.meta.dirname, '../../docs/screens/p2-tiktok.png') });
} finally {
  await ctx.close();
}

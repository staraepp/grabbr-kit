// End-to-end check of the built extension against the real companion.
//
//   pnpm build && node scripts/e2e.mjs [scenario]
//
// Loads .output/chrome-mv3 into Playwright's Chromium, installs the native host
// manifest where that browser looks for it (removed again at the end), opens a
// YouTube tab, opens the side panel page in a popup window (so it tracks the
// YouTube tab like the real panel does) and drives it. Screenshots go to
// ../docs/screens/. Downloads land in /tmp/grabbr-e2e.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const EXT = resolve(import.meta.dirname, '../.output/chrome-mv3');
const SHOTS = resolve(import.meta.dirname, '../../docs/screens');
const DEST = '/tmp/grabbr-e2e';
const HOST = 'fun.staraep.grabbr';
const REAL_MANIFEST = join(homedir(), 'Library/Application Support/Google/Chrome/NativeMessagingHosts', `${HOST}.json`);
// TikTok by default. YouTube bot-checks machines that hit it in bursts (it happened during
// Phase 6), so automated runs never use it unless you opt in for one deliberate run.
const VIDEO = process.env.E2E_URL ?? 'https://www.tiktok.com/@scout2015/video/6718335390845095173';
const scenario = process.argv[2] ?? 'grab';
if (/youtube\.com|youtu\.be/.test(VIDEO) && process.env.E2E_ALLOW_YOUTUBE !== '1') {
  console.error('Refusing to test against YouTube. Use TikTok or local fixtures, or set E2E_ALLOW_YOUTUBE=1 for one deliberate run.');
  process.exit(2);
}
const ON_YOUTUBE = /youtube\.com|youtu\.be/.test(VIDEO);

mkdirSync(SHOTS, { recursive: true });
mkdirSync(DEST, { recursive: true });
const userDataDir = mkdtempSync(join(tmpdir(), 'grabbr-e2e-profile-'));

// Chromium-for-testing looks in its own folders (and the profile) for native hosts.
const extraManifests = [
  join(homedir(), 'Library/Application Support/Google/Chrome for Testing/NativeMessagingHosts'),
  join(homedir(), 'Library/Application Support/Chromium/NativeMessagingHosts'),
  join(userDataDir, 'NativeMessagingHosts'),
].map((dir) => {
  mkdirSync(dir, { recursive: true });
  const target = join(dir, `${HOST}.json`);
  const existed = existsSync(target);
  if (!existed) copyFileSync(REAL_MANIFEST, target);
  return { target, existed };
});

// The companion only writes to folders its picker returned; register the test folder.
execFileSync(join(homedir(), '.grabbr/venv/bin/python'), ['-c', `import sys; sys.path.insert(0, '${homedir()}/.grabbr/host'); import folders; folders.remember('${DEST}')`]);

const context = await chromium.launchPersistentContext(userDataDir, {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: scenario === 'glass' ? 2 : 1,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
});

const cleanup = async () => {
  await context.close().catch(() => {});
  for (const m of extraManifests) if (!m.existed) rmSync(m.target, { force: true });
  rmSync(userDataDir, { recursive: true, force: true });
};

try {
  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent('serviceworker');
  const extId = new URL(worker.url()).host;
  console.log('extension id', extId);

  const yt = context.pages()[0] ?? (await context.newPage());
  await yt.goto(VIDEO, { waitUntil: 'domcontentloaded' });

  // Preferences: a fixed folder, so the macOS picker doesn't open during tests.
  await worker.evaluate(async ([dest, q, f]) => {
    await chrome.storage.local.set({
      grabPrefs: { mode: 'video', video: { quality: q, format: f }, audio: { format: 'wav' }, subs: 'off', dest: { kind: 'folder', path: dest } },
    });
  }, [DEST, process.env.E2E_QUALITY ?? '720', process.env.E2E_FORMAT ?? 'mp4_h264']);

  const openPanel = async () => {
    const pagePromise = context.waitForEvent('page');
    await worker.evaluate((url) => chrome.windows.create({ url, type: 'popup', width: 400, height: 900 }), `chrome-extension://${extId}/sidepanel.html`);
    const panel = await pagePromise;
    await panel.setViewportSize({ width: 400, height: 900 });
    await panel.waitForLoadState('domcontentloaded');
    return panel;
  };

  let panel = await openPanel();
  await panel.getByText('Companion on').waitFor({ timeout: 20000 });
  // probe finished (thumbnail shown); glass/live also run when the probe fails (bot check)
  await panel.locator(['glass', 'live', 'melt'].includes(scenario) ? 'section img, [role=alert]' : 'section img').first().waitFor({ timeout: 60000 });
  await panel.waitForTimeout(600);
  await panel.screenshot({ path: join(SHOTS, 'p1-video.png') });
  console.log('probe ok:', await panel.getByRole('heading', { level: 2 }).first().innerText());

  if (scenario === 'shots' || scenario === 'grab') {
    await panel.getByRole('tab', { name: 'Audio' }).click();
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: join(SHOTS, 'p1-audio.png') });
    await panel.getByRole('tab', { name: 'Video' }).click();
  }

  const newestJob = () => worker.evaluate(() => globalThis.grabbr.state.jobs[0]);
  const waitForNewJob = async (knownId) => {
    for (let i = 0; i < 300; i++) {
      const job = await newestJob();
      if (job && job.id !== knownId) return job;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('no new job appeared');
  };
  const waitForStatus = async (id, statuses, timeoutMs) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const job = await worker.evaluate((jid) => globalThis.grabbr.state.jobs.find((j) => j.id === jid), id);
      if (job && statuses.includes(job.status)) return job;
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error(`job ${id} never reached ${statuses}`);
  };

  if (scenario === 'grab') {
    const known = (await newestJob())?.id;
    await panel.getByRole('button', { name: /Grab video/ }).click();
    const job = await waitForNewJob(known);
    const finished = await waitForStatus(job.id, ['done', 'error', 'cancelled'], 120000);
    console.log('job', finished.status, finished.paths, finished.error);
    await panel.waitForTimeout(400);
    await panel.screenshot({ path: join(SHOTS, 'p1-done.png') });
    console.log('grab done');
  }

  if (scenario === 'close-panel') {
    // Long video; close the panel mid-download; the job must keep going.
    const known = (await newestJob())?.id;
    await panel.getByRole('button', { name: /Grab video/ }).click();
    const started = await waitForNewJob(known);
    await waitForStatus(started.id, ['running'], 60000);
    await new Promise((r) => setTimeout(r, 3000));
    const before = await worker.evaluate(() => globalThis.grabbr.state.jobs[0]);
    console.log('before close:', before.status, before.percent);
    await panel.close();
    await new Promise((r) => setTimeout(r, 8000));
    const during = await worker.evaluate(() => globalThis.grabbr.state.jobs[0]);
    console.log('panel closed 8s later:', during.status, during.percent);
    panel = await openPanel();
    await panel.getByRole('button', { name: /Queue/ }).click();
    await panel.screenshot({ path: join(SHOTS, 'p1-reopened.png') });
    const job = await worker.evaluate(() => globalThis.grabbr.state.jobs[0]);
    console.log('after reopen:', job.status, job.percent);
    await panel.getByRole('button', { name: /^Cancel / }).first().click();
    const end = await waitForStatus(started.id, ['cancelled', 'done', 'error'], 20000);
    console.log('after cancel click:', end.status);
  }
  // Use YouTube's own player API so its play state stays in sync (pausing the <video> directly gets undone).
  const seekPage = (t) => yt.evaluate(async (tt) => {
    const player = document.querySelector('#movie_player');
    const v = player?.querySelector('video') ?? document.querySelector('video');
    if (player) {
      player.pauseVideo();
      player.seekTo(tt, true);
    } else {
      v.pause();
      v.currentTime = tt;
    }
    await new Promise((r) => setTimeout(r, 800));
    return [v.currentTime, v.paused];
  }, t);
  const markClip = async (a, b) => {
    await yt.waitForSelector(ON_YOUTUBE ? '#movie_player video' : 'video', { state: 'attached', timeout: 30000 });
    await panel.getByRole('tab', { name: 'Clip' }).click();
    await panel.waitForTimeout(1500);
    await seekPage(a);
    await panel.getByRole('button', { name: /Mark in/ }).click();
    await panel.waitForTimeout(400);
    await seekPage(b);
    await panel.getByRole('button', { name: /Mark out/ }).click();
    await panel.getByText(new RegExp(`Grab clip · ${(b - a).toFixed(1).replace('.', '\\.')}s`)).waitFor({ timeout: 10000 });
  };

  if (scenario === 'clip') {
    // Seek the page video, mark In/Out from the panel, grab the clip, check its length.
    await yt.waitForSelector('#movie_player video', { timeout: 30000 });
    await panel.getByRole('tab', { name: 'Clip' }).click();
    await panel.waitForTimeout(1500);
    console.log('page at', await seekPage(10));
    await panel.getByRole('button', { name: /Mark in/ }).click();
    await panel.waitForTimeout(400);
    console.log('page at', await seekPage(20));
    await panel.getByRole('button', { name: /Mark out/ }).click();
    await panel.getByText(/Grab clip · 10\.0s/).waitFor({ timeout: 10000 });
    await panel.locator('canvas').first().waitFor();
    await panel.waitForTimeout(2500); // waveform
    await panel.screenshot({ path: join(SHOTS, 'p2-clip.png') });

    // the on-player pill + menu
    await yt.bringToFront();
    await yt.setViewportSize({ width: 1280, height: 800 });
    const pill = yt.locator('grabbr-player');
    console.log('pill mounted:', await pill.count());
    const chev = pill.getByRole('button', { name: 'More grab options' });
    const box = await chev.boundingBox();
    // wiggle over the player so YouTube shows its controls (the pill follows them)
    for (const dx of [0, 12, -12, 6]) await yt.mouse.move(box.x - 120 + dx, box.y + 60);
    await yt.waitForTimeout(400);
    await yt.locator('#movie_player').screenshot({ path: join(SHOTS, 'p2-pill.png') });
    await yt.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await chev.click({ force: true });
    await yt.waitForTimeout(400);
    await yt.locator('#movie_player').screenshot({ path: join(SHOTS, 'p2-pill-menu.png') });
    await yt.keyboard.press('Escape');

    const known = (await newestJob())?.id;
    await panel.bringToFront();
    await panel.getByRole('button', { name: /Grab clip/ }).click();
    const job = await waitForNewJob(known);
    const finished = await waitForStatus(job.id, ['done', 'error', 'cancelled'], 180000);
    console.log('clip job', finished.status, finished.detail, finished.paths, finished.error);
    if (finished.paths[0]) {
      const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=duration,nb_frames,r_frame_rate', '-of', 'csv=p=0', finished.paths[0]]).toString().trim();
      console.log('ffprobe clip:', out);
    }

    await panel.getByRole('button', { name: 'Library' }).click();
    await panel.getByRole('option').first().waitFor({ timeout: 10000 });
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: join(SHOTS, 'p2-library.png') });
  }
  if (scenario === 'audio') {
    // BPM/key chips appear on their own; the audio tools run on a real grab.
    await panel.getByText(/\d+ BPM/).waitFor({ timeout: 120000 });
    console.log('chips:', await panel.locator('section').first().innerText());
    await panel.getByRole('tab', { name: 'Audio' }).click();
    const speed = panel.getByRole('slider', { name: 'Speed' });
    await speed.focus();
    for (let i = 0; i < 15; i++) await speed.press('ArrowLeft'); // 1.00 -> 0.85
    const reverb = panel.getByRole('slider', { name: 'Reverb' });
    await reverb.fill('0.3');
    await panel.getByRole('button', { name: 'Fade out: longer' }).click();
    await panel.getByRole('button', { name: 'Fade out: longer' }).click();
    console.log('sliders:', await speed.inputValue(), await reverb.inputValue());
    await panel.getByText('Slowed + reverb').waitFor();
    await panel.waitForTimeout(400);
    await panel.screenshot({ path: join(SHOTS, 'p3-audio.png'), fullPage: true });

    const known = (await newestJob())?.id;
    await panel.getByRole('button', { name: /Grab audio/ }).click();
    const job = await waitForNewJob(known);
    console.log('job detail:', job.detail);
    const finished = await waitForStatus(job.id, ['done', 'error', 'cancelled'], 300000);
    console.log('audio job', finished.status, finished.paths, finished.error);
    if (finished.paths[0]) {
      const probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,sample_rate:format=duration', '-of', 'compact', finished.paths[0]]).toString().trim();
      const loud = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', finished.paths[0], '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
      console.log('ffprobe:', probe.replace(/\n/g, ' | '));
      console.log('loudness:', loud.match(/I:\s+(-?[\d.]+) LUFS/g)?.pop());
    }
    await panel.getByRole('button', { name: /Queue/ }).click().catch(() => {});
    await panel.waitForTimeout(400);
    await panel.screenshot({ path: join(SHOTS, 'p3-audio-done.png') });

    await panel.getByRole('tab', { name: 'Clip' }).click();
    await panel.locator('canvas').first().waitFor();
    await panel.waitForTimeout(3000);
    await panel.screenshot({ path: join(SHOTS, 'p3-clip-beats.png') });
  }
  if (scenario === 'tools') {
    await markClip(43, 58);
    await panel.getByRole('tab', { name: 'Tools' }).click();
    await panel.getByText(/\d+ BPM/).waitFor({ timeout: 120000 });
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: join(SHOTS, 'p4-tools.png'), fullPage: true });

    const known = (await newestJob())?.id;
    await panel.getByRole('button', { name: 'Build Edit Pack' }).click();
    const job = await waitForNewJob(known);
    console.log('pack job:', job.kind, job.detail);
    const finished = await waitForStatus(job.id, ['done', 'error', 'cancelled'], 300000);
    console.log('pack', finished.status, finished.detail, finished.paths.map((p) => p.split('/').slice(-2).join('/')), finished.error);
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: join(SHOTS, 'p4-pack-done.png') });

    await yt.bringToFront();
    const pill = yt.locator('grabbr-player');
    const chev = pill.getByRole('button', { name: 'More grab options' });
    const box = await chev.boundingBox();
    for (const dx of [0, 12, -12, 6]) await yt.mouse.move(box.x - 120 + dx, box.y + 60);
    await yt.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await chev.click({ force: true });
    await yt.waitForTimeout(400);
    await yt.locator('#movie_player').screenshot({ path: join(SHOTS, 'p4-pill-menu.png') });
    await yt.keyboard.press('Escape');

    await panel.bringToFront();
    await panel.getByRole('button', { name: 'Library' }).click();
    await panel.getByRole('option').first().waitFor({ timeout: 10000 });
    await panel.waitForTimeout(500);
    await panel.screenshot({ path: join(SHOTS, 'p4-library.png') });
  }
  if (scenario === 'glass') {
    const refracting = () => panel.locator('[data-refract="on"]').count();
    /** rAF intervals over 3 s: mean and 95th percentile in ms. */
    const frameTimes = () =>
      panel.evaluate(
        () =>
          new Promise((resolve) => {
            const t = [];
            let last = performance.now();
            const end = last + 3000;
            const tick = (now) => {
              t.push(now - last);
              last = now;
              if (now < end) requestAnimationFrame(tick);
              else {
                t.sort((a, b) => a - b);
                resolve({ mean: +(t.reduce((a, b) => a + b, 0) / t.length).toFixed(1), p95: +t[Math.floor(t.length * 0.95)].toFixed(1), frames: t.length });
              }
            };
            requestAnimationFrame(tick);
          }),
      );
    console.log('refracting surfaces (video tab):', await refracting());
    if (process.env.E2E_STRIPES) {
      // debug: a hard-edged backdrop makes the rim bending obvious
      await panel.addStyleTag({ content: '#root > div[aria-hidden="true"] { background: repeating-linear-gradient(45deg, #2458e6 0 6px, #fff 6px 18px) !important }' });
      await panel.waitForTimeout(3000);
      console.log(await panel.locator('section').first().evaluate((el) => {
        const fs = [...el.querySelectorAll('filter')].map((f) => [f.id, f.getAttribute('width'), f.getAttribute('height'), f.children.length]);
        return { refract: el.dataset.refract, bf: getComputedStyle(el).backdropFilter, fs, w: el.offsetWidth, h: el.offsetHeight };
      }));
    }
    await panel.screenshot({ path: join(SHOTS, process.env.E2E_STRIPES ? 'p6-stripes.png' : 'p6-glass.png') });
    await panel.locator('section').first().screenshot({ path: join(SHOTS, 'p6-nowplaying.png') });
    await panel.getByRole('tablist').screenshot({ path: join(SHOTS, 'p6-tabs.png') });
    await panel.getByRole('tab', { name: 'Tools' }).click();
    await panel.waitForTimeout(70);
    await panel.getByRole('tablist').screenshot({ path: join(SHOTS, 'p6-tabs-goo.png'), animations: 'allow' });
    await panel.waitForTimeout(1500);
    console.log('refracting surfaces (tools tab):', await refracting());
    await panel.screenshot({ path: join(SHOTS, 'p6-tools.png') });
    await panel.emulateMedia({ reducedMotion: 'reduce' });
    await panel.getByRole('tab', { name: 'Clip' }).click();
    await panel.waitForTimeout(400);
    await panel.waitForTimeout(1500);
    console.log('refracting surfaces (clip tab):', await refracting());
    await panel.emulateMedia({ reducedMotion: null });
    console.log('frames with 3 refracting surfaces:', JSON.stringify(await frameTimes()));

    // Player pill: blur at rest, real refraction only while hovered.
    await yt.bringToFront();
    const pillEl = yt.locator('grabbr-player .pill');
    // TikTok greets test browsers with a login modal; close it so the pointer reaches the player.
    await yt.keyboard.press('Escape');
    await yt.locator('[data-e2e="modal-close-inner-button"]').click({ timeout: 3000 }).catch(() => {});
    await yt.evaluate(() => document.querySelectorAll('[class*="DivModalContainer"], [class*="DivModalMask"]').forEach((m) => m.remove()));
    // Point at the pill's spot: that's inside the player, so TikTok's overlay shows; nudge once it's there.
    const pb = await pillEl.boundingBox();
    await yt.mouse.move(pb.x - 80, pb.y + 120, { steps: 3 });
    await yt.waitForTimeout(400);
    console.log('pill refracting at rest:', await pillEl.evaluate((el) => el.dataset.refract ?? 'off'));
    await yt.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2, { steps: 4 });
    // TikTok hides its player from hit-testing in test browsers: fall back to synthetic pointer events.
    await pillEl.evaluate((el) => {
      if (el.matches(':hover')) return;
      el.getRootNode().host.parentElement.dispatchEvent(new PointerEvent('pointerenter'));
      el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, composed: true }));
    });
    await yt.waitForTimeout(700);
    console.log('pill refracting on hover:', await pillEl.evaluate((el) => el.dataset.refract ?? 'off'));
    const box = await pillEl.boundingBox();
    await yt.screenshot({ path: join(SHOTS, 'p6-pill-hover.png'), clip: { x: box.x - 30, y: box.y - 20, width: box.width + 60, height: box.height + 40 } });
    await yt.locator('grabbr-player').getByRole('button', { name: 'More grab options' }).evaluate((b) => b.click());
    const liveRow = yt.locator('grabbr-player').getByRole('menuitemcheckbox', { name: /Live upscale/ });
    await liveRow.waitFor({ timeout: 5000 });
    await liveRow.evaluate((b) => b.click());
    await yt.locator('grabbr-player').getByText(/^On · |Not available/).waitFor({ timeout: 20000 });
    console.log('pill live row:', await liveRow.getAttribute('aria-checked'), await liveRow.innerText());
    const menu = await yt.locator('grabbr-player .menu').boundingBox();
    await yt.screenshot({ path: join(SHOTS, 'p6-pill-menu.png'), clip: { x: menu.x - 16, y: box.y - 16, width: menu.width + 32, height: menu.y + menu.height - box.y + 32 } });
    await liveRow.evaluate((b) => b.click());

    // Reduced transparency: every surface goes opaque, nothing refracts.
    await panel.bringToFront();
    const cdp = await context.newCDPSession(panel);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    await panel.waitForTimeout(500);
    console.log('refracting with reduced transparency:', await refracting(), 'frames:', JSON.stringify(await frameTimes()));
    await panel.screenshot({ path: join(SHOTS, 'p6-reduced-transparency.png') });
  }
  if (scenario === 'settings') {
    // Shows real Chrome profile names, so the screenshots stay in /tmp. Cookies end up off again.
    await panel.getByRole('button', { name: /Companion on/ }).click();
    const sheet = panel.getByRole('dialog', { name: 'Settings' });
    const sw = sheet.getByRole('switch', { name: /Use browser cookies for YouTube/ });
    await sw.waitFor();
    console.log('cookies default:', await sw.getAttribute('aria-checked'));
    await sheet.getByText(/Chrome profile|profile list|No Chrome profiles/).first().waitFor({ timeout: 10000 }).catch(() => {});
    const chip = sheet.getByRole('radiogroup', { name: /Chrome profile/ }).getByRole('radio').first();
    await sheet.screenshot({ path: '/tmp/grabbr-settings.png' });
    if (!(await chip.count())) console.log('no profiles:', await sheet.getByText(/profile list|No Chrome profiles/).first().innerText().catch(() => '?'));
    if (await chip.count()) {
      await chip.click();
      await sw.click();
      await sheet.getByRole('note').waitFor({ timeout: 5000 });
      console.log('warning shown:', (await sheet.getByRole('note').innerText()).slice(0, 60));
      await sheet.screenshot({ path: '/tmp/grabbr-settings-on.png' });
      await sw.click();
      await sheet.getByRole('note').waitFor({ state: 'detached', timeout: 5000 });
    }
    const file = join(homedir(), '.grabbr/settings.json');
    console.log('cookies after:', await sw.getAttribute('aria-checked'), existsSync(file) ? readFileSync(file, 'utf8').replace(/\s+/g, ' ') : '(no settings file: defaults, off)');
  }
  if (scenario === 'melt') {
    // E2E_URL=<a TikTok video> works when YouTube is bot-checking this machine
    await panel.getByRole('button', { name: /^Queue/ }).first().click();
    await panel.getByRole('button', { name: /^Grab video/ }).click();
    const melt = panel.locator('[data-melt]');
    await melt.waitFor({ timeout: 120000 });
    const row = melt.locator('xpath=ancestor::li[1]');
    for (const [i, wait] of [[1, 60], [2, 180], [3, 350]]) {
      await panel.waitForTimeout(wait);
      await row.screenshot({ path: join(SHOTS, `p6-melt-${i}.png`), animations: 'allow' }).catch(() => {});
    }
    await panel.waitForTimeout(1500);
    console.log('melt gone after:', !(await melt.count()));
    await panel.screenshot({ path: join(SHOTS, 'p6-melt-done.png') });
  }
  if (scenario === 'live') {
    const onYouTube = ON_YOUTUBE;
    const player = onYouTube ? '#movie_player' : 'video';
    await yt.waitForSelector(onYouTube ? '#movie_player video' : 'video', { timeout: 30000 });
    console.log('webgpu in page:', await yt.evaluate(async () => !!(navigator.gpu && (await navigator.gpu.requestAdapter()))));
    if (onYouTube) await seekPage(12);
    await yt.locator(player).first().screenshot({ path: join(SHOTS, 'p6-live-page-off.png') });
    await panel.getByRole('tab', { name: 'Tools' }).click();
    const sw = panel.getByRole('switch', { name: /Live upscale in tab/ });
    await sw.scrollIntoViewIfNeeded();
    await sw.click();
    await panel.getByText(/^On · |Not available|Stopped/).waitFor({ timeout: 20000 });
    console.log('panel says:', await panel.getByText(/^On · |Not available|Stopped/).innerText());
    await panel.screenshot({ path: join(SHOTS, 'p6-live-panel.png') });
    console.log('canvas:', await yt.evaluate(() => {
      const c = document.querySelector('[data-grabbr-live] canvas');
      return c ? { w: c.width, h: c.height, fit: getComputedStyle(document.querySelector('video')).objectFit, canvas: [c.style.left, c.style.top, c.style.width, c.style.height], frame: [c.parentElement.style.width, c.parentElement.style.height] } : null;
    }));
    await yt.bringToFront();
    await yt.waitForTimeout(500);
    await yt.locator(player).first().screenshot({ path: join(SHOTS, 'p6-live-page-on.png') });
    const gpuErrors = [];
    yt.on('console', (m) => m.text().includes('GRABBR live upscale') && gpuErrors.push(m.text()));
    if (onYouTube) {
      // stacking: our frame (z 11) must sit above the video layer and below captions + controls
      console.log('z-order:', await yt.evaluate(() => {
        const z = (sel) => { const el = document.querySelector(sel); return el ? `${getComputedStyle(el).zIndex}` : 'n/a'; };
        const live = document.querySelector('[data-grabbr-live]');
        return { liveParent: live?.parentElement?.className, afterVideo: live?.previousElementSibling?.tagName, live: z('[data-grabbr-live]'), videoLayer: z('.html5-video-container'), captions: z('.ytp-caption-window-container'), controls: z('.ytp-chrome-bottom') };
      }));
      await yt.keyboard.press('c').catch(() => {}); // captions on, if the video has any
      await yt.evaluate(() => document.querySelector('#movie_player').playVideo());
      await yt.waitForTimeout(2500);
      const vb = await yt.locator('#movie_player').boundingBox();
      await yt.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2);
      await yt.mouse.move(vb.x + vb.width / 2 + 10, vb.y + vb.height - 40);
      await yt.waitForTimeout(400);
      await yt.locator('#movie_player').screenshot({ path: join(SHOTS, 'p6-live-youtube.png') });
      await yt.evaluate(() => document.querySelector('#movie_player').pauseVideo());
      console.log('while playing:', JSON.stringify(await yt.evaluate(() => {
        const c = document.querySelector('[data-grabbr-live] canvas');
        return { canvas: !!c, captions: !!document.querySelector('.ytp-caption-segment') };
      })), 'gpu errors:', gpuErrors.length);
      // the pill menu toggles the same overlay
      const pillHost = yt.locator('grabbr-player');
      await pillHost.getByRole('button', { name: 'More grab options' }).evaluate((b) => b.click());
      const row = pillHost.getByRole('menuitemcheckbox', { name: /Live upscale/ });
      await row.waitFor({ timeout: 5000 });
      console.log('pill row before:', await row.getAttribute('aria-checked'), (await row.innerText()).replace(/\s+/g, ' '));
      await row.evaluate((b) => b.click());
      await yt.waitForTimeout(500);
      console.log('pill row after off:', await row.getAttribute('aria-checked'), 'canvas:', await yt.evaluate(() => !!document.querySelector('[data-grabbr-live]')));
      await row.evaluate((b) => b.click());
      await pillHost.getByText(/^On · /).waitFor({ timeout: 10000 });
      console.log('pill row back on:', await row.getAttribute('aria-checked'));
      await yt.keyboard.press('Escape');
    }
    await panel.bringToFront();
    await panel.waitForTimeout(500);
    console.log('panel before off:', await sw.getAttribute('aria-checked'), await panel.getByText(/^On · |Not available|Stopped|^Experimental/).innerText().catch(() => '?'));
    await sw.click();
    await panel.waitForTimeout(1000);
    console.log('panel after off:', await sw.getAttribute('aria-checked'));
    console.log('after off, canvas left:', await yt.evaluate(() => !!document.querySelector('[data-grabbr-live]')));
  }
  if (scenario === 'upscale') {
    // E2E_ENGINE=topaz|torch|ncnn picks the engine in the card (default Auto); E2E_MODEL=detailed
    const [a, b] = ON_YOUTUBE ? [60, 62] : [2, 4];
    await markClip(a, b);
    await panel.getByRole('tab', { name: 'Tools' }).click();
    await panel.getByText(/frames · ≈/).waitFor({ timeout: 60000 });
    await panel.getByRole('heading', { name: 'Upscale' }).scrollIntoViewIfNeeded();
    if (process.env.E2E_WHOLE) await panel.getByRole('radio', { name: 'Whole video' }).click();
    if (process.env.E2E_MODEL === 'detailed') await panel.getByRole('radio', { name: 'Detailed' }).click();
    const engineLabel = { topaz: 'Topaz', torch: 'MPS', ncnn: 'ncnn' }[process.env.E2E_ENGINE ?? ''];
    if (engineLabel) await panel.getByRole('radiogroup', { name: 'Upscale engine' }).getByRole('radio', { name: engineLabel }).click();
    await panel.waitForTimeout(400);
    const shot = ['p5-upscale', process.env.E2E_ENGINE, process.env.E2E_MODEL, process.env.E2E_WHOLE && 'whole'].filter(Boolean).join('-');
    await panel.screenshot({ path: join(SHOTS, `${shot}.png`), fullPage: true });
    console.log('estimate:', await panel.getByText(/frames · ≈/).innerText(), '| button:', await panel.getByRole('button', { name: 'Queue upscale' }).innerText());
    if (!process.env.E2E_NO_RUN) {

      const known = (await newestJob())?.id;
      await panel.getByRole('button', { name: 'Queue upscale' }).click();
      const job = await waitForNewJob(known);
      console.log('upscale job:', job.detail);
      await waitForStatus(job.id, ['running'], 60000);
      await new Promise((r) => setTimeout(r, 8000));
      await panel.getByRole('button', { name: /^Queue(?! upscale)/ }).click().catch(() => {});
      await panel.waitForTimeout(400);
      await panel.screenshot({ path: join(SHOTS, 'p5-upscale-running.png') });
      const finished = await waitForStatus(job.id, ['done', 'error', 'cancelled'], 900000);
      console.log('upscale', finished.status, finished.detail, finished.paths.map((p) => p.split('/').pop()), finished.error);
      if (finished.paths[0]) {
        const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,nb_frames:format=duration', '-of', 'compact', finished.paths[0]]).toString().trim();
        console.log('ffprobe:', out.replace(/\n/g, ' | '));
      }
    }
  }
} finally {
  await cleanup();
}

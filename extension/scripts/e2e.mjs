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
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const EXT = resolve(import.meta.dirname, '../.output/chrome-mv3');
const SHOTS = resolve(import.meta.dirname, '../../docs/screens');
const DEST = '/tmp/grabbr-e2e';
const HOST = 'fun.staraep.grabbr';
const REAL_MANIFEST = join(homedir(), 'Library/Application Support/Google/Chrome/NativeMessagingHosts', `${HOST}.json`);
const VIDEO = process.env.E2E_URL ?? 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
const scenario = process.argv[2] ?? 'grab';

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
  await panel.locator('section img').first().waitFor({ timeout: 60000 }); // probe finished (thumbnail shown)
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
    const v = player.querySelector('video');
    player.pauseVideo();
    player.seekTo(tt, true);
    await new Promise((r) => setTimeout(r, 800));
    return [v.currentTime, v.paused];
  }, t);
  const markClip = async (a, b) => {
    await yt.waitForSelector('#movie_player video', { timeout: 30000 });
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
  if (scenario === 'upscale') {
    await markClip(60, 62);
    await panel.getByRole('tab', { name: 'Tools' }).click();
    await panel.getByText(/frames · ≈/).waitFor({ timeout: 60000 });
    await panel.getByRole('heading', { name: 'Upscale' }).scrollIntoViewIfNeeded();
    await panel.waitForTimeout(400);
    await panel.screenshot({ path: join(SHOTS, 'p5-upscale.png'), fullPage: true });
    console.log('estimate:', await panel.getByText(/frames · ≈/).innerText());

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
} finally {
  await cleanup();
}

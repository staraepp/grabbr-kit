/**
 * Messages between the extension and the Mac companion (native messaging).
 * Mirror of companion/protocol.py. Documented in docs/protocol.md.
 *
 * ext -> host: HostRequest (always carries an `id`)
 * host -> ext: HostEvent (a `result` echoes the request id; job events carry `jobId`)
 */

export const HOST_NAME = 'fun.staraep.grabbr';
export const PROTOCOL_VERSION = 1;

export type Platform = 'youtube' | 'tiktok';
export type Mode = 'video' | 'audio';
export type VideoQuality = 'best' | '1080' | '720' | '480';
export type VideoFormat = 'mp4_h264' | 'best';
export type AudioFormat = 'wav' | 'mp3' | 'm4a';
export type SubsMode = 'off' | 'srt' | 'embed';

/** Audio tools, applied in this order: trim silence -> speed -> reverb -> fades -> −14 LUFS + 48 kHz. */
export interface AudioOptions {
  format: AudioFormat;
  normalize: boolean;
  trimSilence: boolean;
  /** seconds, 0..10 */
  fadeIn: number;
  fadeOut: number;
  /** 0.5..1.5 */
  speed: number;
  /** 0..1 */
  reverb: number;
  /** on = atempo (same pitch); off = the classic slowed pitch drop */
  pitchLock: boolean;
}

export const DEFAULT_AUDIO: AudioOptions = {
  format: 'wav',
  normalize: true,
  trimSilence: true,
  fadeIn: 0,
  fadeOut: 0,
  speed: 1,
  reverb: 0,
  pitchLock: false,
};

export interface DownloadOptions {
  url: string;
  dest: string;
  mode: Mode;
  video: { quality: VideoQuality; format: VideoFormat };
  audio: AudioOptions;
  subs: SubsMode;
  subLang: string | null;
  subAuto: boolean;
  /** null = whole video; otherwise a frame-accurate clip (seconds). */
  range: { start: number; end: number } | null;
  /** Display-only title until the companion reads the real one. */
  title?: string;
}

export type MarkerDensity = 'every' | 'every2' | 'downbeats';

export interface UpscaleOptions {
  scale: 2 | 4;
  format: 'mp4' | 'prores';
  /** fast = realesr-animevideov3, detailed = upscayl-standard-4x (ncnn) / RealESRGAN_x4plus (torch) */
  model: 'fast' | 'detailed';
  /**
   * auto = Fast on upscayl-ncnn, Detailed on PyTorch MPS (each falls back to the other).
   * topaz = Topaz Video, opt-in only: auto never picks it.
   */
  engine: 'auto' | 'ncnn' | 'torch' | 'topaz';
  /** Topaz model id (e.g. "prob-4") when engine is topaz, else null */
  topazModel: string | null;
}

/** Options for the Tools jobs (stems, AE markers, Edit Pack). */
export interface ToolOptions {
  url: string;
  dest: string;
  /** null = whole video */
  range: { start: number; end: number } | null;
  title?: string;
  density: MarkerDensity;
  sceneCuts: boolean;
  /** Edit Pack video */
  video: { quality: VideoQuality; format: VideoFormat };
  /** Edit Pack WAV at −14 LUFS */
  normalize: boolean;
  upscale: UpscaleOptions;
}

export type LibraryFilter = 'all' | 'video' | 'audio' | 'clips' | 'packs';
export type LibraryKind = 'video' | 'audio' | 'clip' | 'pack' | 'stems' | 'markers' | 'upscale';

export interface LibraryItem {
  id: number;
  jobId: string | null;
  kind: LibraryKind;
  media: 'video' | 'audio' | 'files';
  title: string;
  uploader: string | null;
  url: string | null;
  videoId: string | null;
  platform: Platform | null;
  paths: string[];
  exists: boolean[];
  bpm: number | null;
  key: string | null;
  detail: string;
  /** The request that produced it (minus destination), for Re-export. */
  settings: Partial<DownloadOptions> & Record<string, unknown>;
  createdAt: number;
  thumbnail: string | null;
}

export interface WaveformData {
  duration: number;
  /** 0..255 peak per bucket across the whole video. */
  peaks: number[];
}

export interface AnalysisData {
  bpm: number | null;
  /** e.g. "F# minor" */
  key: string | null;
  altKey: string | null;
  confidence: number | null;
  /** beat times in seconds (first `seconds` of the video) */
  beats: number[];
  downbeats: number[];
  seconds: number;
}

export type HostRequest =
  | { type: 'hello' }
  | { type: 'probe'; url: string }
  | { type: 'pick_folder' }
  | ({ type: 'download' } & DownloadOptions)
  | { type: 'cancel'; jobId: string }
  | { type: 'reveal'; path: string }
  | { type: 'open_logs' }
  | { type: 'update_ytdlp' }
  | { type: 'clear_jobs' }
  | { type: 'notify'; title: string; message: string }
  | { type: 'waveform'; url: string }
  | { type: 'library_query'; q: string; filter: LibraryFilter; offset: number }
  | { type: 'library_delete'; itemId: number }
  | { type: 'get_settings' }
  | { type: 'set_settings'; youtubeCookies: HostSettings['youtubeCookies'] }
  | { type: 'analyze'; url: string }
  | ({ type: 'stems' } & ToolOptions)
  | ({ type: 'markers' } & ToolOptions)
  | ({ type: 'edit_pack' } & ToolOptions)
  | ({ type: 'upscale' } & ToolOptions);

export type HostRequestType = HostRequest['type'];

export interface ToolInfo {
  path: string;
  version: string | null;
}

export interface TopazInfo {
  detected: boolean;
  app: string | null;
  version?: string | null;
  /** false until the command-line path has been verified on this Mac */
  usable: boolean;
  reason?: string;
  licence?: 'floating' | 'account' | 'unknown';
  models?: number;
  modelsDownloaded?: number;
  /** always true: Topaz is only used when picked explicitly */
  optIn?: boolean;
  /** upscale models with weights on disk, e.g. { id: "prob-4", label: "Proteus (prob-4)" } */
  upscalers?: { id: string; label: string }[];
}

/** Companion-side settings (~/.grabbr/settings.json). */
export interface HostSettings {
  /** Off by default. When on, YouTube (only) gets this Chrome profile's cookies. */
  youtubeCookies: { enabled: boolean; profile: string | null };
}

export interface SettingsData {
  settings: HostSettings;
  chromeProfiles: ChromeProfile[];
  /** why chromeProfiles is empty (e.g. macOS privacy), else null */
  chromeProfilesProblem: string | null;
}

export interface ChromeProfile {
  /** profile directory, e.g. "Profile 2" */
  dir: string;
  name: string;
}

export interface Capabilities {
  python: string;
  arch: string;
  ytdlp: string;
  ffmpeg: ToolInfo | null;
  deno: ToolInfo | null;
  topaz: TopazInfo;
  /** librosa installed (BPM/key) */
  analysis?: boolean;
  /** pedalboard installed (reverb) */
  reverb?: boolean;
  /** demucs + htdemucs weights installed */
  stems?: boolean;
  /** beat_this + checkpoint installed (else downbeats are guessed) */
  downbeats?: boolean;
  /** PySceneDetect + OpenCV installed */
  scenes?: boolean;
  upscale?: { ncnn: boolean; ncnnDetailed: boolean; torch: boolean; torchDetailed: boolean; proresHw: boolean };
  executable: string;
}

export interface HelloData {
  hostVersion: string;
  protocol: number;
  capabilities: Capabilities;
  recents: string[];
  jobs: JobSnapshot[];
  logsDir: string;
}

export interface SubtitleOption {
  lang: string;
  label: string;
  auto: boolean;
}

export interface ProbeData {
  url: string;
  platform: Platform;
  id: string;
  title: string;
  uploader: string | null;
  duration: number | null;
  thumbnail: string | null;
  thumbnailUrl: string | null;
  chapters: { start: number | null; end: number | null; title: string | null }[];
  subtitles: SubtitleOption[];
  defaultSubtitle: string | null;
  resolutions: number[];
  fps: number;
  /** portrait video (Shorts, TikTok) */
  vertical?: boolean;
  isLive: boolean;
}

export interface PickFolderData {
  path: string | null;
  recents: string[];
}

export interface ResultDataMap {
  hello: HelloData;
  probe: ProbeData;
  pick_folder: PickFolderData;
  download: { jobId: string; recents: string[] };
  cancel: { cancelled: boolean };
  reveal: Record<string, never>;
  open_logs: Record<string, never>;
  update_ytdlp: { jobId: string };
  clear_jobs: { jobs: JobSnapshot[] };
  notify: Record<string, never>;
  waveform: WaveformData;
  library_query: { items: LibraryItem[]; total: number; offset: number };
  library_delete: Record<string, never>;
  get_settings: SettingsData;
  set_settings: SettingsData;
  analyze: AnalysisData;
  stems: { jobId: string; recents: string[] };
  markers: { jobId: string; recents: string[] };
  edit_pack: { jobId: string; recents: string[] };
  upscale: { jobId: string; recents: string[] };
}

export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled' | 'interrupted';
export type JobKind = 'download' | 'update_ytdlp' | 'stems' | 'markers' | 'edit_pack' | 'upscale';

export interface ErrorInfo {
  message: string;
  hint?: string | null;
}

export interface JobSnapshot {
  id: string;
  kind: JobKind;
  title: string;
  detail: string;
  url: string | null;
  status: JobStatus;
  stage: string;
  percent: number | null;
  eta: number | null;
  paths: string[];
  error: ErrorInfo | null;
  createdAt: number;
  finishedAt: number | null;
}

export type HostEvent =
  | { type: 'result'; id: string | null; ok: true; data: unknown }
  | { type: 'result'; id: string | null; ok: false; error: ErrorInfo }
  | { type: 'job'; job: JobSnapshot }
  | { type: 'progress'; jobId: string; stage: string; percent: number | null; eta: number | null }
  | { type: 'done'; jobId: string; paths: string[] }
  | { type: 'error'; jobId: string; message: string; hint: string | null }
  | { type: 'cancelled'; jobId: string }
  | { type: 'notice'; code: string; message: string };

export const ACTIVE_STATUSES: readonly JobStatus[] = ['queued', 'running'];

export function isActive(job: JobSnapshot): boolean {
  return ACTIVE_STATUSES.includes(job.status);
}

/** Apply one host event to the job list (pure; used by the background worker). */
export function applyJobEvent(jobs: JobSnapshot[], event: HostEvent): JobSnapshot[] {
  const patch = (jobId: string, fn: (job: JobSnapshot) => JobSnapshot) =>
    jobs.map((job) => (job.id === jobId ? fn(job) : job));
  switch (event.type) {
    case 'job': {
      const exists = jobs.some((j) => j.id === event.job.id);
      return exists ? patch(event.job.id, () => event.job) : [event.job, ...jobs];
    }
    case 'progress':
      return patch(event.jobId, (job) => ({
        ...job,
        status: 'running',
        stage: event.stage,
        percent: event.percent,
        eta: event.eta,
      }));
    case 'done':
      return patch(event.jobId, (job) => ({
        ...job,
        status: 'done',
        stage: 'Done',
        percent: 100,
        eta: null,
        paths: event.paths,
        finishedAt: Date.now() / 1000,
      }));
    case 'error':
      return patch(event.jobId, (job) => ({
        ...job,
        status: 'error',
        stage: 'Failed',
        eta: null,
        error: { message: event.message, hint: event.hint },
        finishedAt: Date.now() / 1000,
      }));
    case 'cancelled':
      return patch(event.jobId, (job) => ({
        ...job,
        status: 'cancelled',
        stage: 'Cancelled',
        eta: null,
        finishedAt: Date.now() / 1000,
      }));
    default:
      return jobs;
  }
}

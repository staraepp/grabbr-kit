import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { isComplete, timecode, type ClipMarks } from '@/lib/clip';
import type { Capabilities, MarkerDensity, ProbeData, UpscaleOptions } from '@/lib/protocol';
import type { LiveStatus } from '@/lib/live/upscaler';
import type { GrabPrefs } from '@/lib/settings';
import { formatLongDuration, LONG_UPSCALE_SECONDS, planUpscale, resolveEngine, sourceSize } from '@/lib/upscale';
import { ChipGroup, QuietButton, Segmented, Switch } from '../controls';
import { AlertIcon, CheckIcon, MarkersIcon, PackIcon, StemsIcon, UpscaleIcon } from '../icons';
import { LiquidGlass } from '../LiquidGlass';
import { PRESS_SQUISH, SPRING_PRESS } from '../motion';
import styles from './tools.module.css';

export type ToolKind = 'edit_pack' | 'stems' | 'markers' | 'upscale';

const ENGINE_LABEL = { ncnn: 'upscayl-ncnn', torch: 'PyTorch MPS' } as const satisfies Record<'ncnn' | 'torch', string>;


const DENSITIES: readonly { value: MarkerDensity; label: string; title: string }[] = [
  { value: 'every', label: 'Every beat', title: 'A marker on every beat, bars labelled' },
  { value: 'every2', label: 'Every 2nd', title: 'Every other beat (downbeats always kept)' },
  { value: 'downbeats', label: 'Downbeats', title: 'Only the first beat of each bar' },
];

export function ToolsMode({
  prefs,
  onPrefs,
  marks,
  caps,
  disabled,
  busy,
  onRun,
  saveLine,
  probe,
  live,
  onLive,
}: {
  prefs: GrabPrefs;
  onPrefs: (fn: (p: GrabPrefs) => GrabPrefs) => void;
  marks: ClipMarks;
  caps: Capabilities | undefined;
  disabled: boolean;
  busy: ToolKind | null;
  onRun: (kind: ToolKind) => void;
  saveLine: ReactNode;
  probe: ProbeData | null;
  /** Live in-tab upscale state, streamed from the page (null until the page answers). */
  live: LiveStatus | null;
  onLive: (on: boolean) => void;
}) {
  const t = prefs.tools;
  const setTools = (patch: Partial<GrabPrefs['tools']>) => onPrefs((p) => ({ ...p, tools: { ...p.tools, ...patch } }));
  const hasClip = isComplete(marks);
  const onClip = hasClip && t.source === 'clip';
  const clipLabel = hasClip ? `Clip ${timecode(marks.in).replace(/\.\d+$/, '')}–${timecode(marks.out).replace(/\.\d+$/, '')}` : 'Clip';
  const stemsReady = caps?.stems !== false;
  const scenesReady = caps?.scenes !== false;
  const q = prefs.video.quality === 'best' ? 'Best' : `${prefs.video.quality}p`;

  return (
    <div className="flex flex-col gap-3">
      <Segmented<'clip' | 'video'>
        label="Tools work on"
        value={onClip ? 'clip' : 'video'}
        options={[
          { value: 'clip', label: clipLabel, disabled: !hasClip, title: hasClip ? 'Use the In/Out from the Clip tab' : 'Set In and Out in the Clip tab first' },
          { value: 'video', label: 'Whole video' },
        ]}
        onChange={(source) => setTools({ source })}
      />

      <LiquidGlass variant="hero" refract radius={22} className="flex flex-col gap-3 p-3.5" as="section" aria-labelledby="pack-title">
        <div className="flex items-center gap-3">
          <span className={`${styles.tile} ${styles.tileWarm}`}>
            <PackIcon size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <h3 id="pack-title" className="text-[14.5px] font-semibold text-ink">
              Edit Pack
            </h3>
            <p className="text-[12px] text-ink-2">One click, one folder</p>
          </div>
        </div>
        <ul className="flex flex-wrap gap-1.5" aria-label="What goes in the pack">
          <PackItem>{onClip ? `${clipLabel} · ${q}` : `Whole video · ${q}`}</PackItem>
          <PackItem>{prefs.audio.normalize ? 'WAV 48k' : 'WAV'}</PackItem>
          <PackItem>AE markers</PackItem>
        </ul>
        <motion.button
          type="button"
          className={styles.packButton}
          disabled={disabled || busy !== null}
          aria-busy={busy === 'edit_pack' || undefined}
          onClick={() => onRun('edit_pack')}
          whileTap={disabled || busy !== null ? undefined : PRESS_SQUISH}
          transition={SPRING_PRESS}
        >
          <PackIcon size={18} />
          Build Edit Pack
        </motion.button>
      </LiquidGlass>

      <LiquidGlass variant="glass" radius={22} className="flex flex-col gap-3 p-3.5" as="section" aria-label="Editor tools">
        <ToolRow
          icon={<StemsIcon size={19} />}
          title="Stems"
          sub={stemsReady ? 'Vocals + instrumental · runs on your Mac' : 'Needs the stem model. Run ./install.sh again.'}
          action={
            <QuietButton onClick={() => onRun('stems')} disabled={disabled || busy !== null || !stemsReady} aria-busy={busy === 'stems' || undefined} aria-label="Split stems">
              Split
            </QuietButton>
          }
        />
        <div className={styles.divider} />
        <ToolRow
          icon={<MarkersIcon size={19} />}
          warm
          title="AE markers"
          sub=".jsx + copy to AE Inbox"
          action={
            <QuietButton onClick={() => onRun('markers')} disabled={disabled || busy !== null} aria-busy={busy === 'markers' || undefined} aria-label="Export AE markers">
              Export
            </QuietButton>
          }
        />
        <Segmented label="Marker density" value={t.density} options={DENSITIES} onChange={(density) => setTools({ density })} />
        <Switch
          label="Scene-cut markers too"
          description={scenesReady ? 'CUT markers where the shot changes' : 'Needs PySceneDetect. Run ./install.sh again.'}
          checked={t.sceneCuts && scenesReady}
          disabled={!scenesReady}
          onChange={(sceneCuts) => setTools({ sceneCuts })}
        />
        {caps?.downbeats === false ? <p className="text-[11.5px] text-warm-text">Downbeats are guessed (every 4th beat) until install.sh adds beat_this.</p> : null}
        <div className={styles.divider} />
        <UpscaleSection
          options={t.upscale}
          onChange={(patch) => setTools({ upscale: { ...t.upscale, ...patch } })}
          caps={caps}
          probe={probe}
          quality={prefs.video.quality}
          seconds={onClip && marks.in !== null && marks.out !== null ? marks.out - marks.in : (probe?.duration ?? null)}
          disabled={disabled || busy !== null}
          busy={busy === 'upscale'}
          onRun={() => onRun('upscale')}
        />
        <Switch
          label="Live upscale in tab"
          description={liveLine(live)}
          checked={live?.state === 'on' || live?.state === 'starting'}
          disabled={live === null}
          onChange={onLive}
        />
      </LiquidGlass>
      {saveLine}
    </div>
  );
}

function liveLine(live: LiveStatus | null): string {
  if (!live) return 'Waiting for the video page…';
  switch (live.state) {
    case 'off':
      return 'Experimental. Sharpens the video as it plays, on your GPU. Nothing is saved.';
    case 'starting':
      return 'Starting…';
    case 'on':
      return live.source === live.output
        ? `On · ${live.source}, sharpened at its own size (it's shown smaller than that)`
        : `On · ${live.source} → ${live.output} (Anime4K-style, WebGPU)`;
    case 'unavailable':
      return live.message;
  }
}

function PackItem({ children }: { children: ReactNode }) {
  return (
    <li className={styles.packItem}>
      <CheckIcon size={13} />
      <span className="num">{children}</span>
    </li>
  );
}

function ToolRow({ icon, title, sub, action, warm }: { icon: ReactNode; title: string; sub: string; action: ReactNode; warm?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <span className={`${styles.tile} ${warm ? styles.tileWarm : ''}`}>{icon}</span>
      <div className="min-w-0 flex-1">
        <h3 className="text-[13.5px] font-semibold text-ink">{title}</h3>
        <p className="text-[11.5px] leading-snug text-ink-2">{sub}</p>
      </div>
      {action}
    </div>
  );
}

function UpscaleSection({
  options,
  onChange,
  caps,
  probe,
  quality,
  seconds,
  disabled,
  busy,
  onRun,
}: {
  options: UpscaleOptions;
  onChange: (patch: Partial<UpscaleOptions>) => void;
  caps: Capabilities | undefined;
  probe: ProbeData | null;
  quality: GrabPrefs['video']['quality'];
  seconds: number | null;
  disabled: boolean;
  busy: boolean;
  onRun: () => void;
}) {
  const up = caps?.upscale;
  const topaz = caps?.topaz;
  const topazModels = topaz?.usable ? (topaz.upscalers ?? []) : [];
  const engine = resolveEngine(options, up, topaz);
  const onTopaz = options.engine === 'topaz';
  const bothEngines = !!up && (up.ncnn || up.ncnnDetailed) && (up.torch || up.torchDetailed);
  const best = probe?.resolutions.length ? Math.max(...probe.resolutions) : 720;
  const short = quality === 'best' ? best : Math.min(Number(quality), best);
  const plan = engine && seconds ? planUpscale(options, engine, { ...sourceSize(short, !!probe?.vertical), fps: probe?.fps ?? 30, duration: seconds }) : null;
  const long = !!plan && !plan.tooBig && plan.seconds > LONG_UPSCALE_SECONDS;
  const engineName = engine === 'topaz' ? `Topaz ${options.topazModel}` : engine ? ENGINE_LABEL[engine] : '';

  const engines: { value: UpscaleOptions['engine']; label: string; title: string }[] = [
    { value: 'auto', label: 'Auto', title: 'Fast on upscayl-ncnn, Detailed on PyTorch MPS' },
    ...(bothEngines
      ? [
          { value: 'ncnn' as const, label: 'ncnn', title: 'upscayl-ncnn (Vulkan on Metal), built for arm64' },
          { value: 'torch' as const, label: 'MPS', title: 'Real-ESRGAN in PyTorch on the Apple GPU' },
        ]
      : []),
    ...(topazModels.length ? [{ value: 'topaz' as const, label: 'Topaz', title: 'Opt-in: Topaz Video, run offline in a no-network sandbox' }] : []),
  ];

  return (
    <section className="flex flex-col gap-3" aria-labelledby="upscale-title">
      <div className="flex items-center gap-3">
        <span className={styles.tile}>
          <UpscaleIcon size={19} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id="upscale-title" className="text-[13.5px] font-semibold text-ink">
            Upscale
          </h3>
          <p className="text-[11.5px] leading-snug text-ink-2">Background job · can take a while</p>
        </div>
        <QuietButton onClick={onRun} disabled={disabled || !engine || !plan || plan.tooBig} aria-busy={busy || undefined} aria-label="Queue upscale">
          {long ? 'Queue anyway' : 'Queue'}
        </QuietButton>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Segmented<'2' | '4'>
          label="Upscale factor"
          value={String(options.scale) as '2' | '4'}
          options={[
            { value: '2', label: '2×' },
            { value: '4', label: '4×' },
          ]}
          onChange={(v) => onChange({ scale: v === '4' ? 4 : 2 })}
        />
        <Segmented<UpscaleOptions['format']>
          label="Upscale output format"
          value={options.format}
          options={[
            { value: 'mp4', label: 'MP4', title: 'H.264, high bitrate' },
            { value: 'prores', label: 'ProRes', title: up?.proresHw ? 'ProRes 422 on the Apple media engine' : 'ProRes 422 (software encoder)' },
          ]}
          onChange={(format) => onChange({ format })}
        />
      </div>
      {engines.length > 1 ? (
        <Segmented<UpscaleOptions['engine']>
          label="Upscale engine"
          value={options.engine}
          options={engines}
          onChange={(next) => onChange(next === 'topaz' ? { engine: next, topazModel: options.topazModel ?? topazModels[0]?.id ?? null } : { engine: next })}
        />
      ) : null}
      {onTopaz ? (
        <div className="flex flex-col gap-2">
          <ChipGroup<string>
            label="Topaz model"
            value={options.topazModel ?? ''}
            options={topazModels.map((m) => ({ value: m.id, label: m.label }))}
            onChange={(topazModel) => onChange({ topazModel })}
          />
          <p className="text-[11px] leading-snug text-ink-2">Opt-in. Topaz Video runs offline in a no-network sandbox, because it ignores its own “don’t download” flag.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <Segmented<UpscaleOptions['model']>
            label="Upscale model"
            value={options.model}
            options={[
              { value: 'fast', label: 'Fast', title: 'realesr-animevideov3: clean edges, quick' },
              { value: 'detailed', label: 'Detailed', title: 'Real-ESRGAN x4plus class: restores texture, much slower. Best for short clips and stills.' },
            ]}
            onChange={(model) => onChange({ model })}
          />
          <p className="text-[11px] leading-snug text-ink-2">
            Detailed is best for short clips / stills: it takes seconds per frame.
          </p>
        </div>
      )}
      <p className={`num flex items-start gap-1.5 text-[11.5px] leading-snug ${long || plan?.tooBig ? 'text-warm-text' : 'text-ink-2'}`} aria-live="polite">
        {long || plan?.tooBig ? (
          <span className="mt-px flex-none">
            <AlertIcon size={14} />
          </span>
        ) : null}
        <span>
          {!engine
            ? onTopaz
              ? 'Pick a Topaz model.'
              : 'No upscaler for this model/engine yet. Run ./install.sh.'
            : !plan
              ? 'The time estimate appears once the video has been read.'
              : plan.tooBig
                ? `${plan.width}×${plan.height} is bigger than 8K. Pick 2× or a lower quality in the Video tab.`
                : `${short}p → ${Math.min(plan.width, plan.height)}p · ${plan.frames.toLocaleString()} frames · ≈ ${formatLongDuration(plan.seconds)} on ${engineName}${
                    long ? '. That’s over 10 minutes: try Fast, 2× or a shorter clip.' : ''
                  }`}
        </span>
      </p>
      {topaz?.detected && !topaz.usable ? (
        <p className="text-[11px] leading-snug text-ink-2" title={topaz.reason}>
          {topaz.app?.replace(/\.app$/, '')} {topaz.version ?? ''} found · off: {topaz.reason ?? 'not usable'}
        </p>
      ) : null}
    </section>
  );
}


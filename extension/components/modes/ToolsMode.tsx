import type { ReactNode } from 'react';
import { isComplete, timecode, type ClipMarks } from '@/lib/clip';
import type { Capabilities, MarkerDensity } from '@/lib/protocol';
import type { GrabPrefs } from '@/lib/settings';
import { QuietButton, Segmented, Switch } from '../controls';
import { CheckIcon, MarkersIcon, PackIcon, StemsIcon } from '../icons';
import { LiquidGlass } from '../LiquidGlass';
import styles from './tools.module.css';

export type ToolKind = 'edit_pack' | 'stems' | 'markers';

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
}: {
  prefs: GrabPrefs;
  onPrefs: (fn: (p: GrabPrefs) => GrabPrefs) => void;
  marks: ClipMarks;
  caps: Capabilities | undefined;
  disabled: boolean;
  busy: ToolKind | null;
  onRun: (kind: ToolKind) => void;
  saveLine: ReactNode;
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
        <button type="button" className={styles.packButton} disabled={disabled || busy !== null} aria-busy={busy === 'edit_pack' || undefined} onClick={() => onRun('edit_pack')}>
          <PackIcon size={18} />
          Build Edit Pack
        </button>
      </LiquidGlass>

      <LiquidGlass variant="glass" radius={22} className="flex flex-col gap-3 p-3.5" as="section" aria-label="Editor tools">
        <ToolRow
          icon={<StemsIcon size={19} />}
          title="Stems"
          sub={stemsReady ? 'Vocals + instrumental · runs on your Mac' : 'Needs the stem model. Run ./install.sh again.'}
          action={
            <QuietButton onClick={() => onRun('stems')} disabled={disabled || busy !== null || !stemsReady} aria-busy={busy === 'stems' || undefined}>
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
            <QuietButton onClick={() => onRun('markers')} disabled={disabled || busy !== null} aria-busy={busy === 'markers' || undefined}>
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
      </LiquidGlass>
      {saveLine}
    </div>
  );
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

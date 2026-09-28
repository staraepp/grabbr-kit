import type { ProbeData, SubsMode, SubtitleOption, VideoFormat, VideoQuality } from '@/lib/protocol';
import type { GrabPrefs } from '@/lib/settings';
import { ChipGroup, Segmented } from '../controls';

const QUALITIES: readonly { value: VideoQuality; label: string }[] = [
  { value: 'best', label: 'Best' },
  { value: '1080', label: '1080p' },
  { value: '720', label: '720p' },
  { value: '480', label: '480p' },
];

const FORMATS: readonly { value: VideoFormat; label: string; title: string }[] = [
  { value: 'mp4_h264', label: 'MP4 · H.264', title: 'H.264 + AAC in MP4: imports cleanly into After Effects and Premiere' },
  { value: 'best', label: 'Best codec', title: 'Highest quality stream (VP9/AV1 possible), MP4 or MKV' },
];

export function VideoMode({
  prefs,
  probe,
  subLang,
  onPrefs,
  onSubLang,
}: {
  prefs: GrabPrefs;
  probe: ProbeData | null;
  subLang: string | null;
  onPrefs: (fn: (p: GrabPrefs) => GrabPrefs) => void;
  onSubLang: (lang: string) => void;
}) {
  const maxRes = probe?.resolutions.length ? Math.max(...probe.resolutions) : null;
  const wanted = prefs.video.quality === 'best' ? Infinity : Number(prefs.video.quality);
  const subs: SubtitleOption[] = probe?.subtitles ?? [];
  const noSubs = probe !== null && subs.length === 0;

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2">
        <h3 className="micro-label">Quality</h3>
        <ChipGroup
          label="Quality"
          value={prefs.video.quality}
          options={QUALITIES}
          onChange={(quality) => onPrefs((p) => ({ ...p, video: { ...p.video, quality } }))}
        />
        {maxRes !== null && wanted !== Infinity && maxRes < wanted ? (
          <p className="text-[12px] text-ink-2">
            This video tops out at <span className="num">{maxRes}p</span>; you’ll get that.
          </p>
        ) : null}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="micro-label">Format</h3>
        <ChipGroup
          label="Format"
          value={prefs.video.format}
          options={FORMATS}
          onChange={(format) => onPrefs((p) => ({ ...p, video: { ...p.video, format } }))}
        />
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="micro-label">Subtitles</h3>
        <Segmented<SubsMode>
          label="Subtitles"
          value={noSubs ? 'off' : prefs.subs}
          options={[
            { value: 'off', label: 'Off' },
            { value: 'srt', label: 'Save .srt', disabled: noSubs, title: noSubs ? 'No subtitles on this video' : undefined },
            { value: 'embed', label: 'Embed', disabled: noSubs, title: noSubs ? 'No subtitles on this video' : undefined },
          ]}
          onChange={(value) => onPrefs((p) => ({ ...p, subs: value }))}
        />
        {!noSubs && prefs.subs !== 'off' && subs.length > 1 ? (
          <ChipGroup
            label="Subtitle language"
            value={subLang ?? subs[0]!.lang}
            options={subs.slice(0, 8).map((s) => ({ value: s.lang, label: s.label }))}
            onChange={onSubLang}
          />
        ) : null}
        {noSubs ? <p className="text-[12px] text-ink-2">No subtitles on this video.</p> : null}
      </section>
    </div>
  );
}

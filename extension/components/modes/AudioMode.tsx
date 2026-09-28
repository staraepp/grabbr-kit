import type { AudioFormat } from '@/lib/protocol';
import type { GrabPrefs } from '@/lib/settings';
import { Segmented } from '../controls';

const FORMATS: readonly { value: AudioFormat; label: string; title: string }[] = [
  { value: 'wav', label: 'WAV', title: 'Uncompressed, editor-ready' },
  { value: 'mp3', label: 'MP3 320', title: 'MP3 at 320 kbps' },
  { value: 'm4a', label: 'M4A', title: 'Original AAC audio, no re-encode' },
];

export const AUDIO_LABEL: Record<AudioFormat, string> = { wav: 'WAV', mp3: 'MP3 320', m4a: 'M4A' };

export function AudioMode({ prefs, onPrefs }: { prefs: GrabPrefs; onPrefs: (fn: (p: GrabPrefs) => GrabPrefs) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2">
        <h3 className="micro-label">Format</h3>
        <Segmented
          label="Audio format"
          value={prefs.audio.format}
          options={FORMATS}
          onChange={(format) => onPrefs((p) => ({ ...p, audio: { format } }))}
        />
      </section>
    </div>
  );
}

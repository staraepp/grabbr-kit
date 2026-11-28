/** Small display helpers (pure). */

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '--:--';
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

export function formatEta(seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s left`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min left`;
  return `${(seconds / 3600).toFixed(1)} h left`;
}

/** "/Users/me/Movies/AE/Edit-04" -> "AE/Edit-04": at most the last two folder names, relative to home. */
export function folderLabel(path: string, home?: string): string {
  const trimmed = path.replace(/\\/g, '/').replace(/\/+$/, '');
  const homeDir = home?.replace(/\\/g, '/').replace(/\/+$/, '');
  if (homeDir && trimmed === homeDir) return '~';
  const rel = homeDir && trimmed.startsWith(`${homeDir}/`) ? trimmed.slice(homeDir.length + 1) : trimmed;
  const parts = rel.split('/').filter(Boolean);
  if (parts.length === 0) return '/';
  return parts.slice(-2).join('/');
}

/** ~/.grabbr/logs -> the user's home folder (the companion reports its logs path in hello). */
export function homeFromLogsDir(logsDir: string | undefined): string | undefined {
  return logsDir?.replace(/\\/g, '/').replace(/\/\.grabbr\/logs\/?$/, '');
}

export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** Tab titles carry the site name; strip it for display while probing. */
export function cleanTabTitle(title: string): string {
  return title.replace(/^\(\d+\)\s*/, '').replace(/\s*[-|]\s*(YouTube|TikTok)\s*$/i, '').trim();
}

/** yt-dlp errors are long ("[youtube] id: Sign in … See https://…"): keep the first sentence. */
export function shortError(message: string, max = 120): string {
  const plain = message.replace(/^ERROR:\s*/i, '').replace(/^\[[\w:]+\]\s*[\w-]+:\s*/, '');
  const first = plain.split(/(?<=\.)\s/)[0] ?? plain;
  return first.length > max ? `${first.slice(0, max - 1).trimEnd()}…` : first;
}

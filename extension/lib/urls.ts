/**
 * URL allowlist. Mirror of companion/security.py: single YouTube videos
 * (watch, shorts, youtu.be) and single TikTok videos only.
 */
import type { Platform } from './protocol';

export interface SupportedUrl {
  platform: Platform;
  videoId: string;
  canonical: string;
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const TT_PATH = /^\/@([A-Za-z0-9._-]{1,64})\/video\/(\d{5,25})\/?$/;
const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const TT_HOSTS = new Set(['tiktok.com', 'www.tiktok.com', 'm.tiktok.com']);

const youtube = (videoId: string): SupportedUrl => ({
  platform: 'youtube',
  videoId,
  canonical: `https://www.youtube.com/watch?v=${videoId}`,
});

export function parseSupportedUrl(raw: string | undefined | null): SupportedUrl | null {
  if (!raw || raw.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '80' && url.port !== '443') return null;
  const host = url.hostname.toLowerCase();

  if (YT_HOSTS.has(host)) {
    let id = '';
    if (url.pathname === '/watch') id = url.searchParams.get('v') ?? '';
    else if (url.pathname.startsWith('/shorts/')) id = url.pathname.slice('/shorts/'.length).replace(/\/+$/, '');
    else return null;
    return YT_ID.test(id) ? youtube(id) : null;
  }
  if (host === 'youtu.be') {
    const id = url.pathname.replace(/^\/+|\/+$/g, '');
    return YT_ID.test(id) ? youtube(id) : null;
  }
  if (TT_HOSTS.has(host)) {
    const m = TT_PATH.exec(url.pathname);
    if (!m) return null;
    const [, user, id] = m;
    return { platform: 'tiktok', videoId: id!, canonical: `https://www.tiktok.com/@${user}/video/${id}` };
  }
  return null;
}

export const PLATFORM_LABEL: Record<Platform, string> = { youtube: 'YouTube', tiktok: 'TikTok' };

/**
 * Finding the site's main <video> and its player box. Class names on these
 * sites change often, so every adapter falls back to "the largest visible
 * video, preferring one that's playing".
 */

export interface SiteAdapter {
  site: 'youtube' | 'tiktok';
  findVideo(): HTMLVideoElement | null;
  /** Element the overlay is anchored in (must be positioned). */
  container(video: HTMLVideoElement): HTMLElement | null;
  /** True when the site has hidden its own controls (we hide the pill too). */
  controlsHidden(container: HTMLElement): boolean;
  /** The site's scrubber, for the in/out markers. */
  scrubber(container: HTMLElement): HTMLElement | null;
}

function visibleArea(el: Element): number {
  const r = el.getBoundingClientRect();
  const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
  const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
  return w * h;
}

export function largestVisibleVideo(root: ParentNode = document): HTMLVideoElement | null {
  let best: HTMLVideoElement | null = null;
  let bestScore = 0;
  for (const v of root.querySelectorAll('video')) {
    const area = visibleArea(v);
    if (area < 120 * 90) continue;
    const score = area * (v.paused ? 1 : 2);
    if (score > bestScore) {
      best = v;
      bestScore = score;
    }
  }
  return best;
}

function positionedAncestor(el: HTMLElement, maxDepth = 5): HTMLElement | null {
  const target = el.getBoundingClientRect();
  let node: HTMLElement | null = el.parentElement;
  for (let i = 0; node && i < maxDepth; i++, node = node.parentElement) {
    if (getComputedStyle(node).position === 'static') continue;
    const r = node.getBoundingClientRect();
    const overlap = Math.min(r.right, target.right) - Math.max(r.left, target.left);
    if (overlap > target.width * 0.8 && r.height >= target.height * 0.8) return node;
  }
  return el.parentElement;
}

export const youtubeAdapter: SiteAdapter = {
  site: 'youtube',
  findVideo() {
    if (location.pathname.startsWith('/shorts/')) {
      const active = document.querySelector<HTMLVideoElement>('ytd-reel-video-renderer[is-active] video, #shorts-player video');
      if (active && visibleArea(active) > 0) return active;
    } else {
      const main = document.querySelector<HTMLVideoElement>('#movie_player video.html5-main-video');
      if (main) return main;
    }
    return largestVisibleVideo();
  },
  container(video) {
    return video.closest<HTMLElement>('.html5-video-player') ?? positionedAncestor(video);
  },
  controlsHidden(container) {
    return container.classList.contains('ytp-autohide');
  },
  scrubber(container) {
    return container.querySelector<HTMLElement>('.ytp-progress-bar');
  },
};

export const tiktokAdapter: SiteAdapter = {
  site: 'tiktok',
  findVideo: () => largestVisibleVideo(),
  container: (video) => positionedAncestor(video),
  controlsHidden: () => false, // TikTok: the overlay shows on hover instead
  scrubber: () => null,
};

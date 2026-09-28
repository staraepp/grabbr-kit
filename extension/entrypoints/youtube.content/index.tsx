import '@/components/player/overlay.css';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { runPlayerContentScript } from '@/lib/content';
import { youtubeAdapter } from '@/lib/pageplayer';

// Match the whole site: YouTube is an SPA, so the script must already be there
// when you navigate from the home page to a video.
export default defineContentScript({
  matches: ['*://www.youtube.com/*', '*://m.youtube.com/*', '*://music.youtube.com/*'],
  runAt: 'document_idle',
  cssInjectionMode: 'ui',
  main(ctx) {
    runPlayerContentScript(ctx, youtubeAdapter);
  },
});

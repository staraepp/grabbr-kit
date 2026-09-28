import '@/components/player/overlay.css';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { runPlayerContentScript } from '@/lib/content';
import { tiktokAdapter } from '@/lib/pageplayer';

export default defineContentScript({
  matches: ['*://www.tiktok.com/*', '*://m.tiktok.com/*'],
  runAt: 'document_idle',
  cssInjectionMode: 'ui',
  main(ctx) {
    runPlayerContentScript(ctx, tiktokAdapter);
  },
});

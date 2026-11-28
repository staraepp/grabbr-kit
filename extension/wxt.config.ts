import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const KEY_FILE = resolve(HERE, '.grabbr-key');

/** Public half of the key install.sh generated: it pins the extension ID the native host trusts. */
function manifestKey(): string {
  if (!existsSync(KEY_FILE)) {
    throw new Error(`Missing ${KEY_FILE}. Run install.cmd (Windows) or ./install.sh (Mac) from ${REPO} first; it creates the extension key.`);
  }
  return readFileSync(KEY_FILE, 'utf8').trim();
}

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'GRABBR',
    description: 'Grab video and audio from YouTube and TikTok into edit-ready files. Personal, local-only.',
    key: manifestKey(),
    minimum_chrome_version: '116',
    action: { default_title: 'GRABBR' },
    // `commands` is a manifest key, not a permission, so it isn't listed here.
    permissions: ['sidePanel', 'nativeMessaging', 'storage', 'activeTab'],
    host_permissions: ['*://*.youtube.com/*', '*://youtu.be/*', '*://*.tiktok.com/*'],
    commands: {
      'grab-now': {
        suggested_key: { default: 'Alt+Shift+Y' },
        description: 'Grab with the last-used settings',
      },
      'mark-in': {
        suggested_key: { default: 'Alt+Shift+I' },
        description: 'Clip: set In at the playhead',
      },
      'mark-out': {
        suggested_key: { default: 'Alt+Shift+O' },
        description: 'Clip: set Out at the playhead',
      },
    },
  },
  vite: () => ({
    plugins: [tailwindcss()],
    define: {
      __GRABBR_REPO__: JSON.stringify(REPO),
    },
  }),
  dev: { reloadCommand: false },
  webExt: { disabled: true },
});

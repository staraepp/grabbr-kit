import { useState } from 'react';
import { browser } from 'wxt/browser';
import type { HostStatus } from '@/lib/messages';
import { QuietButton } from './controls';
import { CopyIcon, PlugIcon, RefreshIcon } from './icons';
import { LiquidGlass } from './LiquidGlass';

const WINDOWS = navigator.userAgent.includes('Windows');
const HOST_LOG = WINDOWS ? '%USERPROFILE%\\.grabbr\\logs\\host.log' : '~/.grabbr/logs/host.log';

function explain(status: HostStatus): { title: string; body: string; command: string | null } {
  const install = WINDOWS ? `cd /d "${__GRABBR_REPO__}" && install.cmd` : `cd "${__GRABBR_REPO__}" && ./install.sh`;
  switch (status.kind) {
    case 'missing':
      return {
        title: 'The GRABBR companion isn’t installed',
        body: 'GRABBR does its downloading with a small helper on your computer. Run the installer, then press Try again.',
        command: install,
      };
    case 'forbidden':
      return {
        title: 'The companion doesn’t recognise this extension',
        body: `Chrome refused the connection because this extension’s ID (${browser.runtime.id}) isn’t in the companion’s allow-list. Run the installer again, then reload GRABBR in chrome://extensions.`,
        command: install,
      };
    case 'failed':
      return {
        title: 'The companion won’t start',
        body: `Chrome found the companion but couldn’t launch it (usually a missing Python environment). Re-run the installer. Details go to ${HOST_LOG}.`,
        command: install,
      };
    case 'disconnected':
      return {
        title: 'The companion stopped',
        body: `GRABBR is reconnecting on its own. If this keeps happening, check ${HOST_LOG}.`,
        command: null,
      };
    default:
      return { title: 'Connecting to the companion…', body: '', command: null };
  }
}

export function CompanionMissing({ status, onRetry }: { status: HostStatus; onRetry: () => void }) {
  const { title, body, command } = explain(status);
  const [copied, setCopied] = useState(false);
  const detail = 'message' in status ? status.message : null;

  const copy = async () => {
    if (!command) return;
    await navigator.clipboard.writeText(command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <LiquidGlass variant="hero" refract radius={20} className="flex flex-col gap-3 p-4" as="section">
      <div className="flex items-center gap-3">
        <span className="grid size-11 flex-none place-items-center rounded-2xl bg-[rgba(255,138,61,0.16)] text-warm-text">
          <PlugIcon size={22} />
        </span>
        <h2 className="text-[15px] leading-snug font-semibold text-ink" role="alert">
          {title}
        </h2>
      </div>
      {body && <p className="text-[13px] leading-relaxed text-ink-2">{body}</p>}
      {command && (
        <div className="flex items-stretch gap-2">
          <code className="num min-w-0 flex-1 rounded-xl bg-[#0e1b33] px-3 py-2.5 text-[11.5px] leading-relaxed break-all text-[#dbe6ff]">
            {command}
          </code>
          <button
            type="button"
            onClick={() => void copy()}
            className="grid w-11 flex-none place-items-center rounded-xl bg-white text-blue-text shadow-sm"
            aria-label={copied ? 'Copied' : 'Copy command'}
            title={copied ? 'Copied' : 'Copy command'}
          >
            <CopyIcon size={17} />
          </button>
        </div>
      )}
      {detail && <p className="num text-[11px] text-ink-2">Chrome said: {detail}</p>}
      <div>
        <QuietButton onClick={onRetry}>
          <RefreshIcon size={15} />
          Try again
        </QuietButton>
      </div>
      <span className="sr-only" aria-live="polite">
        {copied ? 'Command copied' : ''}
      </span>
    </LiquidGlass>
  );
}

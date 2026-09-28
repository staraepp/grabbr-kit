/** Custom inline stroke icons: 24px grid, 1.8px stroke, round caps and joins. No emoji anywhere. */
import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Icon({ size = 18, children, ...rest }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export const DownloadIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 4v11" />
    <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
    <path d="M5 19.5h14" />
  </Icon>
);

export const VideoIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="5.5" width="17" height="13" rx="3" />
    <path d="m10.5 9.5 4 2.5-4 2.5z" />
  </Icon>
);

export const AudioIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 18V6.5l10-2V16" />
    <circle cx="6.5" cy="18" r="2.5" />
    <circle cx="16.5" cy="16" r="2.5" />
  </Icon>
);

export const ClipIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="6.5" cy="7" r="2.5" />
    <circle cx="6.5" cy="17" r="2.5" />
    <path d="M8.6 8.4 19.5 17.5" />
    <path d="M8.6 15.6 19.5 6.5" />
  </Icon>
);

export const ToolsIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M14.5 4.5a4 4 0 0 0-5 5L4.2 14.8a1.8 1.8 0 0 0 2.5 2.5L12 12a4 4 0 0 0 5-5l-2.4 2.4-2.1-.5-.5-2.1z" />
    <path d="m16.5 15.5 3 3" />
    <path d="m14.5 17.5 3 3" />
  </Icon>
);

export const LibraryIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4" y="4" width="16" height="5" rx="1.6" />
    <rect x="4" y="11" width="16" height="4" rx="1.4" />
    <path d="M5.5 19h13" />
  </Icon>
);

export const FolderIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
  </Icon>
);

export const CloseIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m7 7 10 10" />
    <path d="M17 7 7 17" />
  </Icon>
);

export const CheckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m5.5 12.5 4 4 9-9" />
  </Icon>
);

export const RevealIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8 16 16.5 7.5" />
    <path d="M9.5 7.5h7v7" />
  </Icon>
);

export const ChevronIcon = ({ direction = 'down', ...p }: IconProps & { direction?: 'up' | 'down' | 'left' | 'right' }) => {
  const d = {
    down: 'm7 10 5 5 5-5',
    up: 'm7 14 5-5 5 5',
    left: 'm14 7-5 5 5 5',
    right: 'm10 7 5 5-5 5',
  }[direction];
  return (
    <Icon {...p}>
      <path d={d} />
    </Icon>
  );
};

export const SlidersIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 7h9" />
    <path d="M18 7h1" />
    <circle cx="16" cy="7" r="2" />
    <path d="M5 17h2" />
    <path d="M11 17h8" />
    <circle cx="9" cy="17" r="2" />
  </Icon>
);

export const AlertIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 4.5 3.5 19h17z" />
    <path d="M12 10v4" />
    <path d="M12 16.8v.2" />
  </Icon>
);

export const RefreshIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M19 12a7 7 0 1 1-2.1-5" />
    <path d="M19 4.5V8h-3.5" />
  </Icon>
);

export const CopyIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="8.5" y="8.5" width="11" height="11" rx="2.2" />
    <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
  </Icon>
);

export const LogsIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6.5 3.5h8l3 3v14h-11z" />
    <path d="M9.5 11h5" />
    <path d="M9.5 14.5h5" />
    <path d="M9.5 18h3" />
  </Icon>
);

export const StopIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="m9 9 6 6" />
  </Icon>
);

export const PlugIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 3.5V8" />
    <path d="M15 3.5V8" />
    <path d="M6.5 8h11v3a5.5 5.5 0 0 1-11 0z" />
    <path d="M12 16.5v4" />
  </Icon>
);

/** Filled brand mark: blue rounded square with the download arrow. */
export const BrandMark = ({ size = 28 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="grabbr-mark" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#3D72FF" />
        <stop offset="1" stopColor="#1D47D1" />
      </linearGradient>
    </defs>
    <rect x="1" y="1" width="30" height="30" rx="9" fill="url(#grabbr-mark)" />
    <path d="M1.5 10.5c0-5 4-9 9-9h11c5 0 9 4 9 9" fill="none" stroke="rgba(255,255,255,.45)" strokeWidth="1" />
    <g fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 8v11" />
      <path d="m11.5 14.5 4.5 4.5 4.5-4.5" />
      <path d="M10 23.5h12" />
    </g>
  </svg>
);

export const PackIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4" y="7" width="16" height="12" rx="2.5" />
    <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
    <path d="M4 12h16" />
  </Icon>
);

/** One wave splitting into two lanes. */
export const StemsIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3 12h3l1.5-3 2 6 1.5-3H13" />
    <path d="M13 12c2 0 2.5-4.5 5-4.5h3" />
    <path d="M13 12c2 0 2.5 4.5 5 4.5h3" />
  </Icon>
);

/** Timeline with marker flags. */
export const MarkersIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.5 19h17" />
    <path d="M7 19V6l4 2.2L7 10.4" />
    <path d="M15 19v-9l4 2.2-4 2.2" />
  </Icon>
);

export const UpscaleIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="10.5" width="9" height="9" rx="2" />
    <path d="M14 4h6v6" />
    <path d="m20 4-7 7" />
  </Icon>
);

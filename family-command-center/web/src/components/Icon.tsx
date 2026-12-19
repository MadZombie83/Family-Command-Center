import type { CSSProperties } from 'react';

export type IconName =
  | 'dashboard'
  | 'calendar'
  | 'checkSquare'
  | 'cart'
  | 'receipt'
  | 'compass'
  | 'settings'
  | 'home'
  | 'users'
  | 'user'
  | 'bell'
  | 'plus'
  | 'minus'
  | 'chevronRight'
  | 'chevronLeft'
  | 'chevronDown'
  | 'chevronUp'
  | 'upload'
  | 'image'
  | 'clock'
  | 'mapPin'
  | 'lock'
  | 'unlock'
  | 'wifi'
  | 'wifiOff'
  | 'x'
  | 'check'
  | 'alert'
  | 'edit'
  | 'trash'
  | 'sun'
  | 'star'
  | 'utensils'
  | 'package'
  | 'wallet'
  | 'shield'
  | 'server'
  | 'download'
  | 'refresh'
  | 'logout'
  | 'list'
  | 'tag'
  | 'arrowLeft'
  | 'arrowRight'
  | 'camera'
  | 'trophy'
  | 'zap'
  | 'help'
  | 'moon'
  | 'filter'
  | 'repeat'
  | 'tent'
  | 'paw'
  | 'shirt'
  | 'battery'
  | 'message'
  | 'book';

const paths: Record<IconName, React.ReactNode> = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="4.5" width="18" height="16" rx="2" />
      <path d="M3 9.5h18M8 3v3M16 3v3" />
      <path d="M7.5 13h2M11 13h2M14.5 13h2M7.5 16.5h2M11 16.5h2" />
    </>
  ),
  checkSquare: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <path d="M7.5 12.5l3 3 6-6.5" />
    </>
  ),
  cart: (
    <>
      <circle cx="9" cy="20" r="1.4" />
      <circle cx="18" cy="20" r="1.4" />
      <path d="M2.5 3.5h2.2l2.6 11.2h11.4l2.1-8H6" />
    </>
  ),
  receipt: (
    <>
      <path d="M5 3.5h14v17l-2.3-1.8-2.4 1.8-2.3-1.8-2.4 1.8L7.3 19 5 20.5z" />
      <path d="M9 8h6M9 12h6" />
    </>
  ),
  compass: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M15.5 8.5l-2 5.2-5.2 2 2-5.2z" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 14.5a1.7 1.7 0 00.34 1.87l.06.06a2 2 0 11-2.84 2.84l-.06-.06a1.7 1.7 0 00-1.87-.34 1.7 1.7 0 00-1.03 1.56V21a2 2 0 11-4 0v-.14a1.7 1.7 0 00-1.1-1.56 1.7 1.7 0 00-1.87.34l-.06.06a2 2 0 11-2.84-2.84l.06-.06a1.7 1.7 0 00.34-1.87 1.7 1.7 0 00-1.56-1.03H3a2 2 0 110-4h.14a1.7 1.7 0 001.56-1.1 1.7 1.7 0 00-.34-1.87l-.06-.06a2 2 0 112.84-2.84l.06.06a1.7 1.7 0 001.87.34H9a1.7 1.7 0 001.03-1.56V3a2 2 0 114 0v.14a1.7 1.7 0 001.03 1.56 1.7 1.7 0 001.87-.34l.06-.06a2 2 0 112.84 2.84l-.06.06a1.7 1.7 0 00-.34 1.87V9a1.7 1.7 0 001.56 1.03H21a2 2 0 110 4h-.14a1.7 1.7 0 00-1.46 1.03z" />
    </>
  ),
  home: (
    <>
      <path d="M3 10.5L12 3l9 7.5" />
      <path d="M5.5 9.5V20h13V9.5" />
      <path d="M10 20v-5h4v5" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3.4" />
      <path d="M2.5 20.5c0-3.6 2.9-5.8 6.5-5.8s6.5 2.2 6.5 5.8" />
      <path d="M16 5.2a3.4 3.4 0 010 6.6M17.5 15c2.4.5 4 2.3 4 5.5" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.5 20.5c0-3.9 3.4-6.3 7.5-6.3s7.5 2.4 7.5 6.3" />
    </>
  ),
  bell: (
    <>
      <path d="M6 9a6 6 0 0112 0c0 5 2 6.5 2 6.5H4S6 14 6 9z" />
      <path d="M10 19a2 2 0 004 0" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  chevronRight: <path d="M9 5l7 7-7 7" />,
  chevronLeft: <path d="M15 5l-7 7 7 7" />,
  chevronDown: <path d="M5 9l7 7 7-7" />,
  chevronUp: <path d="M5 15l7-7 7 7" />,
  upload: <path d="M12 15V3M7.5 7.5L12 3l4.5 4.5M4.5 20.5h15" />,
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="M4.5 17l4.6-4.3L13 16l2.6-2.3 3.9 3.4" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5.3l3.4 2" />
    </>
  ),
  mapPin: (
    <>
      <path d="M12 21s7-6.2 7-11a7 7 0 10-14 0c0 4.8 7 11 7 11z" />
      <circle cx="12" cy="10" r="2.6" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10" width="15" height="10.5" rx="2" />
      <path d="M8 10V7.5a4 4 0 018 0V10" />
    </>
  ),
  unlock: (
    <>
      <rect x="4.5" y="10" width="15" height="10.5" rx="2" />
      <path d="M8 10V7.5a4 4 0 017.2-2.3" />
    </>
  ),
  wifi: (
    <>
      <path d="M2.5 8.5a15 15 0 0119 0M5.5 12a10.5 10.5 0 0113 0M8.7 15.4a6 6 0 016.6 0" />
      <circle cx="12" cy="19" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  wifiOff: (
    <>
      <path d="M2.5 8.5a15 15 0 0112-3.6M20 10.5a15 15 0 00-4-2M8.7 15.4a6 6 0 016.6 0" />
      <circle cx="12" cy="19" r="1.2" fill="currentColor" stroke="none" />
      <path d="M3 3l18 18" />
    </>
  ),
  x: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M4.5 12.5l5 5 10-11" />,
  alert: (
    <>
      <path d="M12 3.5l9.2 16H2.8z" />
      <path d="M12 9.5v4.5M12 17.2v.2" />
    </>
  ),
  edit: (
    <>
      <path d="M4 20h4l10.5-10.5a2.5 2.5 0 10-3.5-3.5L4.5 16.5z" />
      <path d="M14.5 6.5l3 3" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13" />
      <path d="M10.5 11v5M13.5 11v5" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" />
    </>
  ),
  moon: <path d="M20 14.5A8.5 8.5 0 019.5 4 8.5 8.5 0 1020 14.5z" />,
  star: <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />,
  utensils: (
    <>
      <path d="M6 3v7a2.5 2.5 0 005 0V3M8.5 12.5V21" />
      <path d="M16.5 3c2 0 3 2.2 3 5s-1 4-3 4-3-1.2-3-4 1-5 3-5zM16.5 12v9" />
    </>
  ),
  package: (
    <>
      <path d="M3.5 7.8L12 3.5l8.5 4.3v8.4L12 20.5l-8.5-4.3z" />
      <path d="M3.5 7.8L12 12l8.5-4.2M12 12v8.5" />
    </>
  ),
  wallet: (
    <>
      <rect x="3" y="5.5" width="18" height="14" rx="2.5" />
      <path d="M3 9.5h18M16.5 14.5h1.5" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3l7.5 3v5.3c0 4.7-3.1 8.4-7.5 9.7-4.4-1.3-7.5-5-7.5-9.7V6z" />
      <path d="M9 12l2.2 2.2 4-4.4" />
    </>
  ),
  server: (
    <>
      <rect x="3" y="4" width="18" height="7" rx="2" />
      <rect x="3" y="13" width="18" height="7" rx="2" />
      <path d="M7 7.5h.01M7 16.5h.01" />
    </>
  ),
  download: <path d="M12 3v12M7.5 10.5L12 15l4.5-4.5M4.5 20.5h15" />,
  refresh: (
    <>
      <path d="M20.5 12a8.5 8.5 0 11-2.6-6.1" />
      <path d="M20.5 4v5h-5" />
    </>
  ),
  logout: (
    <>
      <path d="M15 4.5H6.5A1.5 1.5 0 005 6v12a1.5 1.5 0 001.5 1.5H15" />
      <path d="M17 8.5l3.5 3.5-3.5 3.5M11 12h9" />
    </>
  ),
  list: <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />,
  tag: (
    <>
      <path d="M3.5 12.5V5a1.5 1.5 0 011.5-1.5h7.5l8 8-8.5 8.5z" />
      <circle cx="8" cy="8" r="1.4" />
    </>
  ),
  arrowLeft: <path d="M20 12H4M10 6l-6 6 6 6" />,
  arrowRight: <path d="M4 12h16M14 6l6 6-6 6" />,
  camera: (
    <>
      <path d="M3.5 8.5h3l1.5-2h8l1.5 2h3v11h-17z" />
      <circle cx="12" cy="13.5" r="3.2" />
    </>
  ),
  trophy: (
    <>
      <path d="M8 4h8v5a4 4 0 01-8 0z" />
      <path d="M8 5.5H5V7a3 3 0 003 3M16 5.5h3V7a3 3 0 01-3 3M12 13v4M8.5 20.5h7l-.7-3h-5.6z" />
    </>
  ),
  zap: <path d="M13 2.5L4.5 13.5H11l-1 8 8.5-11H12z" />,
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.2a2.5 2.5 0 1 1 3.7 2.2c-.9.5-1.3 1-1.3 2" />
      <path d="M12 16.7h.01" />
    </>
  ),
  filter: <path d="M3.5 5.5h17l-6.5 7.5v6l-4 2v-8z" />,
  repeat: (
    <>
      <path d="M4 9V7.5A2.5 2.5 0 016.5 5H18l-2.5-2.5M20 15v1.5a2.5 2.5 0 01-2.5 2.5H6l2.5 2.5" />
    </>
  ),
  tent: (
    <>
      <path d="M12 4L3 20h18z" />
      <path d="M12 4v16M8.5 20l3.5-7 3.5 7" />
    </>
  ),
  paw: (
    <>
      <circle cx="7" cy="9" r="1.8" />
      <circle cx="12" cy="7" r="1.8" />
      <circle cx="17" cy="9" r="1.8" />
      <path d="M12 11c3 0 5.5 2.4 5.5 4.8 0 2-1.6 3.2-3.4 3.2-1 0-1.6-.4-2.1-.4s-1.1.4-2.1.4c-1.8 0-3.4-1.2-3.4-3.2C6.5 13.4 9 11 12 11z" />
    </>
  ),
  shirt: <path d="M8.5 4L5 6.5l1.5 4 2-1V20h7V9.5l2 1 1.5-4L15.5 4a3.5 3.5 0 01-7 0z" />,
  battery: (
    <>
      <rect x="2.5" y="8" width="16" height="8" rx="2" />
      <path d="M21 11v2" />
      <path d="M5 11v2M8.5 11v2" />
    </>
  ),
  message: (
    <>
      <path d="M4 5.5h16v11H9l-4.5 3.5v-3.5H4z" />
      <path d="M8 10h8M8 13h5" />
    </>
  ),
  book: (
    <>
      <path d="M4 4.5h6a2.5 2.5 0 012.5 2.5v13A2.5 2.5 0 0010 18H4z" />
      <path d="M20 4.5h-6A2.5 2.5 0 0011.5 7v13A2.5 2.5 0 0114 18h6z" />
    </>
  ),
};

export function Icon({
  name,
  size = 20,
  strokeWidth = 1.7,
  style,
  className,
}: {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  style?: CSSProperties;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      style={style}
      className={className}
    >
      {paths[name]}
    </svg>
  );
}

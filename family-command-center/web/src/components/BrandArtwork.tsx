import { useId } from 'react';

/**
 * Layered brand artwork, drawn from the same colour tokens as the interface.
 *
 * The approved mark and splash composition are recreated here as ordered SVG
 * layers — background, glow, house, ring, tiles, silhouettes — so a theme change
 * repaints them through CSS custom properties instead of filtering a bitmap.
 * Every built-in scheme therefore has a matching variant, and a custom household
 * scheme gets one for free. A household that uploads its own logo or splash
 * replaces this artwork rather than tinting it.
 */

/** `useId` can contain colons, which are awkward inside `url(#…)` references. */
function useLocalId(): (name: string) => string {
  const raw = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (name: string) => `fa-${name}-${raw}`;
}

/**
 * The application mark: a rounded tile in the theme's own background, with a
 * glowing outline house, the household ring and the four module tiles.
 */
export function BrandGlyph({
  size,
  radius,
  className = '',
}: {
  /** Omit to let the stylesheet size the mark (header, responsive breakpoints). */
  size?: number;
  radius?: number;
  className?: string;
}) {
  const id = useLocalId();
  const dimensions =
    size === undefined
      ? undefined
      : { width: size, height: size, borderRadius: radius ?? Math.round(size * 0.29) };
  return (
    <span className={`brand__mark brand__mark--art ${className}`.trim()} style={dimensions} aria-hidden="true">
      <svg viewBox="0 0 200 200" focusable="false">
        <defs>
          <linearGradient id={id('bg')} x1="18%" y1="0%" x2="82%" y2="100%">
            <stop offset="0%" stopColor="var(--bg-2)" />
            <stop offset="48%" stopColor="var(--bg-1)" />
            <stop offset="100%" stopColor="var(--bg-0)" />
          </linearGradient>
          <radialGradient id={id('halo')} cx="50%" cy="42%" r="58%">
            <stop offset="0%" stopColor="var(--accent-bright)" stopOpacity="0.22" />
            <stop offset="58%" stopColor="var(--accent)" stopOpacity="0.07" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={id('dune')} cx="50%" cy="100%" r="72%">
            <stop offset="0%" stopColor="var(--accent-2)" stopOpacity="0.62" />
            <stop offset="58%" stopColor="var(--accent)" stopOpacity="0.24" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={id('house')} x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="var(--accent-deep)" />
            <stop offset="42%" stopColor="var(--accent)" />
            <stop offset="100%" stopColor="var(--accent-bright)" />
          </linearGradient>
          <linearGradient id={id('ring')} x1="8%" y1="50%" x2="92%" y2="50%">
            <stop offset="0%" stopColor="var(--teal)" />
            <stop offset="26%" stopColor="var(--green)" />
            <stop offset="50%" stopColor="var(--amber)" />
            <stop offset="74%" stopColor="var(--pink)" />
            <stop offset="100%" stopColor="var(--purple)" />
          </linearGradient>
          <linearGradient id={id('depth')} x1="0%" y1="55%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="var(--bg-0)" stopOpacity="0" />
            <stop offset="100%" stopColor="var(--bg-0)" stopOpacity="0.35" />
          </linearGradient>
          <linearGradient id={id('wash')} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.3" />
            <stop offset="52%" stopColor="var(--accent)" stopOpacity="0.06" />
            <stop offset="100%" stopColor="var(--accent-2)" stopOpacity="0.2" />
          </linearGradient>
          <linearGradient id={id('top')} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.14" />
            <stop offset="42%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={id('sheen')} x1="0%" y1="0%" x2="60%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.24" />
            <stop offset="55%" stopColor="#ffffff" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#000000" stopOpacity="0.12" />
          </linearGradient>
        </defs>

        {/* Background and light. */}
        <rect width="200" height="200" rx="46" fill={`url(#${id('bg')})`} />
        <rect width="200" height="200" rx="46" fill={`url(#${id('halo')})`} />
        <rect width="200" height="200" rx="46" fill={`url(#${id('wash')})`} />
        <rect width="200" height="200" rx="46" fill={`url(#${id('top')})`} />

        {/* Chimney and roof, the outline house from the approved mark. */}
        <rect className="brand-glyph__house" x="134" y="40" width="17" height="38" rx="6" fill="none" stroke={`url(#${id('house')})`} strokeWidth="7" />
        <path className="brand-glyph__house" d="M26 102 100 38l74 64" fill="none" stroke={`url(#${id('house')})`} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M26 102 100 38l74 64" fill="none" stroke="var(--accent-bright)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" opacity="0.55" />
        <path className="brand-glyph__house" d="M33 95v57M167 95v57" fill="none" stroke={`url(#${id('house')})`} strokeWidth="8" strokeLinecap="round" />
        <path d="M33 95v57M167 95v57" fill="none" stroke="var(--accent-bright)" strokeWidth="1.4" strokeLinecap="round" opacity="0.35" />

        {/* The household ring, in the module colours. */}
        <circle cx="100" cy="100" r="47" fill="none" stroke="var(--accent)" strokeWidth="15" opacity="0.06" />
        <circle cx="100" cy="100" r="47" fill="none" stroke={`url(#${id('ring')})`} strokeWidth="6.5" opacity="0.95" />
        <g stroke="var(--text)" strokeWidth="1.6" opacity="0.16">
          <path d="M100 53v17M100 130v17M53 100h17M130 100h17" />
        </g>

        {/* The three people at the centre. */}
        <circle cx="100" cy="100" r="25" fill="var(--panel-3)" />
        <circle cx="100" cy="100" r="25" fill="none" stroke="var(--accent-bright)" strokeWidth="2" opacity="0.55" />
        <g fill="var(--text)">
          <circle cx="86" cy="100" r="4.6" opacity="0.45" />
          <path d="M79 112c0-4.2 3.1-7.4 7-7.4s7 3.2 7 7.4z" opacity="0.45" />
          <circle cx="114" cy="100" r="4.6" opacity="0.45" />
          <path d="M107 112c0-4.2 3.1-7.4 7-7.4s7 3.2 7 7.4z" opacity="0.45" />
          <circle cx="100" cy="95.5" r="6.4" opacity="0.95" />
          <path d="M90.5 114c0-5.4 4.2-9.8 9.5-9.8s9.5 4.4 9.5 9.8z" opacity="0.95" />
        </g>

        {/* Module tiles: calendar, chores, groceries, cleaning. */}
        <g transform="translate(100 58)">
          <rect x="-16" y="-16" width="32" height="32" rx="9" fill="var(--purple)" />
          <rect x="-16" y="-16" width="32" height="32" rx="9" fill={`url(#${id('sheen')})`} />
          <g fill="none" stroke="var(--text)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="-8.5" y="-6.5" width="17" height="14.5" rx="2.6" />
            <path d="M-8.5 -1.5h17M-4 -9.5v3.2M4 -9.5v3.2" />
          </g>
          <g fill="var(--text)" opacity="0.9">
            <circle cx="-4.6" cy="2" r="1.1" />
            <circle cx="0" cy="2" r="1.1" />
            <circle cx="4.6" cy="2" r="1.1" />
            <circle cx="-4.6" cy="5.6" r="1.1" />
            <circle cx="0" cy="5.6" r="1.1" />
          </g>
        </g>

        <g transform="translate(64 100)">
          <rect x="-16" y="-16" width="32" height="32" rx="9" fill="var(--green)" />
          <rect x="-16" y="-16" width="32" height="32" rx="9" fill={`url(#${id('sheen')})`} />
          <path d="M-7.5 0.6l4.6 4.7L8 -7" fill="none" stroke="var(--text)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </g>

        <g transform="translate(136 100)">
          <rect x="-16" y="-16" width="32" height="32" rx="9" fill="var(--pink)" />
          <rect x="-16" y="-16" width="32" height="32" rx="9" fill={`url(#${id('sheen')})`} />
          <g fill="none" stroke="var(--text)" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M-9 -8h2.6l2.4 9.4h8.4l2.2-6.6H-5.4" />
          </g>
          <g fill="var(--text)">
            <circle cx="-2.4" cy="6.2" r="1.7" />
            <circle cx="5.2" cy="6.2" r="1.7" />
          </g>
        </g>

        <g transform="translate(100 142)">
          <rect x="-16" y="-16" width="32" height="32" rx="9" fill="var(--amber)" />
          <rect x="-16" y="-16" width="32" height="32" rx="9" fill={`url(#${id('sheen')})`} />
          <g stroke="var(--text)" strokeLinecap="round" strokeLinejoin="round" fill="none">
            <path d="M-7 -9 -1 -1" strokeWidth="2.2" />
            <path d="M-2.5 0 5.5-3.5 9 3.5 1 7z" strokeWidth="1.6" fill="var(--text)" fillOpacity="0.9" />
            <path d="M1 7 2.5 9.5M4 5.3 5.5 7.8M7 3.6 8.5 6.1" strokeWidth="1.2" />
          </g>
        </g>

        {/* Dunes and the last of the light along the bottom edge. */}
        <path d="M0 150c28-10 50 2 72 4 24 2 44-10 68-6 22 4 38 11 60 5V200H0Z" fill={`url(#${id('dune')})`} />
        <path d="M0 168c30-7 52 4 76 6 26 2 46-8 68-5 20 3 38 9 56 4v27H0Z" fill="var(--bg-0)" opacity="0.45" />
        <rect width="200" height="200" rx="46" fill={`url(#${id('depth')})`} />
        <rect x="1" y="1" width="198" height="198" rx="45" fill="none" stroke="var(--line)" strokeWidth="1.5" opacity="0.5" />
      </svg>
    </span>
  );
}

/**
 * The splash composition: dusk sky, the house with lit windows, layered
 * mountains and a low sun, matching the approved artwork. Text and the mark are
 * rendered by the caller on top, because they are household content.
 */
export function ThemeSplash({ className = '' }: { className?: string }) {
  const id = useLocalId();
  return (
    <svg
      className={`theme-splash ${className}`.trim()}
      viewBox="0 0 1600 900"
      preserveAspectRatio="xMidYMid slice"
      focusable="false"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id('sky')} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="var(--bg-0)" />
          <stop offset="34%" stopColor="var(--bg-1)" />
          <stop offset="62%" stopColor="var(--bg-2)" />
          <stop offset="76%" stopColor="var(--accent-2)" stopOpacity="0.22" />
          <stop offset="100%" stopColor="var(--bg-0)" />
        </linearGradient>
        <radialGradient id={id('horizon')} cx="72%" cy="64%" r="46%">
          <stop offset="0%" stopColor="var(--accent-2)" stopOpacity="0.55" />
          <stop offset="42%" stopColor="var(--accent)" stopOpacity="0.18" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id('sun')} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--amber)" />
          <stop offset="70%" stopColor="var(--accent-2)" />
          <stop offset="100%" stopColor="var(--accent-2)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id('far')} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="var(--line)" stopOpacity="0.55" />
          <stop offset="100%" stopColor="var(--bg-0)" stopOpacity="0.9" />
        </linearGradient>
        <linearGradient id={id('mid')} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="var(--panel-2)" />
          <stop offset="100%" stopColor="var(--bg-0)" />
        </linearGradient>
        <linearGradient id={id('near')} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="var(--bg-3)" />
          <stop offset="100%" stopColor="var(--bg-0)" />
        </linearGradient>
        <linearGradient id={id('wall')} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="var(--panel-2)" />
          <stop offset="100%" stopColor="var(--panel-3)" />
        </linearGradient>
        <linearGradient id={id('lit')} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="var(--amber)" />
          <stop offset="100%" stopColor="var(--accent-2)" />
        </linearGradient>
        <radialGradient id={id('windowGlow')} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--amber)" stopOpacity="0.55" />
          <stop offset="100%" stopColor="var(--amber)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id('foreground')} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="var(--bg-0)" stopOpacity="0.5" />
          <stop offset="100%" stopColor="var(--bg-0)" />
        </linearGradient>
      </defs>

      <rect width="1600" height="900" fill={`url(#${id('sky')})`} />
      <rect width="1600" height="900" fill={`url(#${id('horizon')})`} />

      {/* Thin high cloud, so the gradient reads as a sky rather than a wall. */}
      <g fill="var(--line)" opacity="0.16">
        <ellipse cx="980" cy="210" rx="240" ry="16" />
        <ellipse cx="1120" cy="240" rx="160" ry="11" />
        <ellipse cx="760" cy="170" rx="150" ry="9" />
      </g>

      {/* Low sun and its halo. */}
      <circle cx="1210" cy="565" r="190" fill={`url(#${id('sun')})`} opacity="0.5" />
      <circle cx="1210" cy="565" r="74" fill="var(--accent-2)" opacity="0.92" />

      {/* Mountains, back to front. */}
      <path
        d="M0 600 210 452 340 540 470 470 640 596 820 500 980 610 1120 540 1290 600 1430 528 1600 612V900H0Z"
        className="splash__ridge splash__ridge--far" fill={`url(#${id('far')})`}
      />
      <path
        d="M0 672 150 570 300 648 430 586 590 690 760 606 900 700 1060 618 1220 700 1370 622 1520 694 1600 660V900H0Z"
        className="splash__ridge splash__ridge--mid" fill={`url(#${id('mid')})`}
      />
      <path
        d="M0 760 140 700 300 772 470 706 640 786 820 720 1000 790 1170 726 1340 792 1500 736 1600 776V900H0Z"
        className="splash__ridge splash__ridge--near" fill={`url(#${id('near')})`}
        opacity="0.9"
      />

      {/* Pines along the ridgeline. */}
      <g fill="var(--bg-0)" opacity="0.55">
        {[
          [96, 726, 30],
          [140, 742, 22],
          [1430, 716, 30],
          [1478, 734, 22],
          [1520, 748, 26],
          [188, 760, 18],
        ].map(([x, y, h]) => (
          <path key={`${x}-${y}`} d={`M${x} ${y - h} ${x + h * 0.42} ${y} ${x - h * 0.42} ${y}Z`} />
        ))}
      </g>

      {/* The house, warm windows against the dusk. */}
      <g>
        <ellipse cx="300" cy="700" rx="250" ry="120" fill={`url(#${id('windowGlow')})`} opacity="0.5" />
        <path d="M116 640V470h34v170Z" fill="var(--panel-3)" />
        <path className="splash__house-wall" d="M104 486 300 336l196 150v208H104Z" fill={`url(#${id('wall')})`} stroke="var(--line)" strokeWidth="3" />
        <path d="M300 336v208M104 486h392" stroke="var(--line)" strokeWidth="2.5" opacity="0.8" />
        <path className="splash__house-roof" d="M104 486 300 336l196 150" fill="none" stroke="var(--accent-2)" strokeWidth="4" opacity="0.45" />
        <g fill={`url(#${id('lit')})`}>
          <rect x="146" y="536" width="66" height="76" rx="5" opacity="0.95" />
          <rect x="252" y="536" width="66" height="76" rx="5" opacity="0.8" />
          <rect x="382" y="546" width="58" height="66" rx="5" opacity="0.9" />
        </g>
        <g stroke="var(--panel-3)" strokeWidth="3.2" opacity="0.9">
          <path d="M179 536v76M146 574h66M285 536v76M252 574h66M411 546v66" />
        </g>
        <path className="splash__house-wall" d="M330 700v-82h46v82Z" fill="var(--panel-3)" stroke="var(--line)" strokeWidth="2.5" opacity="0.85" />
        <circle cx="376" cy="658" r="3" fill="var(--accent-2)" />
      </g>

      {/* Foreground planting, framing the composition like the approved art. */}
      <path
        d="M0 900V812c34-18 66-8 92 6 22 12 40 30 60 34 26 6 44-14 68-8 20 6 30 28 54 34 20 6 34-6 52 0v22Z"
        fill={`url(#${id('foreground')})`}
      />
      <path
        d="M1600 900V820c-30-16-58-6-82 8-20 12-36 28-56 32-24 6-40-12-62-6-18 6-28 26-50 32-18 6-32-4-48 2v12Z"
        fill={`url(#${id('foreground')})`}
      />
      <g fill="var(--accent-2)" opacity="0.35">
        <circle cx="120" cy="836" r="5" />
        <circle cx="150" cy="862" r="4" />
        <circle cx="88" cy="866" r="4" />
        <circle cx="1470" cy="844" r="5" />
        <circle cx="1502" cy="868" r="4" />
      </g>
    </svg>
  );
}

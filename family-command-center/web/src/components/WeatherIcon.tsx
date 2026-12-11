import type { DayPhase, WeatherCondition } from '../../../shared/display-visuals.js';

/**
 * Hand-drawn weather glyphs. One 32×32 grid keeps every icon optically the
 * same weight at 18px in a forecast chip and at 64px on the TV. Colours are
 * literal here (a sun stays gold in both themes) but the cloud borrows
 * `currentColor` so it sits in the surrounding text.
 */
export function WeatherIcon({
  condition,
  phase = 'day',
  size = 24,
  title,
  className,
}: {
  condition: WeatherCondition;
  phase?: DayPhase;
  size?: number;
  title?: string;
  className?: string;
}) {
  const night = phase === 'night';
  const cloud = 'var(--wx-cloud,#93a7bb)';
  const drop = 'var(--wx-drop,#5fb0ef)';
  const flake = 'var(--wx-flake,#e9f5ff)';
  const sun = 'var(--wx-sun,#f6b93b)';
  return (
    <svg
      className={className ? `wx-icon ${className}` : 'wx-icon'}
      viewBox="0 0 32 32"
      width={size}
      height={size}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      <Glyph condition={condition} night={night} cloud={cloud} drop={drop} flake={flake} sun={sun} />
    </svg>
  );
}

function Cloud({ fill = 'var(--wx-cloud,#93a7bb)', shift = 0, opacity = 1 }: { fill?: string; shift?: number; opacity?: number }) {
  // Three lobes on a flat base: a real cloud silhouette instead of one arc.
  return (
    <g fill={fill} opacity={opacity}>
      <circle cx={11.6 + shift} cy={17.4} r={4.2} />
      <circle cx={17.1 + shift} cy={15.3} r={5.3} />
      <circle cx={21.6 + shift} cy={18.2} r={3.3} />
      <rect x={8.2 + shift} y={17.8} width={15.6} height={3.6} rx={1.8} />
    </g>
  );
}

function Sun({ cx = 16, cy = 13, r = 5.4, fill = 'var(--wx-sun,#f6b93b)' }: { cx?: number; cy?: number; r?: number; fill?: string }) {
  return (
    <>
      <circle cx={cx} cy={cy} r={r} fill={fill} />
      {Array.from({ length: 8 }, (_, index) => {
        const angle = (index * Math.PI) / 4;
        const inner = r + 2;
        const outer = r + 4.4;
        return (
          <line
            key={index}
            x1={cx + Math.cos(angle) * inner}
            y1={cy + Math.sin(angle) * inner}
            x2={cx + Math.cos(angle) * outer}
            y2={cy + Math.sin(angle) * outer}
            stroke={fill}
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        );
      })}
    </>
  );
}

function Moon({ cx = 16, cy = 14, r = 6.4, fill = 'var(--wx-moon,#d6e6f7)' }: { cx?: number; cy?: number; r?: number; fill?: string }) {
  return (
    <>
      <path
        d={`M${cx + 2.2} ${cy - r}A${r} ${r} 0 1 0 ${cx + 2.2} ${cy + r}A${r * 1.35} ${r * 1.35} 0 0 1 ${cx + 2.2} ${cy - r}Z`}
        fill={fill}
      />
      <circle cx={cx - 3.1} cy={cy - 3.4} r="0.8" fill={fill} opacity=".75" />
      <circle cx={cx - 4.6} cy={cy + 2.6} r="0.6" fill={fill} opacity=".6" />
    </>
  );
}

function Drops({ count = 3, y = 24, slant = 2.6 }: { count?: number; y?: number; slant?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => {
        const x = 10 + index * ((12 + (count - 1)) / count);
        return (
          <line
            key={index}
            x1={x}
            y1={y}
            x2={x - slant}
            y2={y + 6}
            stroke="var(--wx-drop,#5fb0ef)"
            strokeWidth="2"
            strokeLinecap="round"
          />
        );
      })}
    </>
  );
}

function Flakes({ count = 3, y = 24 }: { count?: number; y?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => {
        const x = 10 + index * ((12 + (count - 1)) / count);
        return (
          <g key={index} stroke="var(--wx-flake,#e9f5ff)" strokeWidth="1.7" strokeLinecap="round">
            <line x1={x} y1={y + 1} x2={x} y2={y + 7} />
            <line x1={x - 2.6} y1={y + 2.6} x2={x + 2.6} y2={y + 5.4} />
            <line x1={x + 2.6} y1={y + 2.6} x2={x - 2.6} y2={y + 5.4} />
          </g>
        );
      })}
    </>
  );
}

function Glyph({
  condition,
  night,
  cloud,
  drop,
  flake,
  sun,
}: {
  condition: WeatherCondition;
  night: boolean;
  cloud: string;
  drop: string;
  flake: string;
  sun: string;
}) {
  switch (condition) {
    case 'clear':
      return night ? <Moon /> : <Sun cx={16} cy={16} r={6.2} fill={sun} />;
    case 'partly':
      return (
        <>
          {night ? <Moon cx={12} cy={11} r={5.2} /> : <Sun cx={11.5} cy={11.5} r={4.6} fill={sun} />}
          <Cloud fill={cloud} shift={2} />
        </>
      );
    case 'cloudy':
      return (
        <>
          <Cloud fill={cloud} shift={-3.4} opacity={0.62} />
          <Cloud fill={cloud} shift={3} />
        </>
      );
    case 'fog':
      return (
        <>
          <Cloud fill={cloud} shift={1} />
          {[24, 27.4, 30.4].map((y, index) => (
            <line
              key={y}
              x1={7 + index * 0.8}
              y1={y}
              x2={25 - index * 2.4}
              y2={y}
              stroke={cloud}
              strokeWidth="2"
              strokeLinecap="round"
              opacity={0.85 - index * 0.18}
            />
          ))}
        </>
      );
    case 'drizzle':
      return (
        <>
          <Cloud fill={cloud} shift={1} />
          <g stroke={drop} strokeWidth="1.8" strokeLinecap="round">
            <line x1={11} y1={24} x2={9.6} y2={27.4} />
            <line x1={16} y1={24} x2={14.6} y2={27.4} />
            <line x1={21} y1={24} x2={19.6} y2={27.4} />
          </g>
        </>
      );
    case 'rain':
      return (
        <>
          <Cloud fill={cloud} shift={1} />
          <Drops count={3} y={23.4} slant={2.4} />
        </>
      );
    case 'thunder':
      return (
        <>
          <Cloud fill={cloud} shift={1} />
          <path d="M17.6 22.2 12 28.6l3.9.4-1.5 3.4 6-6.6-4-.5 1.2-3.1Z" fill="var(--wx-bolt,#ffd166)" stroke="#8a5b00" strokeWidth=".7" strokeLinejoin="round" />
        </>
      );
    case 'hail':
      return (
        <>
          <Cloud fill={cloud} shift={1} />
          <circle cx="12" cy="25.6" r="1.9" fill={flake} stroke={drop} strokeWidth=".8" />
          <circle cx="18.6" cy="27.4" r="1.6" fill={flake} stroke={drop} strokeWidth=".8" />
          <circle cx="16" cy="22.8" r="1.2" fill={flake} opacity=".9" />
        </>
      );
    case 'snow':
      return (
        <>
          <Cloud fill={cloud} shift={1} />
          <Flakes count={2} y={23.6} />
        </>
      );
    case 'sleet':
      return (
        <>
          <Cloud fill={cloud} shift={1} />
          <line x1={11.6} y1={24} x2={10.2} y2={29} stroke={drop} strokeWidth="2" strokeLinecap="round" />
          <g stroke={flake} strokeWidth="1.6" strokeLinecap="round">
            <line x1={19.4} y1={23.6} x2={19.4} y2={29.4} />
            <line x1={16.8} y1={25.2} x2={22} y2={28} />
            <line x1={22} y1={25.2} x2={16.8} y2={28} />
          </g>
        </>
      );
    default:
      return <Cloud fill={cloud} />;
  }
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CUSTOM_THEME_ID,
  THEMES,
  bestTextOn,
  blockingContrastIssues,
  contrastIssues,
  contrastRatio,
  hexToRgbTriple,
  isHexColor,
  themeById,
  tokensToCss,
  type ThemeTokens,
} from '../web/src/lib/themes.js';

const TOKEN_KEYS: (keyof ThemeTokens)[] = [
  'bg',
  'bg2',
  'bg3',
  'panel',
  'panel2',
  'panel3',
  'line',
  'lineSoft',
  'text',
  'text2',
  'muted',
  'muted2',
  'accent',
  'accentBright',
  'accentDeep',
  'accent2',
  'onAccent',
  'focus',
  'green',
  'amber',
  'purple',
  'pink',
  'teal',
  'red',
];

test('all six schemes exist and are complete', () => {
  assert.deepEqual(
    THEMES.map((theme) => theme.id),
    ['slate', 'warm', 'forest', 'sunset', 'midnight', 'contrast'],
  );
  for (const theme of THEMES) {
    for (const key of TOKEN_KEYS) {
      const value = theme.tokens[key];
      assert.equal(typeof value, 'string', `${theme.id}.${key} is missing`);
      assert.ok(isHexColor(value as string), `${theme.id}.${key} is not a hex colour: ${value}`);
      assert.ok(String(value).startsWith('#'), `${theme.id}.${key} must be hex`);
    }
    assert.ok(theme.tokens.bgImage.length > 10, `${theme.id} needs a background gradient`);
    assert.ok(theme.tokens.mode === 'dark' || theme.tokens.mode === 'light');
  }
});

test('every built-in scheme is readable without a warning', () => {
  for (const theme of THEMES) {
    const blocking = blockingContrastIssues(theme.tokens);
    assert.deepEqual(blocking, [], `${theme.id} has unreadable text: ${JSON.stringify(blocking)}`);
    assert.ok(
      contrastRatio(theme.tokens.text, theme.tokens.bg) >= 4.5,
      `${theme.id} body text is below 4.5:1`,
    );
    assert.ok(
      contrastRatio(theme.tokens.onAccent, theme.tokens.accent) >= 3,
      `${theme.id} button text is below 3:1`,
    );
    assert.ok(
      contrastRatio(theme.tokens.muted, theme.tokens.panel) >= 4.5,
      `${theme.id} secondary text is below 4.5:1`,
    );
    assert.ok(
      contrastRatio(theme.tokens.accentBright, theme.tokens.panel) >= 4.5,
      `${theme.id} link text is below 4.5:1`,
    );
  }
});

test('the light scheme really is light and the dark schemes really are dark', () => {
  const warm = themeById('warm');
  assert.equal(warm.tokens.mode, 'light');
  const warmCss = tokensToCss(warm.tokens);
  assert.match(String(warmCss['--surface-1']), /rgba\(85, 72, 63/);
  for (const id of ['slate', 'forest', 'sunset', 'midnight', 'contrast'] as const) {
    assert.equal(themeById(id).tokens.mode, 'dark', `${id} should be a dark scheme`);
  }
  assert.equal(themeById('contrast').forceOpaque, true);
});

test('tokens map onto CSS custom properties, including rgb triples for opacity', () => {
  const css = tokensToCss(themeById('forest').tokens);
  assert.equal(css['--accent'], '#C9AD72');
  assert.equal(css['--panel-rgb'], hexToRgbTriple('#1D3A31'));
  assert.equal(css['--accent-rgb'], '201, 173, 114');
  assert.equal(css['--theme-bg-image'], themeById('forest').tokens.bgImage);
  // The old component variable names keep working, so nothing had to be rewritten twice.
  assert.equal(css['--blue'], themeById('forest').tokens.accent);
});

test('status words stay readable on tinted surfaces in every scheme', () => {
  const blend = (foreground: string, background: string, alpha: number) => {
    const parse = (hex: string) => {
      const value = hex.replace('#', '');
      return [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16));
    };
    const fg = parse(foreground);
    const bg = parse(background);
    return `#${fg.map((value, index) => Math.round(value * alpha + bg[index]! * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`;
  };

  for (const theme of THEMES) {
    const css = tokensToCss(theme.tokens);
    const panel = theme.tokens.panel;
    const cases: [string, string, string, number][] = [
      ['done', css['--green-bright']!, theme.tokens.green, 0.18],
      ['overdue', css['--red-bright']!, theme.tokens.red, 0.18],
      ['warning', css['--amber-bright']!, theme.tokens.amber, 0.18],
      ['approval', css['--purple-bright']!, theme.tokens.purple, 0.18],
      ['info', css['--teal-bright']!, theme.tokens.accent, 0.18],
    ];
    for (const [label, text, tint, alpha] of cases) {
      assert.ok(
        contrastRatio(text, blend(tint, panel, alpha)) >= 4.5,
        `${theme.id} ${label} status text is below 4.5:1`,
      );
    }
  }
});

test('contrast maths matches the WCAG reference points', () => {
  assert.equal(Math.round(contrastRatio('#000000', '#ffffff')), 21);
  assert.equal(contrastRatio('#ffffff', '#ffffff'), 1);
  assert.equal(Math.round(contrastRatio('#777777', '#ffffff') * 100) / 100, 4.48);
});

test('button text is chosen for legibility, never guessed', () => {
  assert.equal(bestTextOn('#9BAB87'), '#000000');
  assert.equal(bestTextOn('#050b18'), '#ffffff');
  assert.equal(bestTextOn('#FFD400'), '#000000');
});

test('an unreadable custom scheme is blocked before it can be saved', () => {
  const base = themeById('slate').tokens;
  const unreadable: ThemeTokens = { ...base, text: base.bg };
  const blocking = blockingContrastIssues(unreadable);
  assert.ok(blocking.length > 0);
  assert.ok(blocking.some((issue) => issue.label.includes('Text on the background')));

  const soft: ThemeTokens = { ...base, muted: base.bg };
  const issues = contrastIssues(soft);
  assert.ok(issues.some((issue) => issue.label.includes('Muted') && !issue.blocking));

  const yellow: ThemeTokens = { ...themeById('warm').tokens, green: '#FFFF00' };
  assert.ok(
    blockingContrastIssues(yellow).some((issue) => issue.label.includes('Done status')),
    'a status colour that fails on its tint must be blocked',
  );

  assert.equal(CUSTOM_THEME_ID, 'custom');
});

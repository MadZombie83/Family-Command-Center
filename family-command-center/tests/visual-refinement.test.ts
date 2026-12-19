import test from 'node:test';
import assert from 'node:assert/strict';
import { THEMES, contrastRatio, eventAccentColor, eventSurfaceHex, tokensToCss, themeById } from '../shared/themes.js';

const DEFAULT_CATEGORY_COLORS = [
  '#38bdf8', '#22c55e', '#f5a524', '#a855f7',
  '#ec4899', '#2b7fe0', '#8b5cf6', '#f472b6',
];

const THEME_IDS = ['slate', 'warm', 'forest', 'sunset', 'midnight', 'contrast'] as const;

test('event markers clear 3:1 on every built-in theme panel and event surface', () => {
  for (const id of THEME_IDS) {
    const tokens = themeById(id).tokens;
    const backdrops = [tokens.panel, tokens.panel2, eventSurfaceHex(tokens, 'panel2')];
    for (const stored of DEFAULT_CATEGORY_COLORS) {
      const shown = eventAccentColor(stored, tokens.mode, backdrops);
      assert.match(shown, /^#[0-9a-f]{6}$/i);
      for (const backdrop of backdrops) {
        const ratio = contrastRatio(shown, backdrop);
        assert.ok(
          ratio >= 2.999,
          `${id} ${tokens.mode}: ${stored} -> ${shown} on ${backdrop} is ${ratio.toFixed(2)}:1`,
        );
      }
    }
  }
  assert.equal(THEME_IDS.length, THEMES.length, 'every built-in theme is covered');
});

test('default marker backdrops use the default slate dark and warm light surfaces', () => {
  for (const stored of DEFAULT_CATEGORY_COLORS) {
    const darkTheme = themeById('slate').tokens;
    const lightTheme = themeById('warm').tokens;
    const shownDark = eventAccentColor(stored, 'dark');
    const shownLight = eventAccentColor(stored, 'light');
    for (const backdrop of [darkTheme.panel, darkTheme.panel2, eventSurfaceHex(darkTheme)]) {
      assert.ok(contrastRatio(shownDark, backdrop) >= 2.999, `default dark ${stored} on ${backdrop}`);
    }
    for (const backdrop of [lightTheme.panel, lightTheme.panel2, eventSurfaceHex(lightTheme)]) {
      assert.ok(contrastRatio(shownLight, backdrop) >= 2.999, `default light ${stored} on ${backdrop}`);
    }
  }
  assert.equal(eventAccentColor('#FFFFFF', 'dark').toLowerCase(), '#ffffff', 'a compliant marker is unchanged');
  assert.match(eventAccentColor('not-a-colour', 'dark'), /^#[0-9a-f]{6}$/i, 'unknown values fall back safely');
});

test('a custom theme panel is honoured and stored colours are not rewritten', () => {
  const custom = { ...themeById('midnight').tokens, panel: '#101d33', panel2: '#16263d' };
  const stored = '#2a4a73';
  const shown = eventAccentColor(stored, 'dark', [custom.panel, custom.panel2, eventSurfaceHex(custom)]);
  assert.equal(stored, '#2a4a73', 'input colour stays unchanged');
  assert.notEqual(shown, stored, 'dim blue is lightened for a dark custom panel');
  for (const backdrop of [custom.panel, custom.panel2, eventSurfaceHex(custom)]) {
    assert.ok(contrastRatio(shown, backdrop) >= 2.999, `custom ${shown} on ${backdrop}`);
  }
});

test('theme tokens expose neutral event surfaces for custom palettes too', () => {
  for (const id of THEME_IDS) {
    const css = tokensToCss(themeById(id).tokens);
    assert.equal(typeof css['--event-surface'], 'string', `${id} event surface`);
    assert.equal(typeof css['--event-surface-hover'], 'string', `${id} event hover surface`);
    assert.match(css['--event-surface']!, /^rgba\(/);
  }
  const light = tokensToCss(themeById('warm').tokens);
  assert.notEqual(light['--event-surface'], tokensToCss(themeById('slate').tokens)['--event-surface']);
});

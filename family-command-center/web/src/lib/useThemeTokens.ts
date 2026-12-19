import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_DARK_THEME, eventAccentColor, eventSurfaceHex, themeById, type ThemeTokens } from '../../../shared/themes.js';
import { getAppliedAppearance, loadAppearance, resolveThemeTokens } from './appearance.js';

function readTokens(): ThemeTokens {
  const appearance = getAppliedAppearance() ?? loadAppearance();
  return appearance ? resolveThemeTokens(appearance.theme) : themeById(DEFAULT_DARK_THEME).tokens;
}

/**
 * The active theme tokens. Updates when appearance changes, when the device
 * switches between light and dark in automatic mode, and when the root theme
 * attributes change.
 */
export function useThemeTokens(): ThemeTokens {
  const [tokens, setTokens] = useState<ThemeTokens>(readTokens);
  useEffect(() => {
    const update = () => setTokens(readTokens());
    window.addEventListener('fcc:appearance', update);
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    media?.addEventListener?.('change', update);
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-theme-mode'] });
    update();
    return () => {
      window.removeEventListener('fcc:appearance', update);
      media?.removeEventListener?.('change', update);
      observer.disconnect();
    };
  }, []);
  return tokens;
}

/**
 * A marker-colour helper for the active theme. The returned function adapts a
 * stored category or member colour to clear 3:1 on the active panel and event
 * surfaces without rewriting the stored value.
 */
export function useEventAccent(): (hex: string) => string {
  const tokens = useThemeTokens();
  return useCallback(
    (hex: string) => eventAccentColor(hex, tokens.mode, [tokens.panel, tokens.panel2, eventSurfaceHex(tokens)]),
    [tokens],
  );
}

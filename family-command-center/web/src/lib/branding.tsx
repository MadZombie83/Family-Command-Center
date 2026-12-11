import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  DEFAULT_BRANDING,
  BRANDING_LIMITS,
  fontOption,
  imageBytes,
  type Branding,
} from '../../../shared/branding.js';
import { api } from './api.js';
import { useApp } from './store.js';

/**
 * White-label identity for this installation.
 *
 * The server owns the brand; this module fetches it before the app paints,
 * applies the parts that live outside React (document title, icons, fonts) and
 * exposes the rest through a small context. A cached copy keeps the custom name
 * visible while the server is starting, and is replaced as soon as it answers.
 */

export interface BrandingRecord {
  branding: Branding;
  rev: number;
  updatedAt: string | null;
  customized: boolean;
}

interface BrandingContextValue extends BrandingRecord {
  refresh: () => Promise<void>;
  /** Used by the editor after a save so the whole app updates immediately. */
  adopt: (record: BrandingRecord) => void;
}

const CACHE_KEY = 'fcc.branding.v1';
const BrandingContext = createContext<BrandingContextValue | null>(null);

/** Small enough for localStorage: images are kept out of the cached copy. */
function readCache(): Branding | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Branding>;
    return {
      ...DEFAULT_BRANDING,
      ...parsed,
      logo: null,
      icon: null,
      splash: null,
    };
  } catch {
    return null;
  }
}

function writeCache(branding: Branding): void {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({
        appName: branding.appName,
        tagline: branding.tagline,
        welcomeMessage: branding.welcomeMessage,
        dashboardGreeting: branding.dashboardGreeting,
        font: branding.font,
        showAttribution: branding.showAttribution,
      }),
    );
  } catch {
    /* the cache is a nicety; the server remains the source of truth */
  }
}

const FALLBACK: BrandingRecord = {
  branding: readCache() ?? { ...DEFAULT_BRANDING },
  rev: 0,
  updatedAt: null,
  customized: false,
};

export function applyBranding(branding: Branding): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  document.title = branding.appName;

  const setMeta = (selector: string, attribute: string, value: string) => {
    let element = document.head.querySelector<HTMLMetaElement>(selector);
    if (!element) {
      element = document.createElement('meta');
      element.setAttribute(attribute, selector.split('"')[1] ?? '');
      document.head.appendChild(element);
    }
    element.setAttribute('content', value);
  };
  setMeta('meta[name="description"]', 'name', branding.welcomeMessage || branding.appName);
  setMeta('meta[name="apple-mobile-web-app-title"]', 'name', branding.appName);

  // Bundled families are declared in styles/fonts.css; picking one only swaps
  // the stack, so nothing is downloaded until a device chooses it.
  root.style.setProperty('--font', fontOption(branding.font).stack);
  root.dataset.font = branding.font;
  root.dataset.brand = branding.appName === DEFAULT_BRANDING.appName && !branding.logo ? 'default' : 'custom';
  root.dataset.attribution = branding.showAttribution ? 'on' : 'off';

  const icon = branding.icon ?? branding.logo;
  const setIcon = (rel: string, href: string, sizes?: string) => {
    let link = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
    if (!link) {
      link = document.createElement('link');
      link.rel = rel;
      document.head.appendChild(link);
    }
    link.href = href;
    if (sizes) link.sizes = sizes;
  };
  setIcon('icon', icon ?? '/icons/icon-192.png', icon ? 'any' : '192x192');
  setIcon('apple-touch-icon', icon ?? '/icons/apple-touch-icon.png');
}

export function BrandingProvider({ children }: { children: ReactNode }) {
  const { brandingRev } = useApp();
  const [record, setRecord] = useState<BrandingRecord>(FALLBACK);
  const recordRef = useRef(record);
  recordRef.current = record;

  const adopt = useCallback((next: BrandingRecord) => {
    setRecord(next);
    writeCache(next.branding);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await api.get<BrandingRecord>('/api/branding');
      adopt(next);
    } catch {
      /* offline: the cached name stays, and the app is no less usable */
    }
  }, [adopt]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The bootstrap revision changes after an administrator saves; refetch then,
  // so every signed-in screen picks up a rename without a reload.
  useEffect(() => {
    if (brandingRev !== recordRef.current.rev) void refresh();
  }, [brandingRev, refresh]);

  useEffect(() => {
    applyBranding(record.branding);
  }, [record]);

  return (
    <BrandingContext.Provider value={{ ...record, refresh, adopt }}>{children}</BrandingContext.Provider>
  );
}

export function useBranding(): BrandingContextValue {
  const value = useContext(BrandingContext);
  if (!value) throw new Error('useBranding must be used inside BrandingProvider');
  return value;
}

/* ------------------------------ image pipeline ----------------------------- */

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('That file could not be read as an image.'));
    image.src = source;
  });
}

function canvas(width: number, height: number): { element: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  const context = element.getContext('2d');
  if (!context) throw new Error('This browser cannot process images.');
  return { element, context };
}

function encodePhoto(canvas: HTMLCanvasElement, quality: number): string {
  const webp = canvas.toDataURL('image/webp', quality);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', quality);
}

export type BrandAssetSlot = 'logo' | 'icon' | 'splash';

/**
 * Prepares an uploaded brand image on the device: squares for the mark/icon,
 * a 16:9 backdrop for the splash. The splash is encoded as WebP at up to
 * 2560×1440, which gives large screens useful extra detail while staying
 * smaller than the old 1920 JPEG. Marks stay at 512px because they render at
 * 56–88 CSS pixels; a 4K/8K mark would only add bytes and decode work.
 */
export async function prepareBrandAsset(file: File, slot: BrandAssetSlot): Promise<string> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
    throw new Error('Choose a PNG, JPEG or WebP image.');
  }
  if (file.size > 25 * 1024 * 1024) throw new Error('That image is very large. Try one under 25 MB.');
  const limit =
    slot === 'splash' ? BRANDING_LIMITS.splashBytes : slot === 'icon' ? BRANDING_LIMITS.iconBytes : BRANDING_LIMITS.logoBytes;

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    if (slot === 'splash') {
      for (const [width, quality] of [
        [2560, 0.8],
        [1920, 0.76],
        [1440, 0.7],
        [1080, 0.64],
      ] as const) {
        const height = Math.round((width * 9) / 16);
        const { element, context } = canvas(width, height);
        const scale = Math.max(width / image.width, height / image.height);
        const drawWidth = image.width * scale;
        const drawHeight = image.height * scale;
        context.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
        const dataUrl = encodePhoto(element, quality);
        if (imageBytes(dataUrl) <= limit) return dataUrl;
      }
      throw new Error('That photo does not compress small enough. Try a simpler image.');
    }

    // Marks are never displayed larger than about 88 CSS pixels. 512px already
    // covers a 4K screen at more than 2× density, so larger marks are waste.
    for (const side of [512, 384, 256]) {
      const { element, context } = canvas(side, side);
      const scale = Math.min(side / image.width, side / image.height);
      const drawWidth = image.width * scale;
      const drawHeight = image.height * scale;
      // Contain, centred, on a transparent background.
      context.drawImage(image, (side - drawWidth) / 2, (side - drawHeight) / 2, drawWidth, drawHeight);
      const dataUrl = element.toDataURL('image/png');
      if (imageBytes(dataUrl) <= limit) return dataUrl;
    }
    throw new Error('That image does not compress small enough. Try a simpler mark.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** Download name for an exported brand. */
export function brandFileSlug(appName: string): string {
  return (
    appName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'household'
  );
}

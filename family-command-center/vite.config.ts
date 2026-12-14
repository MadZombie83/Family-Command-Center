import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEMES } from './web/src/lib/themes';
import { wiredFolders, writeFrameManifest } from './scripts/frame-manifest';
import { frontendLicenseAssets } from './scripts/lib/licenses.mjs';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * Boots the saved scheme before the bundle loads.
 *
 * A deferred module runs after the first paint, so a light-theme phone could
 * flash the dark default. This file only needs the few tokens that colour the
 * initial screen; it is generated from THEMES so it cannot drift. It is emitted
 * as a real file rather than inlined so the server can keep a strict
 * `script-src 'self'` policy.
 */
function themeBoot(): Plugin {
  const map = Object.fromEntries(
    THEMES.map((theme) => [
      theme.id,
      [theme.tokens.bg, theme.tokens.panel, theme.tokens.text, theme.tokens.accent, theme.tokens.mode],
    ]),
  );
  const code = `(function(){try{
var root=document.documentElement;
var q=new URLSearchParams(location.search);
var explicitTv=q.get('tv')==='1'||q.get('mode')==='tv';
var explicitWeb=q.get('tv')==='0'||q.get('mode')==='web';
var tvHost=location.hostname==='tv'||/Tizen|SMART-TV|SmartTV|Web0S|Android TV|Google TV/i.test(navigator.userAgent);
var stored=localStorage.getItem('fcc.mode');
var isTv=explicitTv||(!explicitWeb&&tvHost&&stored==='tv');
if(isTv)root.dataset.mode='tv';
if(explicitTv)localStorage.setItem('fcc.mode','tv');else if(explicitWeb||!tvHost)localStorage.setItem('fcc.mode','web');
var saved=JSON.parse(localStorage.getItem('fcc.appearance.v2')||'null');
var theme=saved&&saved.theme?saved.theme:null;
var id=theme?theme.id:'slate';
if(theme&&theme.auto){id=(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)?theme.darkId:theme.lightId;}
var built=${JSON.stringify(map)};
var t=id==='custom'&&theme&&theme.custom?[theme.custom.bg,theme.custom.panel,theme.custom.text,theme.custom.accent,theme.custom.mode]:(built[id]||built.slate);
root.dataset.theme=id;root.dataset.themeMode=t[4];
root.style.setProperty('--bg-0',t[0]);root.style.setProperty('--bg-1',t[0]);
root.style.setProperty('--panel-1',t[1]);root.style.setProperty('--text',t[2]);
root.style.setProperty('--accent',t[3]);
root.style.backgroundColor=t[0];
var meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.setAttribute('content',t[0]);
}catch(e){}})();`;
  return {
    name: 'fcc-theme-boot',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if ((request.url ?? '').split('?')[0] !== '/theme-boot.js') return next();
        response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        response.setHeader('Cache-Control', 'no-cache');
        response.end(code);
      });
    },
    transformIndexHtml() {
      return [
        { tag: 'link', attrs: { rel: 'preload', as: 'script', href: '/theme-boot.js' }, injectTo: 'head' },
        { tag: 'script', attrs: { src: '/theme-boot.js' }, injectTo: 'head-prepend' },
      ];
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'theme-boot.js', source: code });
    },
  };
}

/**
 * Keeps `public/effects/cartoon/frames/manifest.json` current while the dev
 * server runs, so dropping a folder of frames into that directory is the whole
 * import step: the manifest is rewritten, the page reloads, and the set is in the
 * frame player.
 */
function frameManifest(): Plugin {
  const framesDir = fileURLToPath(new URL('./web/public/effects/cartoon/frames', import.meta.url));
  return {
    name: 'fcc-frame-manifest',
    // A fresh checkout has no manifest yet, and the app imports it, so write it
    // before the first request rather than waiting for a frame file to change.
    buildStart() {
      writeFrameManifest();
    },
    configureServer(server) {
      writeFrameManifest();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const rebuild = (file: string) => {
        if (!file.startsWith(framesDir) || file.endsWith('manifest.json')) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          try {
            if (writeFrameManifest()) server.ws.send({ type: 'full-reload' });
          } catch (error) {
            server.config.logger.error(`frame manifest: ${error instanceof Error ? error.message : String(error)}`);
          }
        }, 150);
      };
      server.watcher.add(framesDir);
      server.watcher.on('add', rebuild);
      server.watcher.on('unlink', rebuild);
    },
  };
}

/**
 * Deletes the frame folders the dashboard never draws from the packaged build.
 *
 * Frames live in `public/` so the player can fetch them by URL in dev, which
 * means Vite copies every set. Only `FRAMED_SCENES` are drawn, so the rest are
 * removed from the output, and the shipped manifest is cut down to match — a TV
 * install should not carry art it never puts on screen.
 */
function shipWiredFrames(): Plugin {
  return {
    name: 'fcc-wired-frames',
    apply: 'build',
    closeBundle() {
      const out = fileURLToPath(new URL('./dist/web/effects/cartoon/frames', import.meta.url));
      if (!existsSync(out)) return;
      const shipped = new Set(wiredFolders());
      const kept: string[] = [];
      const dropped: string[] = [];
      for (const entry of readdirSync(out, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (shipped.has(entry.name)) {
          kept.push(entry.name);
          continue;
        }
        rmSync(join(out, entry.name), { recursive: true, force: true });
        dropped.push(entry.name);
      }
      const manifestPath = join(out, 'manifest.json');
      if (existsSync(manifestPath) && dropped.length) {
        let manifest: { sets?: Record<string, { dir?: string }>; warnings?: string[] } | null = null;
        try {
          manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
        } catch (error) {
          this.warn(`frames: the built manifest is unreadable (${(error as Error).message}); leaving it as generated`);
        }
        if (manifest?.sets) {
          for (const [key, set] of Object.entries(manifest.sets)) {
            if (!shipped.has(set.dir ?? key)) delete manifest.sets[key];
          }
          // A warning names the folder it came from, so drop the ones that left.
          manifest.warnings = (manifest.warnings ?? []).filter((warning) =>
            !dropped.some((dir) => warning.startsWith(`${dir}/`) || warning.startsWith(`${dir}:`)),
          );
          writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
        }
      }
      if (dropped.length) this.info(`frames: shipped ${kept.join(', ') || 'nothing'}, dropped ${dropped.length} unwired folder(s)`);
    },
  };
}

/** Retain full notices for web/TV clients which do not ship node_modules. */
function licenseNotices(): Plugin {
  return {
    name: 'fcc-license-notices',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = (request.url ?? '').split('?')[0].replace(/^\/licenses\//, '');
        if (!(request.url ?? '').startsWith('/licenses/')) return next();
        const assets = frontendLicenseAssets();
        if (!Object.hasOwn(assets, file)) return next();
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        response.end(assets[file]);
      });
    },
    generateBundle() {
      for (const [file, source] of Object.entries(frontendLicenseAssets())) {
        this.emitFile({ type: 'asset', fileName: `licenses/${file}`, source });
      }
    },
  };
}

export default defineConfig({
  root: 'web',
  // Absolute asset URLs: the app has two-segment routes (/invite/<token>), where a
  // relative "assets/…" would resolve to /invite/assets/… and 404 into index.html.
  base: '/',
  plugins: [licenseNotices(), themeBoot(), frameManifest(), shipWiredFrames(), react()],
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.FCC_API_URL ?? 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    target: 'es2020',
  },
  define: {
    __FCC_VERSION__: JSON.stringify(pkg.version),
  },
  cacheDir: `${rootDir}node_modules/.vite`,
});

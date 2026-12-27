import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statfsSync, statSync } from 'node:fs';
import path from 'node:path';
import { detectCarribrary, readSharedSites, saveSharedSites, validateSharedSite } from '../shared-sites.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { assertSameOrigin, requireAuth, requirePermission } from '../auth/guards.js';
import { requestBoundary, requireLocalSetup } from '../auth/request-boundary.js';
import { ApiError } from '../lib/http.js';
import { getSupervisorStatus, supervisorAction, supervisorConfigured } from '../lib/supervisor-control.js';
import {
  checkCaddyConfiguration,
  getInstallationView,
  saveInstallation,
  type InstallationPatch,
} from '../services/installation.js';
import { reloadLocalHttps } from '../caddy.js';

const patchSchema = z.object({
  lanAccess: z.boolean().optional(),
  sharedHttpsDomain: z.string().max(253).nullable().optional(),
  httpsDomain: z.string().max(253).nullable().optional(),
  httpsEmail: z.string().max(254).nullable().optional(),
  httpsPort: z.number().int().min(1).max(65535).optional(),
  httpPort: z.number().int().min(1).max(65535).optional(),
  publicUrl: z.string().max(500).nullable().optional(),
  localHttpsDomain: z.string().max(253).nullable().optional(),
  localHttpsPort: z.number().int().min(1).max(65535).optional(),
  localHttpsCertFile: z.string().max(1000).nullable().optional(),
  localHttpsKeyFile: z.string().max(1000).nullable().optional(),
  caddyBinary: z.string().max(1000).nullable().optional(),
  googleClientId: z.string().max(500).nullable().optional(),
  googleClientSecret: z.string().max(1000).nullable().optional(),
  microsoftClientId: z.string().max(500).nullable().optional(),
  microsoftClientSecret: z.string().max(1000).nullable().optional(),
  microsoftTenant: z.string().max(200).nullable().optional(),
  restart: z.boolean().optional(),
});

const siteChange = z.object({
  site: z.object({ name: z.string().max(80), hostname: z.string().max(253), port: z.number().int(), kind: z.enum(['other', 'carribrary']) }).optional(),
  remove: z.string().max(253).optional(),
  confirmPublic: z.boolean().optional(),
});

function admin() {
  return (request: Parameters<typeof requireAuth>[0]) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    return ctx;
  };
}

interface StorageStatus {
  supported: boolean;
  reason?: string;
  device: string;
  totalBytes: number;
  freeBytes: number;
  growableBytes: number;
  local: boolean;
}

/** Report the installed household partition and the free disk space after it. */
function storageStatus(config: AppConfig, local: boolean): StorageStatus {
  const unsupported = (reason: string): StorageStatus => ({ supported: false, reason, device: '', totalBytes: 0, freeBytes: 0, growableBytes: 0, local });
  if (!config.appliance) return unsupported('This server is not running on FCC OS.');
  let cmdline = '';
  try { cmdline = readFileSync('/proc/cmdline', 'utf8'); } catch { return unsupported('The boot options could not be read.'); }
  if (cmdline.split(/\s+/).includes('boot=live')) return unsupported('The live USB session keeps data in its persistence file. Install FCC OS to a disk to have storage that can grow.');
  if (!existsSync('/var/lib/fcc')) return unsupported('Household storage was not found.');
  let stats;
  try { stats = statfsSync('/var/lib/fcc', { bigint: true }); } catch { return unsupported('Household storage could not be read.'); }
  const totalBytes = Number(stats.blocks * stats.bsize);
  const freeBytes = Number(stats.bavail * stats.bsize);
  const mounted = spawnSync('findmnt', ['-no', 'SOURCE', '--target', '/var/lib/fcc'], { encoding: 'utf8' });
  const source = mounted.status === 0 ? (mounted.stdout.trim().split('\n')[0] ?? '') : '';
  if (!source.startsWith('/dev/')) return { supported: true, local, device: '', totalBytes, freeBytes, growableBytes: 0 };
  let resolved = source;
  try { resolved = realpathSync(source); } catch { return { supported: true, local, device: source, totalBytes, freeBytes, growableBytes: 0 }; }
  const name = path.basename(resolved);
  // Only a disk partition can grow into free space at the end of its disk.
  if (!existsSync(`/sys/class/block/${name}/partition`)) return { supported: true, local, device: resolved, totalBytes, freeBytes, growableBytes: 0 };
  const part = spawnSync('lsblk', ['-dn', '-o', 'PKNAME', resolved], { encoding: 'utf8' });
  const disk = part.status === 0 ? (part.stdout.trim().split('\n')[0] ?? '') : '';
  if (!disk) return { supported: true, local, device: resolved, totalBytes, freeBytes, growableBytes: 0 };
  // The data partition must be the last one on its disk. Growing any other
  // partition would run over the partitions that follow it.
  const disks = spawnSync('lsblk', ['-nrno', 'NAME', `/dev/${disk}`], { encoding: 'utf8' });
  const partitions = disks.status === 0 ? disks.stdout.trim().split('\n').filter(Boolean) : [];
  if (partitions[partitions.length - 1] !== name) return { supported: true, local, device: resolved, totalBytes, freeBytes, growableBytes: 0 };
  let growableBytes = 0;
  try {
    const start = Number(readFileSync(`/sys/class/block/${name}/start`, 'utf8').trim());
    const size = Number(readFileSync(`/sys/class/block/${name}/size`, 'utf8').trim());
    const diskSize = Number(readFileSync(`/sys/block/${disk}/size`, 'utf8').trim());
    // Keep 1 MiB free at the end of the disk for the backup partition table.
    growableBytes = Math.max(0, (diskSize - start - size - 2048) * 512);
  } catch { growableBytes = 0; }
  return { supported: true, local, device: resolved, totalBytes, freeBytes, growableBytes };
}

export default async function installationRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  const adminFor = admin();
  const startupSites = config.httpsDomain ? JSON.stringify(readSharedSites(config)) : "[]";

  app.get('/api/installation', async (request) => {
    adminFor(request);
    return {
      installation: getInstallationView(config),
      supervisor: await getSupervisorStatus(config),
    };
  });

  app.get('/api/installation/storage', async (request) => {
    adminFor(request);
    return storageStatus(config, requestBoundary(request).kind === 'local');
  });

  app.post('/api/installation/storage/grow', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    adminFor(request);
    requireLocalSetup(request);
    const status = storageStatus(config, true);
    if (!status.supported) throw ApiError.badRequest(status.reason ?? 'Storage growth is not available.');
    if (status.growableBytes < 16 * 1024 * 1024) {
      throw ApiError.badRequest('There is no free disk space after the household storage partition to grow into.');
    }
    // The appliance helper is the only privileged part: systemd runs it as root
    // and polkit allows the server account to start that one unit.
    const resultPath = '/run/fcc-os/storage-grow.json';
    const startedAt = Date.now();
    const started = await new Promise<{ ok: boolean; reason?: string }>((resolve) => {
      const child = spawn('systemctl', ['start', 'fcc-os-grow.service'], { stdio: 'ignore' });
      const timer = setTimeout(() => {
        child.kill();
        resolve({ ok: false, reason: 'The storage grow request timed out.' });
      }, 120000);
      child.once('error', (error) => {
        clearTimeout(timer);
        resolve({ ok: false, reason: error.message });
      });
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        resolve({ ok: code === 0, reason: code === 0 ? undefined : `systemctl exited with ${code ?? signal}.` });
      });
    });
    // Read only a report written by this request: an old result file must not
    // hide a failure that happened before the helper could write a new one.
    let report: { ok?: boolean; message?: string } = {};
    try {
      if (statSync(resultPath).mtimeMs >= startedAt - 1000) {
        report = JSON.parse(readFileSync(resultPath, 'utf8'));
      }
    } catch { report = {}; }
    if (!started.ok || report.ok !== true) {
      throw new ApiError(502, 'grow_failed', report.message ?? started.reason ?? 'The household storage did not grow.');
    }
    return { ok: true, message: report.message ?? 'Household storage grew.', storage: storageStatus(config, true) };
  });

  app.get('/api/installation/supervisor', async (request) => {
    adminFor(request);
    return {
      configured: supervisorConfigured(config),
      supervisor: await getSupervisorStatus(config),
    };
  });

  app.patch('/api/installation', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    adminFor(request);
    const body = patchSchema.parse(request.body);
    const { restart, ...patch } = body;
    requireLocalSetup(request);
    const installation = saveInstallation(config, patch as InstallationPatch);
    const caddy = checkCaddyConfiguration(config);

    let restartScheduled = false;
    if (restart) {
      const supervisor = await getSupervisorStatus(config);
      if (supervisor.available) {
        const result = await supervisorAction(config, 'restart');
        restartScheduled = Boolean(result?.ok);
      }
    }

    return {
      installation,
      caddy,
      restartScheduled,
      restartRequired: !restartScheduled && (patch.lanAccess !== undefined || patch.sharedHttpsDomain !== undefined || patch.httpsDomain !== undefined || patch.httpsPort !== undefined || patch.httpPort !== undefined || patch.publicUrl !== undefined || patch.localHttpsDomain !== undefined || patch.localHttpsPort !== undefined || patch.localHttpsCertFile !== undefined || patch.localHttpsKeyFile !== undefined),
      supervisor: await getSupervisorStatus(config),
    };
  });

  app.get('/api/installation/shared-sites', async request => {
    adminFor(request);
    requireLocalSetup(request);
    const sites = readSharedSites(config);
    return { sites, hosting: Boolean(config.httpsDomain), httpPort: config.httpPort, httpsPort: config.httpsPort,
      restartRequired: JSON.stringify(sites) !== startupSites };
  });

  app.get('/api/installation/shared-sites/detect', async request => {
    adminFor(request);
    requireLocalSetup(request);
    return { hostname: await detectCarribrary(4174) };
  });

  app.post('/api/installation/shared-sites', async request => {
    assertSameOrigin(request, config.allowedOrigins);
    adminFor(request);
    requireLocalSetup(request);
    if (!config.httpsDomain) throw ApiError.badRequest('Start FCC-managed public HTTPS before adding another app.');
    const change = siteChange.parse(request.body);
    const sites = readSharedSites(config);
    if (change.site && !change.remove) {
      if (!change.confirmPublic) throw ApiError.badRequest('Confirm that you want this local app available on the internet.');
      if (sites.length >= 20) throw ApiError.badRequest('This host supports up to 20 added apps.');
      const site = validateSharedSite(config, change.site, sites.map(item => item.hostname));
      if (site.kind === 'carribrary' && await detectCarribrary(site.port) !== site.hostname)
        throw ApiError.badRequest('Save the matching hostname in Carribrary’s Shared HTTPS setup and restart Carribrary before connecting.');
      // Recheck after the asynchronous probe to avoid losing another administrator’s edit.
      const latest = readSharedSites(config);
      if (!config.httpsDomain || JSON.stringify(latest) !== JSON.stringify(sites)) throw new ApiError(409, 'shared_sites_changed', 'Refresh the sites and try again.');
      sites.push(site);
    } else if (change.remove && !change.site) {
      const index = sites.findIndex(site => site.hostname === change.remove);
      if (index < 0) throw ApiError.badRequest('That app connection no longer exists.');
      sites.splice(index, 1);
    } else throw ApiError.badRequest('Choose an app to add or disconnect.');
    const check = checkCaddyConfiguration(config, sites);
    if (!check.ok) throw ApiError.badRequest(check.message);
    saveSharedSites(config, sites);
    return { sites };
  });

  app.post('/api/installation/check', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    adminFor(request);
    requireLocalSetup(request);
    return { caddy: checkCaddyConfiguration(config), installation: getInstallationView(config) };
  });

  app.post('/api/installation/local-https/reload', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    adminFor(request);
    requireLocalSetup(request);
    if (!config.localHttpsDomain) {
      throw ApiError.badRequest('LAN HTTPS is not configured. Save the LAN HTTPS settings and restart FCC first.');
    }
    const status = await reloadLocalHttps(config);
    if (!status) {
      throw new ApiError(409, 'local_https_not_running', 'LAN HTTPS is not running with the saved settings. Restart FCC, then select Reload certificate again.');
    }
    return { ok: status.enabled && !status.reason, localHttps: status, installation: getInstallationView(config) };
  });

  app.post('/api/installation/:action', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    adminFor(request);
    requireLocalSetup(request);
    const { action } = z
      .object({ action: z.enum(['start', 'stop', 'restart', 'shutdown', 'poweroff']) })
      .parse(request.params);
    if (action === 'shutdown') {
      throw ApiError.badRequest('Use the tray icon to close the server manager.');
    }
    if (action === 'poweroff') {
      // FCC OS only: the appliance has no desktop, so the household shuts the
      // computer down from the screen. A normal install keeps its tray menu.
      if (!config.appliance) {
        throw ApiError.badRequest('This server is not running on FCC OS. Use the tray icon to close it.');
      }
      const shutdown = await new Promise<{ ok: boolean; reason?: string }>((resolve) => {
        const child = spawn('systemctl', ['poweroff'], { stdio: 'ignore' });
        const timer = setTimeout(() => {
          child.kill();
          resolve({ ok: false, reason: 'The shutdown request timed out.' });
        }, 5000);
        child.once('error', (error) => {
          clearTimeout(timer);
          resolve({ ok: false, reason: error.message });
        });
        child.once('exit', (code, signal) => {
          clearTimeout(timer);
          resolve({ ok: code === 0, reason: code === 0 ? undefined : `systemctl exited with ${code ?? signal}.` });
        });
      });
      if (!shutdown.ok) {
        throw new ApiError(502, 'poweroff_failed', shutdown.reason ?? 'The computer did not accept the shutdown request.');
      }
      return { ok: true, action };
    }
    const result = await supervisorAction(config, action);
    if (!result) {
      throw new ApiError(
        503,
        'supervisor_unavailable',
        'The desktop server manager is not running. Start Family Command Center from its tray or Start-menu entry.',
      );
    }
    if (!result.ok) {
      throw new ApiError(502, 'supervisor_failed', 'The desktop server manager refused that action.');
    }
    return {
      ok: true,
      action,
      supervisor: await getSupervisorStatus(config),
    };
  });
}

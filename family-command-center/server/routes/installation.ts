import { spawn } from 'node:child_process';
import { detectCarribrary, readSharedSites, saveSharedSites, validateSharedSite } from '../shared-sites.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { assertSameOrigin, requireAuth, requirePermission } from '../auth/guards.js';
import { requireLocalSetup } from '../auth/request-boundary.js';
import { ApiError } from '../lib/http.js';
import { getSupervisorStatus, supervisorAction, supervisorConfigured } from '../lib/supervisor-control.js';
import {
  checkCaddyConfiguration,
  getInstallationView,
  saveInstallation,
  type InstallationPatch,
} from '../services/installation.js';

const patchSchema = z.object({
  lanAccess: z.boolean().optional(),
  sharedHttpsDomain: z.string().max(253).nullable().optional(),
  httpsDomain: z.string().max(253).nullable().optional(),
  httpsEmail: z.string().max(254).nullable().optional(),
  httpsPort: z.number().int().min(1).max(65535).optional(),
  httpPort: z.number().int().min(1).max(65535).optional(),
  publicUrl: z.string().max(500).nullable().optional(),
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
      restartRequired: !restartScheduled && (patch.lanAccess !== undefined || patch.sharedHttpsDomain !== undefined || patch.httpsDomain !== undefined || patch.httpsPort !== undefined || patch.httpPort !== undefined || patch.publicUrl !== undefined),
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

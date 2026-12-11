import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config.js';
import { loopbackHost, thisHostSummary } from '../config.js';
import { requireAuth } from '../auth/guards.js';
import { invitationOrigin, requestBoundary } from '../auth/request-boundary.js';
import { ApiError } from '../lib/http.js';
import type { ServerConnections } from '../../shared/connections.js';

export function lanStatus(config: AppConfig, listening: string | null) {
  const enabled = config.lanAccess !== false;
  const available = listening !== null && !loopbackHost(listening);
  // FCC_HOST names a loopback address, so a restart cannot widen the bind.
  // A wildcard or LAN address there is not a pin.
  const pinnedByEnv = loopbackHost(process.env.FCC_HOST);
  return { enabled, available, pinnedByEnv, restartRequired: !pinnedByEnv && enabled !== available };
}

export default async function connectionsRoutes(app: FastifyInstance, config: AppConfig) {
  app.get('/api/connections', async (request): Promise<ServerConnections> => {
    const ctx = requireAuth(request);
    if (ctx.device === 'tv' || !['admin', 'parent'].includes(ctx.profile.role)) throw ApiError.forbidden();
    const address = app.server.address();
    const listening = address && typeof address !== 'string' ? address.address : null;
    const { enabled, available, pinnedByEnv, restartRequired } = lanStatus(config, listening);
    const addresses = [...new Set(thisHostSummary(config).addresses)]
      .filter((ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
      .filter((ip) => !listening || ['0.0.0.0', '::'].includes(listening) || ip === listening)
      .sort((left, right) => Number(right.startsWith('192.168.')) - Number(left.startsWith('192.168.')) || left.localeCompare(right));
    return {
      lanEnabled: enabled,
      lanAvailable: available,
      lanPinnedByEnv: pinnedByEnv,
      restartRequired,
      lanUrls: addresses.map((ip) => `http://${ip}:${config.port}`),
      publicUrl: invitationOrigin(config) ?? null,
      currentOrigin: requestBoundary(request).origin,
    };
  });
}

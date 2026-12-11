import { getResponder, type Responder, type ServiceOptions } from '@homebridge/ciao';
import { createHash } from 'node:crypto';
import os from 'node:os';
import type { FastifyBaseLogger } from 'fastify';
import { loopbackHost, type AppConfig } from '../config.js';

/** Public connection hints only: no household names, account state or pairing secrets. */
export function discoveryService(config: Pick<AppConfig, 'host' | 'port' | 'lanAccess'>, hostname = os.hostname()): ServiceOptions | null {
  const host = config.host.toLowerCase();
  if (config.lanAccess === false || loopbackHost(host) || host.startsWith('127.') || host.startsWith('::ffff:127.')) return null;
  const label = hostname.replace(/[^a-zA-Z0-9-]/g, '-').slice(0, 32) || 'server';
  // Distinguish servers/ports even when independent households use the same machine name.
  const suffix = createHash('sha256').update(`${hostname}:${config.port}`).digest('hex').slice(0, 6);
  return {
    name: `FCC on ${label} (${config.port})`, type: 'fcc', port: config.port,
    hostname: `fcc-${label}-${suffix}`,
    txt: { path: '/', protocol: 'http', discovery: '1' },
    disabledIpv6: config.host === '0.0.0.0',
    ...(!['0.0.0.0', '::'].includes(config.host) ? { restrictedAddresses: [config.host] } : {}),
  };
}

/** Discovery failure must never prevent the household HTTP server from running. */
export function startLanDiscovery(config: AppConfig, log: Pick<FastifyBaseLogger, 'warn' | 'info'>): () => Promise<void> {
  const service = discoveryService(config);
  if (!service) return async () => {};
  let responder: Responder | undefined;
  try {
    responder = getResponder();
    const activeResponder = responder;
    const advertised = responder.createService(service);
    void advertised.advertise().then(() => log.info('Local FCC discovery is available (_fcc._tcp).'))
      .catch(error => log.warn({ err: error }, 'Local discovery unavailable; QR codes and manual addresses still work.'));
    let stopped = false;
    return async () => {
      if (stopped) return;
      stopped = true;
      await activeResponder.shutdown().catch(error => log.warn({ err: error }, 'Could not stop local discovery cleanly.'));
    };
  } catch (error) {
    void responder?.shutdown().catch(() => {});
    log.warn({ err: error }, 'Local discovery unavailable; QR codes and manual addresses still work.');
    return async () => {};
  }
}

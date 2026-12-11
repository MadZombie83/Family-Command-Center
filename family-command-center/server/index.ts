import { loadConfig, thisHostSummary } from './config.js';
import { buildApp } from './app.js';
import { caddyStatus, startCaddy, type CaddyProcess } from './caddy.js';
import { startFeedScheduler } from './services/calendar-feeds.js';
import { syncDueConnections } from './services/calendar-connections.js';
import { get } from './db.js';
import { startLanDiscovery } from './services/lan-discovery.js';

const config = loadConfig();

const app = await buildApp({ config });
let stopDiscovery = async () => {};
app.addHook('onClose', async () => { await stopDiscovery(); });
let caddy: CaddyProcess | null = null;
const stopFeedScheduler = startFeedScheduler(app.log);
const connectionTimer = setInterval(() => {
  const timezone = get<{ timezone: string }>('SELECT timezone FROM household LIMIT 1')?.timezone ?? 'UTC';
  void syncDueConnections(timezone, config, app.log);
}, 15 * 60_000);
connectionTimer.unref?.();

try {
  await app.listen({ host: config.host, port: config.port });
  stopDiscovery = startLanDiscovery(config, app.log);
  caddy = await startCaddy(config, app.log);
  const status = caddyStatus(config);
  const lanUrls = ['127.0.0.1', '::1', 'localhost'].includes(config.host) ? []
    : thisHostSummary(config).addresses.map((address) => `http://${address}:${config.port}`);
  if (status.enabled) {
    app.log.info(
      `Family Command Center is available at ${status.publicUrl} ` +
        `(LAN: ${lanUrls.join(', ') || 'off'}; Caddy is listening on :${config.httpsPort}, Node on ${config.host}:${config.port})`,
    );
    app.log.info(
      `Forward external TCP 443 to this computer's port ${config.httpsPort} and external TCP 80 to ${config.httpPort} so Let's Encrypt can issue and renew the certificate.`,
    );
  } else {
    app.log.info(
      `Family Command Center listening on http://localhost:${config.port} ` +
        `(LAN: ${lanUrls.join(', ') || 'off'}${config.sharedHttpsDomain ? `; Shared HTTPS: https://${config.sharedHttpsDomain}` : ''})`,
    );
  }
} catch (err) {
  app.log.error(err, 'Failed to start the household server');
  await caddy?.stop();
  await app.close().catch(() => undefined);
  process.exit(1);
}

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`);
  stopFeedScheduler();
  clearInterval(connectionTimer);
  try {
    await caddy?.stop();
    await app.close();
    process.exit(0);
  } catch (err) {
    app.log.error(err, 'Error during shutdown');
    process.exit(1);
  }
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

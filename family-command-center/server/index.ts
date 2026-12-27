import { loadConfig, thisHostSummary } from './config.js';
import { buildApp } from './app.js';
import { caddyStatus, localHttpsStatus, startCaddy, startLocalHttps, type CaddyProcess, type LocalHttpsProcess } from './caddy.js';
import { startFeedScheduler } from './services/calendar-feeds.js';
import { startNotificationScheduler } from './services/notification-scheduler.js';
import { startBackupScheduler } from './services/backup.js';
import { syncDueConnections } from './services/calendar-connections.js';
import { get } from './db.js';
import { startLanDiscovery } from './services/lan-discovery.js';

if (process.platform !== 'win32') process.umask(0o077);

const config = loadConfig();

const app = await buildApp({ config });
let stopDiscovery = async () => {};
app.addHook('onClose', async () => { await stopDiscovery(); });
let caddy: CaddyProcess | null = null;
let localHttps: LocalHttpsProcess | null = null;
let stopBackupScheduler = () => {};
const stopFeedScheduler = startFeedScheduler(app.log);
const stopNotificationScheduler = startNotificationScheduler(app.log);
const connectionTimer = setInterval(() => {
  const timezone = get<{ timezone: string }>('SELECT timezone FROM household LIMIT 1')?.timezone ?? 'UTC';
  void syncDueConnections(timezone, config, app.log);
}, 15 * 60_000);
connectionTimer.unref?.();

try {
  await app.listen({ host: config.host, port: config.port });
  stopDiscovery = startLanDiscovery(config, app.log);
  stopBackupScheduler = startBackupScheduler(config, app.log);
  caddy = await startCaddy(config, app.log);
  localHttps = await startLocalHttps(config, app.log);
  const status = caddyStatus(config);
  const localStatus = localHttps?.status() ?? localHttpsStatus(config);
  const lanUrls = ['127.0.0.1', '::1', 'localhost'].includes(config.host) ? []
    : thisHostSummary(config).addresses.map((address) => `http://${address}:${config.port}`);
  if (localStatus.configured && !localStatus.enabled) {
    app.log.warn(`LAN HTTPS is off: ${localStatus.reason ?? 'unknown reason'}`);
  }
  if (status.enabled) {
    app.log.info(
      `Family Command Center is available at ${status.publicUrl} ` +
        `(LAN: ${lanUrls.join(', ') || 'off'}; LAN HTTPS: ${localStatus.enabled ? localStatus.url : 'off'}; ` +
        `Caddy is listening on :${config.httpsPort}, Node on ${config.host}:${config.port})`,
    );
    app.log.info(
      `Forward external TCP 443 to this computer's port ${config.httpsPort} and external TCP 80 to ${config.httpPort} so Let's Encrypt can issue and renew the certificate.`,
    );
  } else {
    app.log.info(
      `Family Command Center listening on http://localhost:${config.port} ` +
        `(LAN: ${lanUrls.join(', ') || 'off'}; LAN HTTPS: ${localStatus.enabled ? localStatus.url : 'off'}` +
        `${config.sharedHttpsDomain ? `; Shared HTTPS: https://${config.sharedHttpsDomain}` : ''})`,
    );
  }
} catch (err) {
  app.log.error(err, 'Failed to start the household server');
  await localHttps?.stop();
  await caddy?.stop();
  await app.close().catch(() => undefined);
  process.exit(1);
}

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`);
  stopFeedScheduler();
  stopNotificationScheduler();
  stopBackupScheduler();
  clearInterval(connectionTimer);
  try {
    await localHttps?.stop();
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

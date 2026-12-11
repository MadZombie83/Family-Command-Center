import test from 'node:test';
import assert from 'node:assert/strict';
import { discoveryService } from '../server/services/lan-discovery.js';

test('local discovery respects LAN opt-out and advertises only connection metadata on the actual port', () => {
  const config = { host: '0.0.0.0', port: 8912, lanAccess: true };
  for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '127.0.0.2', '::1', '::ffff:127.0.0.1']) assert.equal(discoveryService({ ...config, host }), null);
  assert.equal(discoveryService({ ...config, lanAccess: false }), null);
  const advertised = discoveryService(config, 'kitchen-server')!;
  assert.equal(advertised.type, 'fcc');
  assert.equal(advertised.port, 8912);
  assert.equal(advertised.disabledIpv6, true, 'IPv4-only listener must not advertise IPv6 endpoints');
  assert.deepEqual(advertised.txt, { path: '/', protocol: 'http', discovery: '1' });
  assert.notEqual(advertised.hostname, discoveryService({ ...config, port: 8913 }, 'kitchen-server')!.hostname);
  assert.deepEqual(discoveryService({ ...config, host: '192.168.10.2' })!.restrictedAddresses, ['192.168.10.2']);
});

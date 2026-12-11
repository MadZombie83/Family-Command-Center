import test from 'node:test';
import assert from 'node:assert/strict';
import type { AppConfig } from '../server/config.js';
import { connectionHost } from '../server/config.js';
import { lanStatus } from '../server/routes/connections.js';

test('an explicit FCC_HOST controls the bind address', () => {
  // The reported bug: FCC_HOST=127.0.0.1 was widened to the whole LAN.
  assert.equal(connectionHost(true, '127.0.0.1', true), '127.0.0.1');
  assert.equal(connectionHost(true, '::1', true), '::1');
  assert.equal(connectionHost(true, 'localhost', true), 'localhost');
  assert.equal(connectionHost(true, '192.168.1.40', true), '192.168.1.40');
  assert.equal(connectionHost(true, '0.0.0.0', true), '0.0.0.0');
});

test('LAN access off keeps the listener on loopback', () => {
  // The bind is what enforces LAN access, so an explicit wildcard cannot
  // override it.
  assert.equal(connectionHost(false, '0.0.0.0', true), '127.0.0.1');
  assert.equal(connectionHost(false, '192.168.1.40', false), '127.0.0.1');
  assert.equal(connectionHost(false, undefined, false), '127.0.0.1');
});

test('the connection panel reports a pinned loopback bind honestly', () => {
  const config = { lanAccess: true } as AppConfig;
  const previous = process.env.FCC_HOST;
  try {
    delete process.env.FCC_HOST;
    // Toggle on, listener still loopback: a restart really will apply it.
    assert.deepEqual(lanStatus(config, '127.0.0.1'),
      { enabled: true, available: false, pinnedByEnv: false, restartRequired: true });
    process.env.FCC_HOST = '127.0.0.1';
    // FCC_HOST names loopback, so no restart can widen it and none is promised.
    assert.deepEqual(lanStatus(config, '127.0.0.1'),
      { enabled: true, available: false, pinnedByEnv: true, restartRequired: false });
    process.env.FCC_HOST = '0.0.0.0';
    // A wildcard bind is not a pin: turning LAN off still needs a restart.
    assert.deepEqual(lanStatus({ lanAccess: false } as AppConfig, '0.0.0.0'),
      { enabled: false, available: true, pinnedByEnv: false, restartRequired: true });
  } finally {
    if (previous === undefined) delete process.env.FCC_HOST; else process.env.FCC_HOST = previous;
  }
});

test('the config file keeps the installer-compatible default', () => {
  // Older installers wrote loopback here; the LAN toggle owns that choice.
  assert.equal(connectionHost(true, '127.0.0.1', false), '0.0.0.0');
  assert.equal(connectionHost(true, '::1', false), '0.0.0.0');
  assert.equal(connectionHost(true, undefined, false), '0.0.0.0');
  // A real address in the file is still used as written.
  assert.equal(connectionHost(true, '192.168.1.40', false), '192.168.1.40');
});

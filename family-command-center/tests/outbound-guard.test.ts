import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { assertSafeOutbound, isBlockedOutboundAddress, safeFetch } from '../server/lib/outbound.js';

function listen(handler: Parameters<typeof createServer>[1]): Promise<{ server: Server; base: string }> {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

test('link-local and metadata addresses are refused, home addresses stay allowed', () => {
  for (const address of [
    '169.254.169.254',
    '169.254.1.1',
    '::ffff:169.254.169.254',
    'fe80::1',
    'fd00:ec2::254',
    '168.63.129.16',
    '100.100.100.200',
  ]) {
    assert.equal(isBlockedOutboundAddress(address), true, address);
  }
  for (const address of ['127.0.0.1', '192.168.1.20', '10.0.0.5', '8.8.8.8', '2606:4700::1111']) {
    assert.equal(isBlockedOutboundAddress(address), false, address);
  }
});

test('a URL may not point at metadata space, but may point at this house', async () => {
  await assert.rejects(
    () => assertSafeOutbound(new URL('http://169.254.169.254/latest/meta-data/')),
    /link-local/,
  );
  await assert.doesNotReject(() => assertSafeOutbound(new URL('http://127.0.0.1:8123/api/health')));
  await assert.doesNotReject(() => assertSafeOutbound(new URL('http://192.168.1.20:8123/family.ics')));
});

test('a public calendar address cannot redirect into the link-local network', async () => {
  let hit = 0;
  const { server, base } = await listen((request, response) => {
    hit += 1;
    if (request.url === '/calendar.ics') {
      response.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      response.end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/calendar' });
    response.end('BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n');
  });
  try {
    await assert.rejects(() => safeFetch(`${base}/calendar.ics`), /link-local/);
    assert.equal(hit, 1, 'the redirect target is never requested');

    const direct = await safeFetch(`${base}/plain.ics`);
    assert.equal(direct.status, 200);
    assert.match(await direct.text(), /VCALENDAR/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('a redirect to another origin drops credentials, while a same-origin redirect keeps them', async () => {
  let targetAuth: string | undefined;
  let sameAuth: string | undefined;
  const target = await listen((request, response) => {
    targetAuth = request.headers.authorization;
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('ok');
  });
  const source = await listen((request, response) => {
    if (request.url === '/cross') {
      response.writeHead(302, { location: `${target.base}/target` });
      response.end();
      return;
    }
    if (request.url === '/same') {
      response.writeHead(302, { location: '/same-target' });
      response.end();
      return;
    }
    sameAuth = request.headers.authorization;
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('ok');
  });
  try {
    const cross = await safeFetch(`${source.base}/cross`, {
      headers: { authorization: 'Basic c2VjcmV0' },
    });
    assert.equal(cross.status, 200);
    await cross.text();
    assert.equal(targetAuth, undefined, 'a CalDAV password must not follow a redirect to another host');

    const same = await safeFetch(`${source.base}/same`, {
      headers: { authorization: 'Basic c2VjcmV0' },
    });
    assert.equal(same.status, 200);
    await same.text();
    assert.equal(sameAuth, 'Basic c2VjcmV0');
  } finally {
    await new Promise<void>((resolve) => source.server.close(() => resolve()));
    await new Promise<void>((resolve) => target.server.close(() => resolve()));
  }
});

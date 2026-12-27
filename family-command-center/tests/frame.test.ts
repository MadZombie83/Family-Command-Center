import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { InjectOptions } from 'fastify';
import { client, cookieFrom, injectClient, login, setupHousehold, startServer, type TestServer, type Client } from './helpers.js';
import { hasImageMetadata } from '../server/lib/image-metadata.js';
import {
  FRAME_DEFAULT_MAX_PHOTO_BYTES,
  FRAME_DEFAULT_MAX_TOTAL_BYTES,
  FRAME_MAX_PHOTO_BYTES_CAP,
  FRAME_PHOTO_BUNDLE_TYPE,
} from '../shared/frame.js';

/**
 * Family Frame: household albums, photo privacy and guest upload links.
 *
 * The guest endpoints are only reachable on the public boundary (a forwarded
 * HTTPS request from Caddy), so those calls go through app.inject with the same
 * headers Caddy sets. Household calls use a normal session cookie.
 */

const PUBLIC_ORIGIN = 'https://fcc.example.test';

function segment(marker: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(4);
  head[0] = 0xff;
  head[1] = marker;
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

/** A JPEG whose EXIF block names a real address. */
function jpegWithGps(): Buffer {
  const app0 = segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1'));
  const exif = segment(0xe1, Buffer.from('Exif\0\0GPSLatitude=40.7128; GPSLongitude=-74.0060; Make=Phone', 'latin1'));
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x20, 0x00, 0x30, 0x03,
    0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  ]);
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]), app0, exif, sof0, sos, Buffer.alloc(256, 0x11), Buffer.from([0xff, 0xd9]),
  ]);
}

function pngWithText(): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    return Buffer.concat([head, data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(3, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('tEXt', Buffer.from('Comment\0photo taken at Grandma house', 'latin1')),
    chunk('IDAT', Buffer.alloc(16, 0x22)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const jpeg = jpegWithGps();
const png = pngWithText();

async function fixture() {
  const dir = (await import('node:fs')).mkdtempSync(path.join((await import('node:os')).tmpdir(), 'fcc-frame-'));
  const web = path.join(dir, 'web');
  mkdirSync(path.join(web, 'assets'), { recursive: true });
  writeFileSync(path.join(web, 'index.html'), '<!doctype html><title>FCC app shell</title><div id="root"></div>');
  writeFileSync(path.join(web, 'assets', 'app.js'), 'console.log("app");');
  const server = await startServer({
    dir,
    config: {
      webDistPath: web,
      port: 8123,
      publicUrl: PUBLIC_ORIGIN,
      trustProxy: true,
      httpsDomain: 'fcc.example.test',
    },
  });
  const household = await setupHousehold(server);
  const admin = houseClient(server, household.cookie);
  return { server, dir, web, household, admin };
}

const TABLET_ADDRESS = { remoteAddress: '192.168.1.50', authority: '192.168.1.50:8123' };

async function tabletSession(
  f: { server: TestServer; household: { body: { bootstrap: any } } },
  userAgent = 'FamilyTablet/1.0',
  remoteAddress = '192.168.1.50',
): Promise<Client> {
  const address = { remoteAddress, authority: `${remoteAddress}:8123` };
  const anon = injectClient(f.server, { ...address, userAgent });
  const res = await anon.post('/api/auth/login', {
    profileId: f.household.body.bootstrap.me.id, secret: '1234', device: 'web',
  });
  if (res.status !== 200) throw new Error(`tablet login failed: ${res.status} ${await res.text()}`);
  return injectClient(f.server, { ...address, userAgent, cookie: cookieFrom(res) });
}

function houseClient(server: TestServer, cookie: string) {
  const base = client(server, cookie);
  return {
    ...base,
    /** Raw bytes, as a phone sends a photo. */
    upload: (url: string, bytes: Buffer, type = 'image/jpeg') =>
      fetch(`${server.base}${url}`, {
        method: 'POST',
        headers: { cookie, 'content-type': type },
        body: bytes,
      }),
    bytes: async (url: string): Promise<Buffer> =>
      Buffer.from(await (await fetch(`${server.base}${url}`, { headers: { cookie } })).arrayBuffer()),
  };
}

/** A guest request: forwarded HTTPS from Caddy, no cookie, like a phone outside. */
function guest(server: TestServer, url: string, options: Partial<InjectOptions> = {}) {
  return server.app.inject({
    url,
    remoteAddress: '127.0.0.1',
    ...options,
    headers: {
      host: 'fcc.example.test',
      'x-forwarded-host': 'fcc.example.test',
      'x-forwarded-proto': 'https',
      'x-forwarded-for': '198.51.100.20',
      ...options.headers,
    },
  });
}

function guestUpload(server: TestServer, token: string, bytes: Buffer, type = 'image/jpeg') {
  return guest(server, `/api/frame/invite/${token}/photos`, {
    method: 'POST',
    headers: { origin: PUBLIC_ORIGIN, 'content-type': type },
    payload: bytes,
  });
}

/** Encode the same envelope the browser upload helper sends. */
function photoBundle(original: Buffer, display: Buffer | null, thumbnail: Buffer | null): Buffer {
  const header = Buffer.from(JSON.stringify({
    originalLength: original.length,
    displayLength: display?.length ?? 0,
    thumbnailLength: thumbnail?.length ?? 0,
  }), 'utf8');
  const magic = Buffer.from('FCCPHOTO1', 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(header.length, 0);
  return Buffer.concat([
    magic,
    length,
    header,
    original,
    display ?? Buffer.alloc(0),
    thumbnail ?? Buffer.alloc(0),
  ]);
}

test('family photos drop their location and only the chosen album reaches a TV', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());

  const created = await f.admin.post('/api/frame/albums', { name: 'Grandkids' });
  assert.equal(created.status, 201, await created.clone().text());
  const album = (await created.json()) as { id: string; approvalRequired: boolean; photoCount: number };
  assert.equal(album.approvalRequired, false);

  const uploaded = await f.admin.upload(`/api/frame/albums/${album.id}/photos`, jpeg);
  assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const photo = (await uploaded.json()) as { id: string; status: string; width: number; height: number; fileUrl: string };
  assert.equal(photo.status, 'approved');
  assert.equal(photo.width, 48);
  assert.equal(photo.height, 32);

  // The file the server serves has no EXIF block and no address.
  const served = await f.admin.bytes(photo.fileUrl);
  assert.equal(hasImageMetadata(served), false, 'the EXIF block is gone');
  assert.ok(!served.toString('latin1').includes('GPSLatitude'), 'no GPS text survives');
  assert.ok(!served.toString('latin1').includes('Phone'), 'no device name survives');

  const storedDir = path.join(f.dir, 'frame');
  const stored = readdirSync(storedDir);
  assert.equal(stored.length, 1);
  assert.ok(!hasImageMetadata(Buffer.from((await import('node:fs')).readFileSync(path.join(storedDir, stored[0]!)))), 'the stored file is clean too');

  // PNG text chunks go as well.
  const pngUpload = await f.admin.upload(`/api/frame/albums/${album.id}/photos`, png, 'image/png');
  assert.equal(pngUpload.status, 201, await pngUpload.clone().text());
  const pngPhoto = (await pngUpload.json()) as { fileUrl: string; width: number; height: number };
  assert.equal(pngPhoto.width, 2);
  assert.equal(pngPhoto.height, 3);
  const pngServed = await f.admin.bytes(pngPhoto.fileUrl);
  assert.ok(!pngServed.toString('latin1').includes('Grandma house'), 'no PNG text survives');

  // A GIF renamed to JPEG is refused, and so is a plain text body.
  const notAPhoto = await f.admin.upload(`/api/frame/albums/${album.id}/photos`, Buffer.from('GIF89a'));
  assert.equal(notAPhoto.status, 400, 'an unsupported image is refused');
  const wrongType = await f.admin.upload(`/api/frame/albums/${album.id}/photos`, jpeg, 'text/plain');
  assert.equal(wrongType.status, 400, 'only an image body is read as a photo');
  assert.match(((await wrongType.json()) as { message: string }).message, /JPEG or PNG/i);

  // Two TVs, two settings rows. Both are off until a person turns them on.
  const off = await f.admin.get('/api/frame/device?key=tv-living-room');
  assert.equal(off.status, 200);
  assert.deepEqual(
    ((await off.json()) as { albumId: string | null; startOnPhotos: boolean; idleMinutes: number }).albumId,
    null,
  );
  assert.equal(((await (await f.admin.get('/api/frame/device?key=tv-living-room')).json()) as { startOnPhotos: boolean }).startOnPhotos, false);

  const savedLiving = await f.admin.put('/api/frame/device', {
    key: 'tv-living-room', albumId: album.id, startOnPhotos: true, idleMinutes: 15, slideshowSeconds: 20,
  });
  assert.equal(savedLiving.status, 200, await savedLiving.clone().text());
  const savedKitchen = await f.admin.put('/api/frame/device', { key: 'tv-kitchen', albumId: album.id });
  assert.equal(savedKitchen.status, 200);

  const living = (await (await f.admin.get('/api/frame/slideshow?key=tv-living-room')).json()) as {
    album: { id: string } | null;
    photos: { id: string }[];
  };
  assert.equal(living.album?.id, album.id);
  assert.equal(living.photos.length, 2, 'both approved photos reach the TV');
  const kitchenSettings = (await (await f.admin.get('/api/frame/device?key=tv-kitchen')).json()) as {
    startOnPhotos: boolean;
  };
  assert.equal(kitchenSettings.startOnPhotos, false, 'the second TV keeps its own startup setting');
  const unknownTv = (await (await f.admin.get('/api/frame/slideshow?key=tv-guest-room')).json()) as { photos: unknown[] };
  assert.equal(unknownTv.photos.length, 0, 'a TV nobody set up shows nothing');

  // A removed photo stops showing and its file is deleted.
  const removed = await f.admin.del(`/api/frame/photos/${photo.id}`);
  assert.equal(removed.status, 200, await removed.clone().text());
  const afterRemoval = (await (await f.admin.get('/api/frame/slideshow?key=tv-living-room')).json()) as {
    photos: { id: string }[];
  };
  assert.deepEqual(afterRemoval.photos.map((row) => row.id), [pngPhotoId(pngPhoto)], 'the removed photo is gone from the slideshow');
  const gone = await fetch(`${f.server.base}${photo.fileUrl}`, { headers: { cookie: f.household.cookie } });
  assert.equal(gone.status, 404, 'the removed file is no longer served');
  assert.equal(existsSync(path.join(storedDir, stored[0]!)), false, 'the removed file is deleted from disk');
});

function pngPhotoId(photo: { fileUrl: string }): string {
  const match = /\/api\/frame\/photos\/([^/]+)\/file/.exec(photo.fileUrl);
  return decodeURIComponent(match?.[1] ?? '');
}

test('a locked TV sets up its own photos, and a phone chooses which screen starts in them', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());

  const created = await f.admin.post('/api/frame/albums', { name: 'Grandkids' });
  const album = (await created.json()) as { id: string };
  assert.equal((await f.admin.upload(`/api/frame/albums/${album.id}/photos`, jpeg)).status, 201);

  // A television session starts with the household editing lock on.
  const profiles = (await (await f.admin.get('/api/profiles')).json()) as {
    profiles: { id: string; role: string }[];
  };
  const adminProfile = profiles.profiles.find((row) => row.role === 'admin');
  assert.ok(adminProfile, 'the household has an administrator');
  const tv = await login(f.server, adminProfile.id, '1234', 'tv');
  const bootstrap = (await (await tv.client.get('/api/bootstrap')).json()) as { readOnly: boolean };
  assert.equal(bootstrap.readOnly, true, 'the TV is locked by default');

  // The TV says hello, which is what puts it in the screen list.
  const hello = await tv.client.get('/api/frame/device?key=tv-hall&screen=1&name=Hallway%20TV');
  assert.equal(hello.status, 200, await hello.clone().text());
  const first = (await hello.json()) as { name: string; albumId: string | null; startOnPhotos: boolean };
  assert.equal(first.name, 'Hallway TV');
  assert.equal(first.albumId, null);
  assert.equal(first.startOnPhotos, false, 'photos at startup stay off until a person asks');

  // The lock does not stop the TV choosing its own album and startup screen.
  const setup = await tv.client.put('/api/frame/device', {
    key: 'tv-hall', albumId: album.id, startOnPhotos: true,
  });
  assert.equal(setup.status, 200, await setup.clone().text());
  assert.equal(((await setup.json()) as { startOnPhotos: boolean }).startOnPhotos, true);

  // Once an album exists, a locked TV makes no more of them.
  const newAlbum = await tv.client.post('/api/frame/albums', { name: 'From the TV' });
  assert.equal(newAlbum.status, 403, 'a locked TV cannot add a second album');
  assert.equal(((await newAlbum.json()) as { error: string }).error, 'tv_read_only');
  const newInvite = await tv.client.post(`/api/frame/albums/${album.id}/invites`, {});
  assert.equal(newInvite.status, 403, 'a locked TV cannot make upload links');

  // A phone sees the screen and can pick which TV starts in photos.
  const listed = (await (await f.admin.get('/api/frame/devices')).json()) as {
    screens: { key: string; name: string; albumId: string | null; albumName: string | null; startOnPhotos: boolean; lastSeenAt: string | null }[];
  };
  assert.equal(listed.screens.length, 1);
  assert.equal(listed.screens[0]?.name, 'Hallway TV');
  assert.equal(listed.screens[0]?.albumName, 'Grandkids');
  assert.equal(listed.screens[0]?.startOnPhotos, true);
  assert.ok(listed.screens[0]?.lastSeenAt, 'the list says when the screen was last seen');

  const renamed = await f.admin.put('/api/frame/device', { key: 'tv-hall', name: 'Living room' });
  assert.equal(renamed.status, 200, await renamed.clone().text());
  assert.equal(((await renamed.json()) as { name: string }).name, 'Living room');

  // Saving album settings for another device does not make it a TV. Only a
  // screen locked into Kiosk Studio joins the TV list.
  const kitchen = await f.admin.put('/api/frame/device', { key: 'tv-kitchen', albumId: album.id });
  assert.equal(kitchen.status, 200, await kitchen.clone().text());
  const kitchenBody = (await kitchen.json()) as { name: string; kioskLocked: boolean };
  assert.equal(kitchenBody.kioskLocked, false, 'an ordinary screen is not a TV');
  const beforeLock = (await (await f.admin.get('/api/frame/devices')).json()) as {
    screens: { name: string }[];
  };
  assert.deepEqual(beforeLock.screens.map((row) => row.name), ['Living room'], 'only the kiosk screen is listed');

  // Locking that tablet into Kiosk Studio gives it a name and counts it as a TV.
  // The lock request comes from the tablet's own session, not the manager phone.
  const tablet = await tabletSession(f);
  const lockedKitchen = await tablet.put(
    '/api/frame/device',
    { key: 'tv-kitchen', kioskLocked: true },
    { 'x-fcc-screen-key': 'tv-kitchen' },
  );
  assert.equal(lockedKitchen.status, 200, await lockedKitchen.clone().text());
  const kitchenLocked = (await lockedKitchen.json()) as { name: string; kioskLocked: boolean };
  assert.equal(kitchenLocked.name, 'TV 2');
  assert.equal(kitchenLocked.kioskLocked, true);
  const both = (await (await f.admin.get('/api/frame/devices')).json()) as {
    screens: { name: string; startOnPhotos: boolean; kioskLocked: boolean }[];
  };
  assert.deepEqual(both.screens.map((row) => row.name), ['Living room', 'TV 2']);
  assert.deepEqual(both.screens.map((row) => row.startOnPhotos), [true, false], 'only the chosen screen starts in photos');
  assert.ok(both.screens.every((row) => row.kioskLocked), 'every listed screen is a kiosk screen');

  // The TV's own album now plays on that screen.
  const show = (await (await tv.client.get('/api/frame/slideshow?key=tv-hall')).json()) as {
    album: { id: string } | null;
    photos: unknown[];
  };
  assert.equal(show.album?.id, album.id);
  assert.equal(show.photos.length, 1);
});

test('a manager deletes one TV screen, signs that TV out and keeps its photos and other screens', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());

  const albumResponse = await f.admin.post('/api/frame/albums', { name: 'Grandkids' });
  const album = (await albumResponse.json()) as { id: string };
  assert.equal((await f.admin.upload(`/api/frame/albums/${album.id}/photos`, jpeg)).status, 201);

  const profiles = (await (await f.admin.get('/api/profiles')).json()) as {
    profiles: { id: string; role: string }[];
  };
  const adminProfile = profiles.profiles.find((row) => row.role === 'admin');
  assert.ok(adminProfile);
  const tv = await login(f.server, adminProfile.id, '1234', 'tv', { 'x-fcc-tv-key': 'tv-hall' });
  const hello = await tv.client.get('/api/frame/device?key=tv-hall&screen=1');
  assert.equal(hello.status, 200);
  assert.equal(((await hello.json()) as { name: string }).name, 'TV 1');
  const tablet = await tabletSession(f);
  const kitchen = await tablet.put(
    '/api/frame/device',
    { key: 'tv-kitchen', kioskLocked: true },
    { 'x-fcc-screen-key': 'tv-kitchen' },
  );
  assert.equal(kitchen.status, 200);
  assert.equal(((await kitchen.json()) as { name: string }).name, 'TV 2');

  const devices = (await (await f.admin.get('/api/devices')).json()) as {
    devices: { device: string; deviceKey: string | null }[];
  };
  const tvSession = devices.devices.find((row) => row.device === 'tv');
  assert.ok(tvSession, 'the paired TV session is listed');
  assert.equal(tvSession.deviceKey, 'tv-hall', 'the TV session tells a phone which screen to delete');
  assert.ok(devices.devices.some((row) => row.device === 'web' && row.deviceKey === null), 'browser sessions have no TV screen key');

  // A child cannot delete a screen, and a locked TV cannot delete itself.
  const child = await f.admin.json<{ profile: { id: string } }>(
    await f.admin.post('/api/profiles', { displayName: 'Kid', role: 'child', pin: '2468' }),
  );
  const kid = await login(f.server, child.profile.id, '2468');
  assert.equal((await kid.client.del('/api/frame/devices/tv-hall')).status, 403);
  assert.equal((await tv.client.del('/api/frame/devices/tv-hall')).status, 403);

  const removed = await f.admin.del('/api/frame/devices/tv-hall');
  assert.equal(removed.status, 200, await removed.clone().text());
  assert.deepEqual(await removed.json(), { ok: true });
  assert.equal((await tv.client.get('/api/dashboard')).status, 401, 'the deleted TV session ends immediately');

  const remaining = (await (await f.admin.get('/api/frame/devices')).json()) as {
    screens: { key: string; name: string }[];
  };
  assert.deepEqual(remaining.screens.map((row) => [row.key, row.name]), [['tv-kitchen', 'TV 2']]);
  const devicesAfter = (await (await f.admin.get('/api/devices')).json()) as {
    devices: { device: string; deviceKey: string | null }[];
  };
  assert.ok(!devicesAfter.devices.some((row) => row.device === 'tv'), 'the deleted TV is gone from signed-in screens');
  const albumAfter = (await (await f.admin.get(`/api/frame/albums/${album.id}`)).json()) as {
    album: { photoCount: number };
  };
  assert.equal(albumAfter.album.photoCount, 1, 'deleting a TV keeps its photos');
  assert.equal((await f.admin.del('/api/frame/devices/tv-hall')).status, 404, 'deleting the same TV again is not found');

  const bedroomTablet = await tabletSession(f, 'BedroomTablet/1.0', '192.168.1.51');
  const next = await bedroomTablet.put(
    '/api/frame/device',
    { key: 'tv-bedroom', kioskLocked: true },
    { 'x-fcc-screen-key': 'tv-bedroom' },
  );
  assert.equal(next.status, 200);
  assert.equal(((await next.json()) as { name: string }).name, 'TV 3', 'a new TV does not get a duplicate default name');
});

test('deleting a TV screen ends unbound legacy TV sessions and a new TV binds to its screen', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());
  const profiles = (await (await f.admin.get('/api/profiles')).json()) as {
    profiles: { id: string; role: string }[];
  };
  const adminProfile = profiles.profiles.find((row) => row.role === 'admin');
  assert.ok(adminProfile);

  // An older session starts with no screen key. Its first frame request binds it.
  const bound = await login(f.server, adminProfile.id, '1234', 'tv');
  assert.equal((await bound.client.get('/api/frame/device?key=tv-bound&screen=1')).status, 200);
  // A second older session never asks for its screen, so it stays unbound.
  const legacy = await login(f.server, adminProfile.id, '1234', 'tv');
  assert.equal((await f.admin.put('/api/frame/device', { key: 'tv-legacy', name: 'Old TV' })).status, 200);

  const devices = (await (await f.admin.get('/api/devices')).json()) as {
    devices: { device: string; deviceKey: string | null }[];
  };
  const tvRows = devices.devices.filter((row) => row.device === 'tv');
  assert.equal(tvRows.length, 2);
  assert.ok(tvRows.some((row) => row.deviceKey === 'tv-bound'), 'the first frame request binds the old session');
  assert.ok(tvRows.some((row) => row.deviceKey === null), 'a session that never opened a screen is unbound');

  const removed = await f.admin.del('/api/frame/devices/tv-legacy');
  assert.equal(removed.status, 200, await removed.clone().text());
  assert.equal((await legacy.client.get('/api/dashboard')).status, 401, 'unbound legacy sessions end with the screen');
  assert.equal((await legacy.client.get('/api/frame/device?key=tv-legacy&screen=1')).status, 401, 'the old TV cannot create the deleted screen again');
  assert.equal((await bound.client.get('/api/dashboard')).status, 200, 'another bound TV stays signed in');
  const screens = (await (await f.admin.get('/api/frame/devices')).json()) as { screens: { key: string }[] };
  assert.deepEqual(screens.screens.map((row) => row.key), ['tv-bound']);
});

test('a child can sign out their own TV session but cannot delete the shared TV screen', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());
  const child = await f.admin.json<{ profile: { id: string } }>(
    await f.admin.post('/api/profiles', { displayName: 'Kid', role: 'child', pin: '2468' }),
  );
  const kid = await login(f.server, child.profile.id, '2468');
  const kidTv = await login(f.server, child.profile.id, '2468', 'tv', { 'x-fcc-tv-key': 'kid-tv' });
  assert.equal((await kidTv.client.get('/api/frame/device?key=kid-tv&screen=1')).status, 200);

  const listed = (await (await kid.client.get('/api/devices')).json()) as {
    devices: { id: string; device: string; deviceKey: string | null }[];
  };
  const tvSession = listed.devices.find((row) => row.device === 'tv');
  assert.ok(tvSession);
  assert.equal(tvSession.deviceKey, 'kid-tv');
  assert.equal((await kid.client.del('/api/frame/devices/kid-tv')).status, 403, 'a child cannot delete the shared screen');
  assert.equal((await kid.client.del(`/api/devices/${tvSession.id}`)).status, 200, 'a child can sign out their own TV');
  assert.equal((await kidTv.client.get('/api/dashboard')).status, 401);
  const screens = (await (await f.admin.get('/api/frame/devices')).json()) as { screens: { key: string }[] };
  assert.deepEqual(screens.screens.map((row) => row.key), ['kid-tv'], 'the manager still sees and controls the TV screen');
});

test('a parent makes the first album on a locked TV, and only the first', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());

  const profiles = (await (await f.admin.get('/api/profiles')).json()) as {
    profiles: { id: string; role: string }[];
  };
  const adminProfile = profiles.profiles.find((row) => row.role === 'admin');
  assert.ok(adminProfile);
  const tv = await login(f.server, adminProfile.id, '1234', 'tv');
  assert.equal(((await (await tv.client.get('/api/bootstrap')).json()) as { readOnly: boolean }).readOnly, true);

  // With no album yet, the locked TV may make the first one.
  const created = await tv.client.post('/api/frame/albums', { name: 'Grandkids' });
  assert.equal(created.status, 201, await created.clone().text());
  const album = (await created.json()) as { id: string; name: string };

  const listed = (await (await tv.client.get('/api/frame/albums')).json()) as { albums: { id: string }[] };
  assert.deepEqual(listed.albums.map((row) => row.id), [album.id]);

  // A second album still needs a phone.
  const second = await tv.client.post('/api/frame/albums', { name: 'Christmas' });
  assert.equal(second.status, 403, 'only the first album is allowed on a locked TV');
  assert.equal(((await second.json()) as { error: string }).error, 'tv_read_only');

  // The TV keeps the new album and a phone sees it by name.
  const pointed = await tv.client.put('/api/frame/device', { key: 'tv-hall', albumId: album.id });
  assert.equal(pointed.status, 200, await pointed.clone().text());
  const screens = (await (await f.admin.get('/api/frame/devices')).json()) as {
    screens: { albumName: string | null }[];
  };
  assert.equal(screens.screens[0]?.albumName, 'Grandkids');
});

test('an upload invite adds to one album, waits for approval and reads nothing', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());

  const albums = [];
  for (const name of ['Grandkids', 'Christmas']) {
    const response = await f.admin.post('/api/frame/albums', { name });
    const row = (await response.json()) as { id: string };
    albums.push(row);
  }
  const [grandkids, christmas] = albums as [{ id: string }, { id: string }];
  await f.admin.patch(`/api/frame/albums/${grandkids.id}`, { approvalRequired: true });

  const inviteResponse = await f.admin.post(`/api/frame/albums/${grandkids.id}/invites`, { label: 'Aunt Jo' });
  assert.equal(inviteResponse.status, 201, await inviteResponse.clone().text());
  const invite = (await inviteResponse.json()) as { id: string; token: string; label: string };
  assert.match(invite.token, /^[A-Za-z0-9_-]{43}$/);

  const view = await guest(f.server, `/api/frame/invite/${invite.token}`);
  assert.equal(view.statusCode, 200, view.body);
  const guestView = view.json() as Record<string, unknown>;
  assert.equal(guestView.albumName, 'Grandkids');
  assert.equal(guestView.requireApproval, true);
  assert.equal(guestView.uploads, 0);
  assert.equal(view.body.includes('photos'), false, 'the invite never answers with a photo list');
  assert.equal(view.body.includes(f.household.body.bootstrap.household.id), false, 'no household id leaks');

  // The same token cannot read the household.
  for (const url of ['/api/frame/albums', '/api/frame/invites', `/api/frame/albums/${grandkids.id}`, '/api/frame/slideshow?key=x']) {
    const denied = await guest(f.server, url);
    assert.equal(denied.statusCode, 403, `${url} stays closed to a guest`);
  }

  const upload = await guestUpload(f.server, invite.token, jpeg);
  assert.equal(upload.statusCode, 201, upload.body);
  assert.equal((upload.json() as { status: string }).status, 'pending');

  const albumView = (await (await f.admin.get(`/api/frame/albums/${grandkids.id}`)).json()) as {
    album: { photoCount: number; pendingCount: number };
    photos: { id: string; status: string }[];
  };
  assert.equal(albumView.album.photoCount, 1);
  assert.equal(albumView.album.pendingCount, 1);
  assert.equal(albumView.photos[0]?.status, 'pending');
  const otherAlbum = (await (await f.admin.get(`/api/frame/albums/${christmas.id}`)).json()) as { album: { photoCount: number } };
  assert.equal(otherAlbum.album.photoCount, 0, 'the invite never reaches the other album');

  // Waiting photos are invisible to the TV until the household approves them.
  const beforeApproval = (await (await f.admin.get(`/api/frame/slideshow?album=${grandkids.id}`)).json()) as {
    photos: unknown[];
  };
  assert.equal(beforeApproval.photos.length, 0);
  const approved = await f.admin.post(`/api/frame/photos/${albumView.photos[0]!.id}/approve`);
  assert.equal(approved.status, 200, await approved.clone().text());
  const afterApproval = (await (await f.admin.get(`/api/frame/slideshow?album=${grandkids.id}`)).json()) as {
    photos: { guestName: string | null }[];
  };
  assert.equal(afterApproval.photos.length, 1);
  assert.equal(afterApproval.photos[0]?.guestName, 'Aunt Jo', 'the TV can say who sent it');

  // A revoked link cannot even ask what the album is.
  const revoke = await f.admin.del(`/api/frame/invites/${invite.id}`);
  assert.equal(revoke.status, 200, await revoke.clone().text());
  const endedView = await guest(f.server, `/api/frame/invite/${invite.token}`);
  assert.equal(endedView.statusCode, 404);
  const endedUpload = await guestUpload(f.server, invite.token, jpeg);
  assert.equal(endedUpload.statusCode, 404, 'a revoked link cannot upload');
  const afterRevoke = (await (await f.admin.get(`/api/frame/albums/${grandkids.id}`)).json()) as {
    album: { photoCount: number };
  };
  assert.equal(afterRevoke.album.photoCount, 1, 'a refused upload adds nothing');

  // A missing token is the same answer.
  assert.equal((await guest(f.server, `/api/frame/invite/${'x'.repeat(43)}`)).statusCode, 404);
});

test('guest photo uploads are limited in the database only after the token is valid', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());
  const album = (await (await f.admin.post('/api/frame/albums', { name: 'Guests' })).json()) as { id: string };
  const invite = (await (await f.admin.post(`/api/frame/albums/${album.id}/invites`, { label: 'Guest' })).json()) as { token: string };

  // Invalid, changing tokens are just 404 and never add limiter entries.
  for (let index = 0; index < 70; index += 1) {
    const token = 'x'.repeat(40) + String(index).padStart(3, '0');
    const response = await guestUpload(f.server, token, jpeg);
    assert.equal(response.statusCode, 404, `invalid token ${index + 1} is not rate limited`);
  }
  assert.equal((await guestUpload(f.server, invite.token, jpeg)).statusCode, 201,
    'a real link still works after invalid probes');

  // The valid link gets 60 attempts per hour, counted in the database.
  for (let index = 0; index < 59; index += 1) {
    const response = await guestUpload(f.server, invite.token, Buffer.from('not-a-photo'));
    assert.equal(response.statusCode, 400, `valid link attempt ${index + 2} is checked`);
  }
  const limited = await guestUpload(f.server, invite.token, jpeg);
  assert.equal(limited.statusCode, 429, 'the sixty-first upload from the link waits');
});

test('only Kiosk Studio screens count as TVs, and a tablet can be locked and unlocked', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());
  const created = await f.admin.post('/api/frame/albums', { name: 'Grandkids' });
  const album = (await created.json()) as { id: string };

  // A tablet or browser reading or previewing Kiosk Studio is not a TV.
  const preview = await f.admin.get('/api/frame/device?key=tablet-kitchen&screen=1');
  assert.equal(preview.status, 200);
  assert.deepEqual(
    ((await (await f.admin.get('/api/frame/devices')).json()) as { screens: unknown[] }).screens,
    [],
    'a web screen=1 does not join the TV list',
  );
  const devices = (await (await f.admin.get('/api/devices')).json()) as {
    devices: { device: string; deviceKey: string | null }[];
  };
  assert.ok(devices.devices.every((row) => row.deviceKey === null), 'browser sessions are not TV sessions');

  // Saving tablet album preferences still does not create a TV.
  assert.equal((await f.admin.put('/api/frame/device', { key: 'tablet-kitchen', albumId: album.id })).status, 200);
  assert.deepEqual(
    ((await (await f.admin.get('/api/frame/devices')).json()) as { screens: unknown[] }).screens,
    [],
    'a tablet with only album preferences stays off the TV list',
  );

  // Locking this tablet into Kiosk Studio creates one TV screen, and bootstrap
  // tells the tablet that it is locked.
  const tablet = await tabletSession(f, 'KitchenTablet/1.0');
  const locked = await tablet.put(
    '/api/frame/device',
    { key: 'tablet-kitchen', kioskLocked: true },
    { 'x-fcc-screen-key': 'tablet-kitchen' },
  );
  assert.equal(locked.status, 200, await locked.clone().text());
  const lockedBody = (await locked.json()) as { name: string; kioskLocked: boolean };
  assert.equal(lockedBody.kioskLocked, true);
  assert.equal(lockedBody.name, 'TV 1');
  const lockedBootstrap = (await (await tablet.get('/api/bootstrap', { 'x-fcc-screen-key': 'tablet-kitchen' })).json()) as {
    kioskLocked: boolean;
  };
  assert.equal(lockedBootstrap.kioskLocked, true);
  const otherBootstrap = (await (await f.admin.get('/api/bootstrap')).json()) as { kioskLocked: boolean };
  assert.equal(otherBootstrap.kioskLocked, false, 'the manager phone is not locked');
  const listed = (await (await f.admin.get('/api/frame/devices')).json()) as {
    screens: { key: string; name: string; kioskLocked: boolean }[];
  };
  assert.deepEqual(listed.screens.map((row) => [row.key, row.name, row.kioskLocked]), [['tablet-kitchen', 'TV 1', true]]);

  // A locked kiosk reading with screen=1 touches the same row, not a new TV.
  assert.equal((await f.admin.get('/api/frame/device?key=tablet-kitchen&screen=1')).status, 200);
  assert.equal(
    ((await (await f.admin.get('/api/frame/devices')).json()) as { screens: unknown[] }).screens.length,
    1,
  );

  // A television session that opens Kiosk Studio counts as a TV too, and it
  // cannot unlock itself or turn its own kiosk setting off.
  const profiles = (await (await f.admin.get('/api/profiles')).json()) as {
    profiles: { id: string; role: string }[];
  };
  const adminProfile = profiles.profiles.find((row) => row.role === 'admin');
  assert.ok(adminProfile);
  const tv = await login(f.server, adminProfile.id, '1234', 'tv', { 'x-fcc-tv-key': 'tv-hall' });
  const hello = await tv.client.get('/api/frame/device?key=tv-hall&screen=1&name=Hallway%20TV');
  assert.equal(hello.status, 200, await hello.clone().text());
  const withTv = (await (await f.admin.get('/api/frame/devices')).json()) as {
    screens: { key: string; kioskLocked: boolean }[];
  };
  assert.deepEqual(withTv.screens.map((row) => row.key).sort(), ['tablet-kitchen', 'tv-hall']);
  assert.equal((await tv.client.put('/api/frame/device', { key: 'tv-hall', kioskLocked: false })).status, 403);
  assert.equal(
    ((await (await f.admin.get('/api/frame/devices')).json()) as { screens: { key: string }[] }).screens.some(
      (row) => row.key === 'tv-hall',
    ),
    true,
    'the TV stays a kiosk screen',
  );

  // Unlocking the tablet hides it from the TV list and bootstrap reports it.
  const unlocked = await f.admin.put('/api/frame/device', { key: 'tablet-kitchen', kioskLocked: false });
  assert.equal(unlocked.status, 200, await unlocked.clone().text());
  assert.equal(((await unlocked.json()) as { kioskLocked: boolean }).kioskLocked, false);
  const unlockedBootstrap = (await (await tablet.get('/api/bootstrap', { 'x-fcc-screen-key': 'tablet-kitchen' })).json()) as {
    kioskLocked: boolean;
  };
  assert.equal(unlockedBootstrap.kioskLocked, false);
  const remaining = (await (await f.admin.get('/api/frame/devices')).json()) as { screens: { key: string }[] };
  assert.deepEqual(remaining.screens.map((row) => row.key), ['tv-hall'], 'only the TV remains listed');
});

test('a TV profile session cannot read Family Frame management data or invite tokens', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());
  const album = (await (await f.admin.post('/api/frame/albums', { name: 'Private album' })).json()) as { id: string };
  assert.equal((await f.admin.upload(`/api/frame/albums/${album.id}/photos`, jpeg)).status, 201);
  const invite = await f.admin.post(`/api/frame/albums/${album.id}/invites`, { label: 'Relative' });
  assert.equal(invite.status, 201);
  const inviteBody = (await invite.json()) as { token: string };
  const profiles = (await (await f.admin.get('/api/profiles')).json()) as {
    profiles: { id: string; role: string }[];
  };
  const adminProfile = profiles.profiles.find((row) => row.role === 'admin');
  assert.ok(adminProfile);
  const tv = await login(f.server, adminProfile.id, '1234', 'tv');
  const chosen = await tv.client.post(
    '/api/tv/profile',
    { profileId: adminProfile.id, secret: '1234' },
    { origin: f.server.base },
  );
  assert.equal(chosen.status, 200, await chosen.clone().text());
  assert.equal((await (await tv.client.get('/api/bootstrap')).json() as { tvViewerMode: boolean }).tvViewerMode, true);

  for (const url of [
    '/api/frame/invites',
    '/api/frame/albums',
    `/api/frame/albums/${album.id}`,
    '/api/frame/devices',
    '/api/frame/storage',
  ]) {
    assert.equal((await tv.client.get(url)).status, 403, `${url} stays closed to a TV profile`);
  }
  assert.equal((await tv.client.get('/api/frame/slideshow')).status, 200);
  const deniedInvites = await tv.client.get('/api/frame/invites');
  assert.equal((await deniedInvites.text()).includes(inviteBody.token), false);
});

test('the server holds a tablet kiosk lock after cleared browser data and a changed address', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());
  const profiles = (await (await f.admin.get('/api/profiles')).json()) as {
    profiles: { id: string; role: string }[];
  };
  const adminProfile = profiles.profiles.find((row) => row.role === 'admin');
  assert.ok(adminProfile);

  // The tablet signs in from its own network address. Its browser name is not
  // trusted to keep the lock, so the test changes the browser name too.
  const signInAtTablet = async (userAgent: string, device = 'web') => {
    const anon = injectClient(f.server, { ...TABLET_ADDRESS, userAgent });
    const res = await anon.post('/api/auth/login', {
      profileId: adminProfile.id, secret: '1234', device,
    });
    assert.equal(res.status, 200, await res.clone().text());
    const cookie = cookieFrom(res);
    return { client: injectClient(f.server, { ...TABLET_ADDRESS, userAgent, cookie }), cookie };
  };
  const tablet = await signInAtTablet('KitchenTablet/1.0');
  const lock = await tablet.client.put(
    '/api/frame/device',
    { key: 'tablet-a', name: 'Kitchen Tablet', kioskLocked: true },
    { 'x-fcc-screen-key': 'tablet-a' },
  );
  assert.equal(lock.status, 200, await lock.clone().text());

  // A different address parameter or a new screen key is not an unlock.
  const changedKeyBootstrap = await tablet.client.get('/api/bootstrap', {
    'x-fcc-screen-key': 'some-other-address',
  });
  assert.equal(changedKeyBootstrap.status, 200);
  assert.equal(
    ((await changedKeyBootstrap.json()) as { kioskLocked: boolean }).kioskLocked,
    true,
    'changing the address does not unlock the tablet',
  );
  const noKeyBootstrap = (await (await tablet.client.get('/api/bootstrap')).json()) as { kioskLocked: boolean };
  assert.equal(noKeyBootstrap.kioskLocked, true, 'losing the screen key does not unlock the tablet');

  // The server closes dashboard and Settings APIs, but keeps Kiosk Studio open.
  const settings = await tablet.client.get('/api/settings', { 'x-fcc-screen-key': 'some-other-address' });
  assert.equal(settings.status, 403);
  assert.equal(((await settings.json()) as { error: string }).error, 'kiosk_locked');
  const dashboard = await tablet.client.get('/api/dashboard');
  assert.equal(dashboard.status, 403);
  assert.equal(((await dashboard.json()) as { error: string }).error, 'kiosk_locked');
  assert.equal((await tablet.client.get('/api/kiosk/studio')).status, 200, 'Kiosk Studio still loads');
  assert.equal((await tablet.client.get('/api/frame/devices')).status, 403, 'a locked tablet cannot manage screens');
  assert.equal(
    (await tablet.client.put('/api/frame/device', { key: 'tablet-a', kioskLocked: false })).status,
    403,
    'a locked tablet cannot unlock itself',
  );

  // Clearing browser data removes cookies and local storage. A new session
  // from the same address stays locked, even with another browser name and no
  // screen key.
  const fresh = await signInAtTablet('OtherBrowser/9.0');
  const freshBootstrap = await fresh.client.get('/api/bootstrap', { 'x-fcc-screen-key': 'new-browser-key' });
  assert.equal(
    ((await freshBootstrap.json()) as { kioskLocked: boolean }).kioskLocked,
    true,
    'a fresh sign-in after clearing browser data stays locked',
  );
  assert.equal((await fresh.client.get('/api/settings')).status, 403);
  const signedOut = await injectClient(f.server, { ...TABLET_ADDRESS, userAgent: 'YetAnother/2.0' }).get('/api/bootstrap');
  assert.equal(
    ((await signedOut.json()) as { kioskLocked: boolean }).kioskLocked,
    true,
    'the locked tablet is recognised before sign-in too',
  );

  // Asking for TV mode in the address is also still the same locked tablet.
  const tvSpoof = await signInAtTablet('ThirdBrowser/3.0', 'tv');
  const tvSpoofBootstrap = (await (await tvSpoof.client.get('/api/bootstrap')).json()) as {
    kioskLocked: boolean;
    device: string;
  };
  assert.equal(tvSpoofBootstrap.kioskLocked, true);
  assert.equal(tvSpoofBootstrap.device, 'web', 'a locked tablet does not become a TV session');
  assert.equal((await tvSpoof.client.get('/api/settings')).status, 403);

  // Another device (the manager phone) stays unlocked and can unlock the tablet.
  const phoneBootstrap = (await (await f.admin.get('/api/bootstrap')).json()) as { kioskLocked: boolean };
  assert.equal(phoneBootstrap.kioskLocked, false);
  const listed = (await (await f.admin.get('/api/frame/devices')).json()) as {
    screens: { key: string; name: string; kioskLocked: boolean }[];
  };
  assert.deepEqual(listed.screens.map((row) => [row.key, row.name, row.kioskLocked]), [
    ['tablet-a', 'Kitchen Tablet', true],
  ]);
  const unlock = await f.admin.put('/api/frame/device', { key: 'tablet-a', kioskLocked: false });
  assert.equal(unlock.status, 200, await unlock.clone().text());
  assert.equal((await fresh.client.get('/api/bootstrap')).status, 200);
  const afterUnlock = (await (await fresh.client.get('/api/bootstrap')).json()) as { kioskLocked: boolean };
  assert.equal(afterUnlock.kioskLocked, false, 'unlocking from another device releases the tablet');
  assert.equal((await fresh.client.get('/api/settings')).status, 200);
  const signedOutAfter = await injectClient(f.server, { ...TABLET_ADDRESS, userAgent: 'KitchenTablet/1.0' }).get('/api/bootstrap');
  assert.equal(((await signedOutAfter.json()) as { kioskLocked: boolean }).kioskLocked, false);
});

test('a locked tablet session keeps the lock when its public address changes', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());
  assert.equal((await f.admin.patch('/api/household-access', { transition: true })).status, 200);
  const profiles = (await (await f.admin.get('/api/profiles')).json()) as {
    profiles: { id: string; role: string }[];
  };
  const adminProfile = profiles.profiles.find((row) => row.role === 'admin');
  assert.ok(adminProfile);

  const call = (
    ip: string,
    method: 'GET' | 'POST' | 'PUT',
    url: string,
    cookie: string,
    payload?: Record<string, unknown>,
  ) => f.server.app.inject({
    method,
    url,
    remoteAddress: '127.0.0.1',
    headers: {
      host: 'fcc.example.test',
      'x-forwarded-host': 'fcc.example.test',
      'x-forwarded-proto': 'https',
      'x-forwarded-for': ip,
      'user-agent': 'KitchenTablet/1.0',
      ...(cookie ? { cookie } : {}),
      ...(payload ? { 'content-type': 'application/json' } : {}),
    },
    ...(payload ? { payload } : {}),
  });
  const signIn = async (ip: string) => {
    const response = await call(ip, 'POST', '/api/auth/login', '', {
      profileId: adminProfile.id,
      secret: 'correct-horse-battery',
      device: 'web',
    });
    assert.equal(response.statusCode, 200, response.body);
    const raw = response.headers['set-cookie'];
    const first = Array.isArray(raw) ? raw[0] : raw;
    assert.ok(first, 'sign-in sets a session cookie');
    return String(first).split(';')[0]!;
  };

  const lockingCookie = await signIn('198.51.100.50');
  const lock = await call('198.51.100.50', 'PUT', '/api/frame/device', lockingCookie, {
    key: 'tablet-public',
    name: 'Living Room Tablet',
    kioskLocked: true,
  });
  assert.equal(lock.statusCode, 200, lock.body);

  // Clearing browser data drops the cookie. Signing in again at the same
  // address starts a fresh locked session with the fingerprint saved.
  const freshCookie = await signIn('198.51.100.50');
  const atHome = await call('198.51.100.50', 'GET', '/api/bootstrap', freshCookie);
  assert.equal(JSON.parse(atHome.body).kioskLocked, true);

  // The same session stays locked when its public address changes.
  const moved = await call('198.51.100.51', 'GET', '/api/bootstrap', freshCookie);
  assert.equal(
    JSON.parse(moved.body).kioskLocked,
    true,
    'a changed public address does not unlock a signed-in tablet',
  );
  const movedSettings = await call('198.51.100.51', 'GET', '/api/settings', freshCookie);
  assert.equal(movedSettings.statusCode, 403);
  assert.equal(JSON.parse(movedSettings.body).error, 'kiosk_locked');
  assert.equal((await call('198.51.100.51', 'GET', '/api/kiosk/studio', freshCookie)).statusCode, 200);

  // The session that turned the lock on keeps it after the address changes too.
  const movedLock = await call('198.51.100.51', 'GET', '/api/bootstrap', lockingCookie);
  assert.equal(JSON.parse(movedLock.body).kioskLocked, true);

  // The manager phone uses another browser and address, stays unlocked, and can
  // release the tablet. Unlocking clears the saved session fingerprint.
  const manager = await call('198.51.100.60', 'GET', '/api/bootstrap', f.admin.cookie);
  assert.equal(JSON.parse(manager.body).kioskLocked, false);
  const unlock = await call('198.51.100.60', 'PUT', '/api/frame/device', f.admin.cookie, {
    key: 'tablet-public',
    kioskLocked: false,
  });
  assert.equal(unlock.statusCode, 200, unlock.body);
  assert.equal((await call('198.51.100.51', 'GET', '/api/settings', freshCookie)).statusCode, 200);
});

test('a second household cannot reach another album, photo or invite', async (t) => {
  // Only one household server runs at a time in this process, so the test takes
  // turns: build the first household, close it, bring up a second one, then
  // reopen the first to prove its invite still works.
  const first = await fixture();
  const created = await first.admin.post('/api/frame/albums', { name: 'Private photos' });
  const album = (await created.json()) as { id: string };
  const upload = await first.admin.upload(`/api/frame/albums/${album.id}/photos`, jpeg);
  const photo = (await upload.json()) as { id: string; fileUrl: string };
  const inviteResponse = await first.admin.post(`/api/frame/albums/${album.id}/invites`, {});
  const invite = (await inviteResponse.json()) as { id: string; token: string };
  const firstTablet = await tabletSession(first);
  assert.equal(
    (await firstTablet.put(
      '/api/frame/device',
      { key: 'tv-first', kioskLocked: true },
      { 'x-fcc-screen-key': 'tv-first' },
    )).status,
    200,
  );
  const firstDir = first.dir;
  const firstCookie = first.household.cookie;
  await first.server.close();

  const second = await fixture();
  t.after(async () => {
    await second.server.close();
  });

  // The other household sees only its own (empty) list, and no album of the first.
  const listed = (await (await second.admin.get('/api/frame/albums')).json()) as { albums: { id: string }[] };
  assert.deepEqual(listed.albums, []);
  for (const url of [
    `/api/frame/albums/${album.id}`,
    `/api/frame/photos/${photo.id}/file`,
    `/api/frame/slideshow?album=${album.id}`,
  ]) {
    const response = await second.admin.get(url);
    assert.equal(response.status, 404, `${url} belongs to the first household`);
  }
  const crossUpload = await second.admin.upload(`/api/frame/albums/${album.id}/photos`, jpeg);
  assert.equal(crossUpload.status, 404, 'a second household cannot add to the album');
  const crossDevice = await second.admin.put('/api/frame/device', { key: 'tv', albumId: album.id });
  assert.equal(crossDevice.status, 404, 'a TV cannot be pointed at another household album');
  const crossRevoke = await second.admin.del(`/api/frame/invites/${invite.id}`);
  assert.equal(crossRevoke.status, 404, 'another household cannot revoke the link');
  const crossDelete = await second.admin.del('/api/frame/devices/tv-first');
  assert.equal(crossDelete.status, 404, 'another household cannot delete the TV screen');
  const secondFile = await second.admin.get(photo.fileUrl);
  assert.equal(secondFile.status, 404, 'photo bytes stay inside the first household');
  assert.deepEqual(((await (await second.admin.get('/api/frame/invites')).json()) as { invites: unknown[] }).invites, []);
  await second.server.close();

  // The first household is untouched, and its invite still works.
  const again = await startServer({
    dir: firstDir,
    config: { publicUrl: PUBLIC_ORIGIN, trustProxy: true, httpsDomain: 'fcc.example.test' },
  });
  t.after(() => again.close());
  const reopened = houseClient(again, firstCookie);
  const albumAfter = (await (await reopened.get(`/api/frame/albums/${album.id}`)).json()) as {
    album: { photoCount: number };
  };
  assert.equal(albumAfter.album.photoCount, 1, 'the second household added nothing');
  const guestUploaded = await guestUpload(again, invite.token, png, 'image/png');
  assert.equal(guestUploaded.statusCode, 201, guestUploaded.body);
  const invites = (await (await reopened.get('/api/frame/invites')).json()) as { invites: { uploads: number }[] };
  assert.equal(invites.invites[0]?.uploads, 1, 'the invite still adds to its own album only');
  const screens = (await (await reopened.get('/api/frame/devices')).json()) as { screens: { key: string }[] };
  assert.deepEqual(screens.screens.map((row) => row.key), ['tv-first'], 'the other household did not delete the TV screen');
});

test('a photo bundle keeps clean display copies, detects duplicates and removes every copy', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());
  const album = (await (await f.admin.post('/api/frame/albums', { name: 'Picked photos' })).json()) as { id: string };
  const bundle = photoBundle(jpeg, jpeg, png);
  const uploaded = await f.admin.upload(`/api/frame/albums/${album.id}/photos`, bundle, FRAME_PHOTO_BUNDLE_TYPE);
  assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const photo = (await uploaded.json()) as {
    id: string; duplicate?: boolean; fileUrl: string; displayUrl: string; thumbnailUrl: string;
  };
  assert.equal(photo.duplicate, undefined);
  assert.match(photo.thumbnailUrl, /variant=thumbnail/);
  assert.match(photo.displayUrl, /variant=display/);

  const storedDir = path.join(f.dir, 'frame');
  const stored = readdirSync(storedDir);
  assert.equal(stored.length, 3, 'original, display copy and thumbnail are stored separately');
  const original = await f.admin.bytes(photo.fileUrl);
  const display = await f.admin.bytes(photo.displayUrl);
  const thumbnail = await f.admin.bytes(photo.thumbnailUrl);
  for (const bytes of [original, display]) {
    assert.equal(hasImageMetadata(bytes), false, 'no metadata in the original or display copy');
    assert.ok(!bytes.toString('latin1').includes('GPSLatitude'));
  }
  assert.ok(!thumbnail.toString('latin1').includes('Grandma house'), 'thumbnail text chunk is stripped too');
  assert.ok(thumbnail.length < jpeg.length, 'thumbnail serves the prepared copy');

  // A differently prepared bundle of the same photo is still one album photo.
  const duplicate = await f.admin.upload(
    `/api/frame/albums/${album.id}/photos`,
    photoBundle(jpeg, png, png),
    FRAME_PHOTO_BUNDLE_TYPE,
  );
  assert.equal(duplicate.status, 201, await duplicate.clone().text());
  const duplicateBody = (await duplicate.json()) as { id: string; duplicate: boolean };
  assert.equal(duplicateBody.duplicate, true);
  assert.equal(duplicateBody.id, photo.id);
  assert.equal(readdirSync(storedDir).length, 3, 'a duplicate writes nothing new');
  const view = (await (await f.admin.get(`/api/frame/albums/${album.id}`)).json()) as {
    album: { photoCount: number };
    photos: { id: string }[];
  };
  assert.equal(view.album.photoCount, 1);
  assert.equal(view.photos.length, 1);

  const slideshow = (await (await f.admin.get(`/api/frame/slideshow?album=${album.id}`)).json()) as {
    photos: { id: string; fileUrl: string }[];
  };
  assert.equal(slideshow.photos.length, 1);
  assert.match(slideshow.photos[0]!.fileUrl, /variant=display/);
  const tvBytes = await f.admin.bytes(slideshow.photos[0]!.fileUrl);
  assert.equal(hasImageMetadata(tvBytes), false, 'the TV receives the clean display copy');

  const malformed = await f.admin.upload(
    `/api/frame/albums/${album.id}/photos`,
    Buffer.concat([Buffer.from('FCCPHOTO1'), Buffer.alloc(8)]),
    FRAME_PHOTO_BUNDLE_TYPE,
  );
  assert.equal(malformed.status, 400);
  assert.match(((await malformed.json()) as { message: string }).message, /upload|incomplete/i);

  const removed = await f.admin.del(`/api/frame/photos/${photo.id}`);
  assert.equal(removed.status, 200);
  assert.equal(existsSync(storedDir) ? readdirSync(storedDir).length : 0, 0, 'deleting a photo deletes its copies');
});

test('photo storage limits apply to household and invited uploads and keep approval rules', async (t) => {
  const f = await fixture();
  t.after(() => f.server.close());
  const album = (await (await f.admin.post('/api/frame/albums', { name: 'Limited album' })).json()) as { id: string };

  const defaults = await f.admin.get('/api/frame/storage');
  assert.equal(defaults.status, 200);
  const initial = (await defaults.json()) as { maxPhotoBytes: number; maxTotalBytes: number; usedBytes: number };
  assert.equal(initial.maxPhotoBytes, FRAME_DEFAULT_MAX_PHOTO_BYTES);
  assert.equal(initial.maxTotalBytes, FRAME_DEFAULT_MAX_TOTAL_BYTES);
  assert.equal(initial.usedBytes, 0);

  const tinyLimit = await f.admin.put('/api/frame/storage', { maxPhotoBytes: 100 });
  assert.equal(tinyLimit.status, 200, await tinyLimit.clone().text());
  assert.equal(((await tinyLimit.json()) as { maxPhotoBytes: number }).maxPhotoBytes, 100);
  const invite = (await (await f.admin.post(`/api/frame/albums/${album.id}/invites`, {})).json()) as { token: string };
  const guestView = await guest(f.server, `/api/frame/invite/${invite.token}`, { method: 'GET' });
  assert.equal(((await guestView.json()) as { maxBytes: number }).maxBytes, 100);
  const tooLarge = await f.admin.upload(`/api/frame/albums/${album.id}/photos`, jpeg);
  assert.equal(tooLarge.status, 400);
  assert.match(((await tooLarge.json()) as { message: string }).message, /too large.*100 bytes/i);

  const badLimit = await f.admin.put('/api/frame/storage', { maxPhotoBytes: 0 });
  assert.equal(badLimit.status, 400);
  const overCap = await f.admin.put('/api/frame/storage', { maxPhotoBytes: FRAME_MAX_PHOTO_BYTES_CAP + 1 });
  assert.equal(overCap.status, 400);
  await f.admin.put('/api/frame/storage', { maxPhotoBytes: FRAME_DEFAULT_MAX_PHOTO_BYTES });

  const first = await f.admin.upload(`/api/frame/albums/${album.id}/photos`, jpeg);
  assert.equal(first.status, 201, await first.clone().text());
  const firstPhoto = (await first.json()) as { id: string; bytes: number };
  const afterOne = (await (await f.admin.get('/api/frame/storage')).json()) as { usedBytes: number };
  assert.equal(afterOne.usedBytes, firstPhoto.bytes);

  await f.admin.put('/api/frame/storage', { maxTotalBytes: afterOne.usedBytes + 1 });
  const full = await f.admin.upload(`/api/frame/albums/${album.id}/photos`, png, 'image/png');
  assert.equal(full.status, 400);
  assert.match(((await full.json()) as { message: string }).message, /storage is full/i);
  const stillDuplicate = await f.admin.upload(`/api/frame/albums/${album.id}/photos`, jpeg);
  assert.equal(stillDuplicate.status, 201, await stillDuplicate.clone().text());
  assert.equal(((await stillDuplicate.json()) as { duplicate: boolean }).duplicate, true);
  await f.admin.put('/api/frame/storage', { maxTotalBytes: FRAME_DEFAULT_MAX_TOTAL_BYTES });

  const approval = await f.admin.patch(`/api/frame/albums/${album.id}`, { approvalRequired: true });
  assert.equal(approval.status, 200, await approval.clone().text());
  const guestBundle = photoBundle(png, null, jpeg);
  const guestResult = await guestUpload(f.server, invite.token, guestBundle, FRAME_PHOTO_BUNDLE_TYPE);
  assert.equal(guestResult.statusCode, 201, guestResult.body);
  const guestBody = JSON.parse(guestResult.body) as { ok: boolean; status: string; duplicate: boolean };
  assert.equal(guestBody.ok, true);
  assert.equal(guestBody.status, 'pending');
  assert.equal(guestBody.duplicate, false);

  const guestDuplicate = await guestUpload(f.server, invite.token, guestBundle, FRAME_PHOTO_BUNDLE_TYPE);
  assert.equal(guestDuplicate.statusCode, 201, guestDuplicate.body);
  assert.equal((JSON.parse(guestDuplicate.body) as { duplicate: boolean }).duplicate, true);
  const afterGuest = (await (await guest(f.server, `/api/frame/invite/${invite.token}`, { method: 'GET' })).json()) as { uploads: number };
  assert.equal(afterGuest.uploads, 1, 'a duplicate does not count as another upload');

  const pendingView = (await (await f.admin.get(`/api/frame/albums/${album.id}`)).json()) as {
    album: { pendingCount: number };
    photos: { id: string; status: string; guestName: string | null; thumbnailUrl: string }[];
  };
  assert.equal(pendingView.album.pendingCount, 1);
  const pendingPhoto = pendingView.photos.find((photo) => photo.status === 'pending');
  assert.ok(pendingPhoto, 'the guest photo waits for approval');
  assert.equal(pendingPhoto.guestName, 'A relative');
  assert.match(pendingPhoto.thumbnailUrl, /variant=thumbnail/);
  const guestThumb = await f.admin.bytes(pendingPhoto.thumbnailUrl);
  assert.equal(hasImageMetadata(guestThumb), false, 'the guest thumbnail is sanitised');
  const beforeApproval = (await (await f.admin.get(`/api/frame/slideshow?album=${album.id}`)).json()) as {
    photos: { id: string }[];
  };
  assert.deepEqual(beforeApproval.photos.map((photo) => photo.id), [firstPhoto.id]);

  const approved = await f.admin.post(`/api/frame/photos/${pendingPhoto.id}/approve`, {});
  assert.equal(approved.status, 200, await approved.clone().text());
  const afterApproval = (await (await f.admin.get(`/api/frame/slideshow?album=${album.id}`)).json()) as {
    photos: { id: string; fileUrl: string }[];
  };
  const shown = afterApproval.photos.find((photo) => photo.id === pendingPhoto.id);
  assert.ok(shown, 'approved guest photo reaches the TV slideshow');
  assert.match(shown.fileUrl, /variant=display/);
  const shownBytes = await f.admin.bytes(shown.fileUrl);
  assert.ok(!shownBytes.toString('latin1').includes('Grandma house'), 'raw guest uploads fall back to the clean original');
});

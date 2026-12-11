import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { InjectOptions } from 'fastify';
import { client, login, setupHousehold, startServer, type TestServer } from './helpers.js';
import { hasImageMetadata } from '../server/lib/image-metadata.js';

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
      publicUrl: PUBLIC_ORIGIN,
      trustProxy: true,
      httpsDomain: 'fcc.example.test',
    },
  });
  const household = await setupHousehold(server);
  const admin = houseClient(server, household.cookie);
  return { server, dir, web, household, admin };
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

  // A screen saved from a phone before it ever opened FCC still gets a name.
  const kitchen = await f.admin.put('/api/frame/device', { key: 'tv-kitchen', albumId: album.id });
  assert.equal(kitchen.status, 200, await kitchen.clone().text());
  assert.equal(((await kitchen.json()) as { name: string }).name, 'TV 2');
  const both = (await (await f.admin.get('/api/frame/devices')).json()) as {
    screens: { name: string; startOnPhotos: boolean }[];
  };
  assert.deepEqual(both.screens.map((row) => row.name), ['Living room', 'TV 2']);
  assert.deepEqual(both.screens.map((row) => row.startOnPhotos), [true, false], 'only the chosen screen starts in photos');

  // The TV's own album now plays on that screen.
  const show = (await (await tv.client.get('/api/frame/slideshow?key=tv-hall')).json()) as {
    album: { id: string } | null;
    photos: unknown[];
  };
  assert.equal(show.album?.id, album.id);
  assert.equal(show.photos.length, 1);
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
});

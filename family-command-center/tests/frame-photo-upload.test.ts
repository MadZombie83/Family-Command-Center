import assert from 'node:assert/strict';
import test from 'node:test';
import { FRAME_PHOTO_BUNDLE_MAGIC, FRAME_PHOTO_BUNDLE_TYPE, parseFramePhotoBundle } from '../shared/frame.js';
import {
  FrameUploadError,
  createFramePhotoBundle,
  formatFrameBytes,
  uploadFramePhoto,
  validatePhotoFile,
} from '../web/src/lib/frame-upload.js';

function fileLike(name: string, size: number, type: string) {
  return { name, size, type } as File;
}

test('photo picker validation checks type and size before upload', () => {
  assert.equal(validatePhotoFile(fileLike('phone.jpg', 1200, 'image/jpeg'), 12_000), null);
  assert.equal(validatePhotoFile(fileLike('scan.PNG', 1200, 'image/png'), 12_000), null);
  assert.equal(validatePhotoFile(fileLike('notes.txt', 12, 'text/plain'), 12_000), 'Use a JPEG or PNG photo.');
  assert.equal(validatePhotoFile(fileLike('photo.heic', 1200, 'image/heic'), 12_000), 'Use a JPEG or PNG photo.');
  assert.equal(validatePhotoFile(fileLike('empty.jpg', 0, 'image/jpeg'), 12_000), 'That photo file is empty. Choose another photo.');
  assert.match(
    validatePhotoFile(fileLike('huge.jpg', 20 * 1024 * 1024, 'image/jpeg'), 12 * 1024 * 1024) ?? '',
    /limit is 12 MB/i,
  );
  assert.equal(formatFrameBytes(12 * 1024 * 1024), '12 MB');
  assert.equal(formatFrameBytes(1536), '2 KB');
  assert.equal(formatFrameBytes(0), '0 MB');
});

test('the upload envelope carries original, display and thumbnail copies to the shared parser', async () => {
  const original = new Blob([new Uint8Array([0xff, 0xd8, 1, 2, 3])], { type: 'image/jpeg' });
  const display = new Blob([new Uint8Array([0xff, 0xd8, 4, 5])], { type: 'image/jpeg' });
  const thumbnail = new Blob([new Uint8Array([0xff, 0xd8, 6])], { type: 'image/jpeg' });
  const bundle = createFramePhotoBundle({ original, display, thumbnail });
  assert.equal(bundle.type, FRAME_PHOTO_BUNDLE_TYPE);
  const bytes = new Uint8Array(await bundle.arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.subarray(0, FRAME_PHOTO_BUNDLE_MAGIC.length)), FRAME_PHOTO_BUNDLE_MAGIC);
  const parsed = parseFramePhotoBundle(bytes);
  assert.deepEqual([...parsed.original], [0xff, 0xd8, 1, 2, 3]);
  assert.deepEqual([...parsed.display!], [0xff, 0xd8, 4, 5]);
  assert.deepEqual([...parsed.thumbnail!], [0xff, 0xd8, 6]);
  assert.equal(parsed.display!.length, 4);
});

test('an invalid picked file fails with a clear retry-friendly error before network work', async () => {
  const bad = fileLike('notes.txt', 12, 'text/plain');
  await assert.rejects(
    uploadFramePhoto({ url: '/api/frame/albums/a/photos', file: bad, maxBytes: 1024 }),
    (error: unknown) => error instanceof FrameUploadError
      && error.code === 'invalid_photo'
      && error.message === 'Use a JPEG or PNG photo.',
  );
});

test('the URL helper encodes variants for the TV and grid copies', async () => {
  const { framePhotoFileUrl } = await import('../shared/frame.js');
  assert.match(framePhotoFileUrl('photo/1', '2026-12-18T01:02:03.000Z'), /^\/api\/frame\/photos\/photo%2F1\/file\?v=/);
  assert.match(framePhotoFileUrl('p1', 't', 'display'), /&variant=display$/);
  assert.match(framePhotoFileUrl('p1', 't', 'thumbnail'), /&variant=thumbnail$/);
  assert.ok(!framePhotoFileUrl('p1', 't').includes('variant='));
});

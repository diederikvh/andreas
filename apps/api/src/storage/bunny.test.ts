import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { MAX_IMAGE_SIDE, shrinkImage } from './bunny.js';

const make = (w: number, h: number) =>
  sharp({ create: { width: w, height: h, channels: 3, background: '#c33' } }).jpeg().toBuffer();

test('shrinkImage verkleint een grote jpeg en houdt het formaat', async () => {
  const out = await shrinkImage(await make(3024, 4032), 'image/jpeg');
  const m = await sharp(out).metadata();
  assert.equal(m.format, 'jpeg');
  assert.equal(m.height, MAX_IMAGE_SIDE);
  assert.equal(m.width, 1200);
});

test('shrinkImage laat kleine foto, gif en rommel ongemoeid', async () => {
  const small = await make(800, 600);
  assert.equal(await shrinkImage(small, 'image/jpeg'), small);
  const big = await make(3000, 3000);
  assert.equal(await shrinkImage(big, 'image/gif'), big);
  const junk = new Uint8Array([1, 2, 3]);
  assert.equal(await shrinkImage(junk, 'image/png'), junk);
});

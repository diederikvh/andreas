/**
 * Minimale Bunny.net Storage upload-helper. Gebruikt hun REST-API
 * direct (HTTP PUT met AccessKey-header) — geen SDK nodig.
 *
 * Pad-conventie: `<bucket>/<file>.<ext>` (bv. `avatars/<userId>.jpg`).
 * Public URL = `${BUNNY_PULL_ZONE_URL}/<path>` (CDN).
 */

import sharp from 'sharp';

const STORAGE_HOST = 'https://storage.bunnycdn.com';

/**
 * Langste kant van een opgeslagen foto. De app toont ze hooguit
 * schermbreed; een origineel van 12 MP laat expo-image op de main thread
 * verkleinen en dat geeft seconden-lange haperingen (Sentry
 * ANDREAS_AMSTERDAM-R/-Y).
 */
export const MAX_IMAGE_SIDE = 1600;

const FORMATS = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' } as const;

/**
 * Verkleint jpeg/png/webp tot MAX_IMAGE_SIDE en 8-bit sRGB, in hetzelfde
 * formaat zodat pad en content-type blijven kloppen. Al klein genoeg, een
 * ander formaat of onleesbaar: ongewijzigd terug.
 */
export async function shrinkImage(
  body: ArrayBuffer | Uint8Array,
  contentType: string
): Promise<ArrayBuffer | Uint8Array> {
  const format = FORMATS[contentType.toLowerCase() as keyof typeof FORMATS];
  if (!format) return body;
  try {
    const img = sharp(body instanceof Uint8Array ? body : new Uint8Array(body));
    const { width = 0, height = 0, depth } = await img.metadata();
    if (Math.max(width, height) <= MAX_IMAGE_SIDE && depth === 'uchar') return body;
    return await img
      .rotate()
      .resize(MAX_IMAGE_SIDE, MAX_IMAGE_SIDE, { fit: 'inside', withoutEnlargement: true })
      .toColourspace('srgb')
      .toFormat(format, { quality: 82 })
      .toBuffer();
  } catch {
    return body; // liever groot dan geen beeld
  }
}

export async function uploadToBunny(
  path: string,
  body: ArrayBuffer | Uint8Array,
  contentType: string
): Promise<string> {
  body = await shrinkImage(body, contentType);
  const zone = process.env.BUNNY_STORAGE_ZONE;
  const password = process.env.BUNNY_STORAGE_PASSWORD;
  const pullZone = process.env.BUNNY_PULL_ZONE_URL;
  if (!zone || !password || !pullZone) {
    throw new Error(
      'Bunny niet geconfigureerd (BUNNY_STORAGE_ZONE / _PASSWORD / _PULL_ZONE_URL)'
    );
  }

  const url = `${STORAGE_HOST}/${zone}/${path}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      AccessKey: password,
      'Content-Type': contentType,
    },
    body: body as ArrayBuffer,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Bunny upload mislukt: ${res.status} ${text}`);
  }
  return `${pullZone.replace(/\/$/, '')}/${path}`;
}

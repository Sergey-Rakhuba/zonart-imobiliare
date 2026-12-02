import sharp from 'sharp';
import { HttpError } from './messages.js';

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** Определяет формат по «магическим» байтам — расширению и MIME из браузера не доверяем. */
export function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

/**
 * Проверяет и сжимает фото: JPG/PNG/WebP до 5 МБ → WebP (до 1600 px) + миниатюра (до 640 px).
 * EXIF и прочие метаданные отбрасываются.
 */
export async function processPhoto(buf, { maxWidth = 1600, thumbWidth = 640 } = {}) {
  if (!buf || buf.length > MAX_PHOTO_BYTES) throw new HttpError(413, 'photo_size');
  const kind = sniff(buf);
  if (!kind) throw new HttpError(415, 'photo_type');
  let meta;
  try {
    meta = await sharp(buf, { limitInputPixels: 50e6 }).metadata();
  } catch {
    throw new HttpError(415, 'photo_type');
  }
  if (!['jpeg', 'png', 'webp'].includes(meta.format) || meta.format !== kind) throw new HttpError(415, 'photo_type');

  const base = sharp(buf, { limitInputPixels: 50e6 }).rotate();
  const { data, info } = await base.clone()
    .resize({ width: maxWidth, height: maxWidth, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
  const thumb = await base.clone()
    .resize({ width: thumbWidth, height: Math.round(thumbWidth * 0.75), fit: 'cover' })
    .webp({ quality: 72 }).toBuffer();
  return { data, thumb, mime: 'image/webp', width: info.width, height: info.height };
}

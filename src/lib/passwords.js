import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const N = 16384, r = 8, p = 1, KEYLEN = 64;

/** scrypt с уникальной солью. Формат: scrypt$N$r$p$salt$hash (base64). */
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, KEYLEN, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  if (!stored || typeof password !== 'string') return false;
  const [algo, n, rr, pp, saltB64, hashB64] = stored.split('$');
  if (algo !== 'scrypt') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n), r: Number(rr), p: Number(pp), maxmem: 64 * 1024 * 1024,
  });
  return crypto.timingSafeEqual(key, expected);
}

// Хэш-«пустышка», чтобы время ответа при несуществующем email не выдавало, что такого пользователя нет.
let dummy;
export async function dummyVerify(password) {
  dummy ||= await hashPassword('dummy-password-for-timing');
  await verifyPassword(password, dummy);
  return false;
}

// Без похожих символов (0/O, 1/l/I), чтобы временный пароль легко продиктовать или переписать.
const TEMP_LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
const TEMP_DIGITS = '23456789';

/** Временный пароль для выдачи администратором: 12 символов, всегда есть буквы и цифры. */
export function generateTempPassword(length = 12) {
  const all = TEMP_LETTERS + TEMP_DIGITS;
  const pick = (set) => set[crypto.randomInt(set.length)];
  const chars = [pick(TEMP_LETTERS), pick(TEMP_DIGITS)];
  while (chars.length < length) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

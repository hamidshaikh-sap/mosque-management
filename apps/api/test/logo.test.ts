import { describe, expect, it } from 'vitest';
import { checkLogo } from '../src/registry/logo.js';

const b64 = (bytes: number[]) => Buffer.from(bytes).toString('base64');
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 16];
const WEBP = [0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];

describe('checkLogo', () => {
  it('takes each kind of image for what it is', () => {
    expect(checkLogo('image/png', b64(PNG)).ok).toBe(true);
    expect(checkLogo('image/jpeg', b64(JPEG)).ok).toBe(true);
    expect(checkLogo('image/webp', b64(WEBP)).ok).toBe(true);
  });

  it('refuses a file that only claims to be an image', () => {
    const svg = Buffer.from('<svg onload="alert(1)"/>').toString('base64');
    expect(checkLogo('image/png', svg)).toMatchObject({ ok: false, code: 'logo_not_image' });
    expect(
      checkLogo('image/webp', b64([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20])),
    ).toMatchObject({ ok: false, code: 'logo_not_image' });
  });

  it('names the kind when the file and its label disagree', () => {
    const r = checkLogo('image/png', b64(JPEG));
    expect(r).toMatchObject({ ok: false, code: 'logo_not_image' });
    expect(!r.ok && r.detail).toContain('JPEG');
  });

  it('keeps 200 KB and refuses one byte more', () => {
    const at = (n: number) =>
      Buffer.concat([Buffer.from(PNG), Buffer.alloc(n - PNG.length)]).toString('base64');
    expect(checkLogo('image/png', at(200 * 1024)).ok).toBe(true);
    expect(checkLogo('image/png', at(200 * 1024 + 1))).toMatchObject({
      ok: false,
      code: 'logo_too_big',
    });
  });
});

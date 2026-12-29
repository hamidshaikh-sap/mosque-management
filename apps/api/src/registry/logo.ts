import { LOGO_BYTES, LOGO_TYPES } from '@mosque/contracts';

type LogoType = (typeof LOGO_TYPES)[number];

/** The first bytes each kind of image starts with. A file is taken for what it is, not its name. */
function kindOf(image: Buffer): LogoType | null {
  const starts = (bytes: number[], at = 0) => bytes.every((b, i) => image[at + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  // RIFF, four bytes of length, then WEBP.
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return null;
}

export type LogoCheck =
  | { ok: true; image: Buffer }
  | { ok: false; code: 'logo_too_big' | 'logo_not_image'; detail: string };

/** Decode an uploaded logo and check that it is the image it says it is. */
export function checkLogo(mediaType: LogoType, base64: string): LogoCheck {
  const image = Buffer.from(base64, 'base64');
  if (image.length > LOGO_BYTES)
    return {
      ok: false,
      code: 'logo_too_big',
      detail: `The logo is ${Math.ceil(image.length / 1024)} KB. Make it 200 KB or smaller, for example by saving it at 600 pixels wide.`,
    };
  const kind = kindOf(image);
  if (kind === null)
    return {
      ok: false,
      code: 'logo_not_image',
      detail:
        'This file is not a PNG, JPEG or WebP image. Save the logo in one of those and try again.',
    };
  if (kind !== mediaType)
    return {
      ok: false,
      code: 'logo_not_image',
      detail: `This file is a ${kind.slice(6).toUpperCase()} image, not ${mediaType.slice(6).toUpperCase()}. Choose the file again.`,
    };
  return { ok: true, image };
}

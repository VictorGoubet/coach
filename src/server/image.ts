/** What the pixels need to be shown right. The rest says where, when and with what the photo was taken. */
const PNG_KEPT = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "bKGD", "pHYs", "cICP"]);
const WEBP_DROPPED = new Set(["EXIF", "XMP "]);
/** The flags of an extended WebP that announce EXIF and XMP. */
const WEBP_FLAGS = 0x08 | 0x04;

export interface Image {
  mime: "image/jpeg" | "image/png" | "image/webp";
  bytes: Uint8Array;
}

const ascii = (b: Buffer, from: number, to: number) => b.toString("latin1", from, to);

/** The photo without the place, the date or the device it carries. Undefined when it is not a photo we can read. */
export function cleanImage(input: Uint8Array): Image | undefined {
  const b = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  try {
    if (b[0] === 0xff && b[1] === 0xd8) return { mime: "image/jpeg", bytes: jpeg(b) };
    if (b.readUInt32BE(0) === 0x89504e47) return { mime: "image/png", bytes: png(b) };
    if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return { mime: "image/webp", bytes: webp(b) };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return undefined;
}

const cut = (): never => {
  throw new RangeError("cut short");
};
function slice(b: Buffer, from: number, to: number): Buffer {
  return to > b.length ? cut() : b.subarray(from, to);
}

/** Stops at the end of the picture: phones hide a second one, with its own EXIF, after it. */
function jpeg(b: Buffer): Uint8Array {
  const kept: Buffer[] = [b.subarray(0, 2)];
  let turned: number | undefined;
  let drawn = false;
  for (let at = 2; ; ) {
    if (at >= b.length && drawn) break;
    if (b.readUInt8(at) !== 0xff) cut();
    const marker = b.readUInt8(at + 1);
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) break;
    let end = at + 2 + b.readUInt16BE(at + 2);
    const segment = slice(b, at, end);
    if (marker === 0xda) {
      while (end < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1]! >= 0xd0 && b[end + 1]! <= 0xd7))) end++;
      kept.push(b.subarray(at, end));
      drawn = true;
    } else if (marker === 0xe1) turned ??= orientation(segment.subarray(4));
    else if (keptInJpeg(marker, segment)) kept.push(segment);
    at = end;
  }
  if (!drawn) cut();
  if (turned && turned > 1 && turned <= 8) kept.splice(1, 0, onlyOrientation(turned));
  return new Uint8Array(Buffer.concat([...kept, Buffer.from([0xff, 0xd9])]));
}

/** Tables and frames, and among the free segments only JFIF, the color profile and Adobe's color transform. */
function keptInJpeg(marker: number, segment: Buffer): boolean {
  if (marker === 0xe0) return ascii(segment, 4, 8) === "JFIF";
  if (marker === 0xe2) return ascii(segment, 4, 15) === "ICC_PROFILE";
  if (marker === 0xee) return ascii(segment, 4, 9) === "Adobe";
  return !(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe;
}

/** Which way up the photo is: without it, a portrait lies on its side. */
function orientation(exif: Buffer): number | undefined {
  if (ascii(exif, 0, 6) !== "Exif\0\0") return undefined;
  const tiff = exif.subarray(6);
  const little = ascii(tiff, 0, 2) === "II";
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  try {
    const first = u32(4);
    for (let i = 0; i < u16(first); i++) if (u16(first + 2 + 12 * i) === 0x0112) return u16(first + 10 + 12 * i);
  } catch {
    // A damaged EXIF says nothing, and goes away like the others.
  }
  return undefined;
}
const onlyOrientation = (value: number) =>
  Buffer.from([0xff, 0xe1, 0, 34, ...Buffer.from("Exif\0\0MM\0*\0\0\0\b"), 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0]);

function png(b: Buffer): Uint8Array {
  const kept = [slice(b, 0, 8)];
  for (let at = 8; ; ) {
    const type = ascii(b, at + 4, at + 8);
    const end = at + 12 + b.readUInt32BE(at);
    const chunk = slice(b, at, end);
    if (PNG_KEPT.has(type)) kept.push(chunk);
    if (type === "IEND") return new Uint8Array(Buffer.concat(kept));
    at = end;
  }
}

function webp(b: Buffer): Uint8Array {
  const kept = [Buffer.from(slice(b, 0, 12))];
  const last = 8 + b.readUInt32LE(4);
  if (last > b.length) cut();
  for (let at = 12; at + 8 <= last; ) {
    const type = ascii(b, at, at + 4);
    const size = b.readUInt32LE(at + 4);
    const end = Math.min(at + 8 + size + (size % 2), last);
    if (at + 8 + size > last) cut();
    const chunk = Buffer.from(b.subarray(at, end));
    if (type === "VP8X") chunk[8]! &= ~WEBP_FLAGS;
    if (!WEBP_DROPPED.has(type)) kept.push(chunk);
    at = end;
  }
  if (kept.length < 2) cut();
  const all = Buffer.concat(kept);
  all.writeUInt32LE(all.length - 8, 4);
  return new Uint8Array(all);
}

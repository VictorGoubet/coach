import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanImage } from "../src/server/data/image.ts";
import { JPEG } from "./helpers.ts";

const PLACE = "GPS 48.85, 2.35";
const segment = (marker: number, body: Buffer) => {
  const size = Buffer.alloc(2);
  size.writeUInt16BE(body.length + 2);
  return Buffer.concat([Buffer.from([0xff, marker]), size, body]);
};
const exif = (turned: number, little: boolean) => {
  const tiff = Buffer.alloc(26);
  tiff.write(little ? "II" : "MM", 0);
  const [u16, u32] = little ? (["writeUInt16LE", "writeUInt32LE"] as const) : (["writeUInt16BE", "writeUInt32BE"] as const);
  tiff[u16](42, 2);
  tiff[u32](8, 4);
  tiff[u16](1, 8);
  tiff[u16](0x0112, 10);
  tiff[u16](3, 12);
  tiff[u32](1, 14);
  tiff[u16](turned, 18);
  return segment(0xe1, Buffer.concat([Buffer.from("Exif\0\0"), tiff, Buffer.from(PLACE)]));
};
const [start, picture] = [Buffer.from([0xff, 0xd8]), Buffer.from(JPEG.subarray(2))];
const clean = (...parts: Buffer[]) => Buffer.from(cleanImage(Buffer.concat(parts))!.bytes);

test("a JPEG loses the place, and stays the right way up", () => {
  const icc = segment(0xe2, Buffer.from("ICC_PROFILE\0colors"));
  for (const little of [true, false]) {
    const kept = clean(start, exif(6, little), icc, segment(0xe1, Buffer.from(`http://ns.adobe.com/xap/${PLACE}`)), segment(0xfe, Buffer.from(PLACE)), picture);
    assert.ok(!kept.includes(PLACE));
    assert.ok(kept.includes("ICC_PROFILE") && kept.includes(picture));
    assert.equal(kept.indexOf("Exif"), 6);
    assert.deepEqual([...kept.subarray(30, 32)], [0, 6], "the orientation");
    assert.deepEqual(clean(kept), kept, "cleaning again changes nothing");
  }
});

test("a second picture hidden after the first goes away, and escaped bytes do not end the first", () => {
  const scan = Buffer.from([0xff, 0xda, 0, 2, 1, 0xff, 0, 2, 0xff, 0xd0, 3, 0xff, 0xd9]);
  assert.deepEqual(clean(start, scan, start, exif(1, true), picture), Buffer.concat([start, scan]));
});

test("a PNG and a WebP lose their texts", () => {
  const chunk = (type: string, body: string) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(body.length);
    return Buffer.concat([size, Buffer.from(type + body), Buffer.alloc(4)]);
  };
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const useful = [chunk("IHDR", "size"), chunk("IDAT", "pixels"), chunk("IEND", "")];
  assert.deepEqual(clean(signature, useful[0]!, chunk("eXIf", PLACE), chunk("iTXt", PLACE), ...useful.slice(1), Buffer.from(PLACE)), Buffer.concat([signature, ...useful]));

  const riff = (...chunks: [string, Buffer][]) => {
    const body = Buffer.concat(chunks.flatMap(([type, data]) => {
      const size = Buffer.alloc(4);
      size.writeUInt32LE(data.length);
      return [Buffer.from(type), size, data, Buffer.alloc(data.length % 2)];
    }));
    const head = Buffer.from("RIFF\0\0\0\0WEBP");
    head.writeUInt32LE(body.length + 4, 4);
    return Buffer.concat([head, body]);
  };
  const flags = (value: number) => Buffer.from([value, 0, 0, 0, 1, 0, 0, 1, 0, 0]);
  assert.deepEqual(clean(riff(["VP8X", flags(0x2c)], ["VP8 ", Buffer.from("odd")], ["EXIF", Buffer.from(PLACE)], ["XMP ", Buffer.from(PLACE)])), riff(["VP8X", flags(0x20)], ["VP8 ", Buffer.from("odd")]));
});

test("what is cut short or made up is refused, never kept with what it carries", () => {
  const whole = Buffer.concat([start, exif(6, true), picture]);
  for (const bytes of [Buffer.alloc(0), start, whole.subarray(0, 40), Buffer.from("RIFF\xff\xff\xff\xffWEBPVP8 ", "latin1"), Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from("<svg>")])
    assert.equal(cleanImage(bytes), undefined);
});

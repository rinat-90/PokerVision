// Minimal RGB image helpers. Images are 8-bit RGB, row-major, no padding.

export type RgbImage = { width: number; height: number; data: Uint8Array };
export type Rect = { x: number; y: number; w: number; h: number };

export function crop(img: RgbImage, r: Rect): RgbImage {
  const x0 = Math.max(0, Math.round(r.x));
  const y0 = Math.max(0, Math.round(r.y));
  const x1 = Math.min(img.width, Math.round(r.x + r.w));
  const y1 = Math.min(img.height, Math.round(r.y + r.h));
  const w = Math.max(0, x1 - x0);
  const h = Math.max(0, y1 - y0);
  const data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const src = ((y0 + y) * img.width + x0) * 3;
    data.set(img.data.subarray(src, src + w * 3), y * w * 3);
  }
  return { width: w, height: h, data };
}

export function pixel(img: RgbImage, x: number, y: number): [number, number, number] {
  const i = (y * img.width + x) * 3;
  return [img.data[i] ?? 0, img.data[i + 1] ?? 0, img.data[i + 2] ?? 0];
}

/** Near-white card paper (tolerates compression and slight blending). */
export function isPaper(r: number, g: number, b: number): boolean {
  return r > 215 && g > 215 && b > 215 && Math.max(r, g, b) - Math.min(r, g, b) < 28;
}

/** Ink colour class of a pixel on card paper: 0 = paper/other, 1 = black ink, 2 = red ink. */
export function inkClass(r: number, g: number, b: number): 0 | 1 | 2 {
  if (r > 150 && r - g > 70 && r - b > 60) return 2;
  if (r < 110 && g < 110 && b < 110 && Math.max(r, g, b) - Math.min(r, g, b) < 40) return 1;
  return 0;
}

/** Fraction of pixels in a rect that satisfy a predicate. */
export function fraction(img: RgbImage, r: Rect, test: (r: number, g: number, b: number) => boolean): number {
  const c = crop(img, r);
  let n = 0;
  const total = c.width * c.height;
  for (let i = 0; i < total; i++) if (test(c.data[i * 3] ?? 0, c.data[i * 3 + 1] ?? 0, c.data[i * 3 + 2] ?? 0)) n++;
  return total ? n / total : 0;
}

/** Grey thumbnail (area average), used to detect near-identical frames or crops. */
export function thumbnail(img: RgbImage, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let ty = 0; ty < h; ty++)
    for (let tx = 0; tx < w; tx++) {
      const x0 = Math.floor((tx * img.width) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * img.width) / w));
      const y0 = Math.floor((ty * img.height) / h);
      const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * img.height) / h));
      let s = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 2)
        for (let x = x0; x < x1; x += 2) {
          const i = (y * img.width + x) * 3;
          s += ((img.data[i] ?? 0) + (img.data[i + 1] ?? 0) + (img.data[i + 2] ?? 0)) / 3;
          n++;
        }
      out[ty * w + tx] = n ? s / n : 0;
    }
  return out;
}

export function maxAbsDiff(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
  return m;
}

export function meanAbsDiff(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return a.length ? s / a.length : 0;
}

/** Minimal PNG encoder (RGB, no compression filter tuning) for debug crops. */
export async function encodePng(img: RgbImage): Promise<Buffer> {
  const { deflateSync } = await import("node:zlib");
  const raw = Buffer.alloc((img.width * 3 + 1) * img.height);
  for (let y = 0; y < img.height; y++) {
    raw[y * (img.width * 3 + 1)] = 0;
    Buffer.from(img.data.buffer, img.data.byteOffset + y * img.width * 3, img.width * 3).copy(raw, y * (img.width * 3 + 1) + 1);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

let crcTable: Uint32Array | null = null;
function crc32(buf: Buffer): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of buf) c = (crcTable[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return c ^ 0xffffffff;
}

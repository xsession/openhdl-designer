// Reads and writes .zip files. Written ones are not compressed.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (data: Uint8Array) => { let c = 0xffffffff; for (const b of data) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function makeZip(files: Record<string, string>): Blob {
  const encoder = new TextEncoder(), parts: Uint8Array[] = [], central: Uint8Array[] = [];
  const now = new Date(), time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, date = now.getFullYear() - 1980 << 9 | now.getMonth() + 1 << 5 | now.getDate();
  let at = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = encoder.encode(path), data = encoder.encode(text), head = new DataView(new ArrayBuffer(30)), entry = new DataView(new ArrayBuffer(46));
    const shared = (v: DataView, o: number) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 6, time, true); v.setUint16(o + 8, date, true); v.setUint32(o + 10, crc32(data), true); v.setUint32(o + 14, data.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, name.length, true); };
    head.setUint32(0, 0x04034b50, true); shared(head, 4);
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); shared(entry, 6); entry.setUint32(42, at, true);
    parts.push(new Uint8Array(head.buffer), name, data); central.push(new Uint8Array(entry.buffer), name);
    at += 30 + name.length + data.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0), end = new DataView(new ArrayBuffer(22)), count = Object.keys(files).length;
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, count, true); end.setUint16(10, count, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[], { type: "application/zip" });
}

/** The text files of an archive whose path is wanted. */
export async function readZip(file: Blob, wanted: (path: string) => boolean): Promise<Array<{ path: string; content: string }>> {
  const data = new Uint8Array(await file.arrayBuffer()), view = new DataView(data.buffer), decoder = new TextDecoder();
  let end = data.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This is not a .zip file");
  const out: Array<{ path: string; content: string }> = [];
  for (let i = 0, p = view.getUint32(end + 16, true); i < view.getUint16(end + 10, true); i++) {
    const method = view.getUint16(p + 10, true), size = view.getUint32(p + 20, true), n = view.getUint16(p + 28, true), at = view.getUint32(p + 42, true);
    const path = decoder.decode(data.subarray(p + 46, p + 46 + n)).replace(/\\/g, "/");
    p += 46 + n + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
    if (path.endsWith("/") || !wanted(path)) continue;
    const from = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true), body = data.slice(from, from + size);
    if (method !== 0 && method !== 8) throw new Error(`${path}: this kind of compression is not supported`);
    out.push({ path, content: method === 0 ? decoder.decode(body) : await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text() });
  }
  return out;
}

import fs from 'node:fs';
import zlib from 'node:zlib';

/** Entries of a ZIP archive, unpacked one at a time in memory. Enough for the packages of GUGiK (no ZIP64). */
export function* unzip(file, wanted = () => true) {
  const data = fs.readFileSync(file);
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error(`not a ZIP: ${file}`);
  let at = data.readUInt32LE(end + 16);
  for (let i = data.readUInt16LE(end + 10); i > 0; i--) {
    const [method, packed, name, extra, comment, local] = [data.readUInt16LE(at + 10), data.readUInt32LE(at + 20), data.readUInt16LE(at + 28), data.readUInt16LE(at + 30), data.readUInt16LE(at + 32), data.readUInt32LE(at + 42)];
    const title = data.toString('utf8', at + 46, at + 46 + name);
    at += 46 + name + extra + comment;
    if (title.endsWith('/') || !wanted(title)) continue;
    const from = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const body = data.subarray(from, from + packed);
    yield { name: title, data: method === 0 ? body : zlib.inflateRawSync(body) };
  }
}

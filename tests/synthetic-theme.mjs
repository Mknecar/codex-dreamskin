import { crc32, deflateSync } from "node:zlib";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

// Tiny RGB stripes make both the theme and a missing image visible to a
// screenshot comparison. The test never reads user wallpaper or preferences.
function chunk(type, bytes) {
  const buffer = Buffer.alloc(12 + bytes.length);
  buffer.writeUInt32BE(bytes.length);
  buffer.write(type, 4, 4, "ascii");
  bytes.copy(buffer, 8);
  buffer.writeUInt32BE(crc32(buffer.subarray(4, -4)), buffer.length - 4);
  return buffer;
}

function pattern(dark) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(12, 0);
  header.writeUInt32BE(8, 4);
  header[8] = 8;
  header[9] = 2;
  const rows = [];
  for (let y = 0; y < 8; y++) {
    rows.push(0);
    for (let x = 0; x < 12; x++) {
      rows.push(...(dark ? [22 + 4*x, 25 + 5*y, 90 + 6*x] : [240 - 6*x, 210 + 5*y, 175 + 6*x]));
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.from(rows))), chunk("IEND", Buffer.alloc(0))
  ]);
}

export async function writeTheme(directory, id, dark) {
  await mkdir(directory, {recursive: true});
  const info = {schemaVersion: 1, id, name: "Synthetic " + id, image: "background.png",
    appearance: dark ? "dark" : "light", wallpaperEnabled: true};
  await writeFile(path.join(directory, "theme.json"), JSON.stringify(info), {flag: "wx"});
  await writeFile(path.join(directory, "background.png"), pattern(dark), {flag: "wx"});
}

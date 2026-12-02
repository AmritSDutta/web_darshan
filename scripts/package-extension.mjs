/**
 * Zero-dependency Chrome Extension packager.
 * Reads files from `extension/` and creates a clean zip archive in `dist/`.
 * Ensures manifest.json is at the root of the archive (strict Chrome Web Store requirement).
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const EXTENSION_DIR = path.join(ROOT, "extension");
const DIST_DIR = path.join(ROOT, "dist");

// Standard CRC32 table
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[i] = c >>> 0;
}

function calculateCrc32(buffer) {
  let crc = 0 ^ (-1);
  for (let i = 0; i < buffer.length; i++) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ buffer[i]) & 0xff];
  }
  return ((crc ^ (-1)) >>> 0);
}

// Convert Date to MS-DOS date and time integers
function toDosDateTime(date) {
  const d = date || new Date();
  const time =
    ((d.getHours() & 0x1f) << 11) |
    ((d.getMinutes() & 0x3f) << 5) |
    ((Math.floor(d.getSeconds() / 2)) & 0x1f);
  const dosDate =
    (((d.getFullYear() - 1980) & 0x7f) << 9) |
    (((d.getMonth() + 1) & 0x0f) << 5) |
    ((d.getDate() & 0x1f));
  return { time, date: dosDate };
}

function createZipBuffer(entries) {
  const localHeaders = [];
  const centralHeaders = [];
  let offset = 0;

  for (const entry of entries) {
    const filenameBuf = Buffer.from(entry.name, "utf8");
    const isDeflated = entry.method === 8;
    const { time, date } = toDosDateTime(entry.mtime);

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30 + filenameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4);         // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6);     // general purpose flags (UTF-8)
    localHeader.writeUInt16LE(entry.method, 8); // compression method (8 = deflate, 0 = store)
    localHeader.writeUInt16LE(time, 10);
    localHeader.writeUInt16LE(date, 12);
    localHeader.writeUInt32LE(entry.crc, 14);
    localHeader.writeUInt32LE(entry.compressedData.length, 18);
    localHeader.writeUInt32LE(entry.uncompressedSize, 22);
    localHeader.writeUInt16LE(filenameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length
    filenameBuf.copy(localHeader, 30);

    localHeaders.push(localHeader);
    localHeaders.push(entry.compressedData);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46 + filenameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE(20, 4);         // version made by
    centralHeader.writeUInt16LE(20, 6);         // version needed
    centralHeader.writeUInt16LE(0x0800, 8);     // general purpose flags (UTF-8)
    centralHeader.writeUInt16LE(entry.method, 10);
    centralHeader.writeUInt16LE(time, 12);
    centralHeader.writeUInt16LE(date, 14);
    centralHeader.writeUInt32LE(entry.crc, 16);
    centralHeader.writeUInt32LE(entry.compressedData.length, 20);
    centralHeader.writeUInt32LE(entry.uncompressedSize, 24);
    centralHeader.writeUInt16LE(filenameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra field length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal file attributes
    centralHeader.writeUInt32LE(0, 38); // external file attributes
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header
    filenameBuf.copy(centralHeader, 46);

    centralHeaders.push(centralHeader);

    offset += localHeader.length + entry.compressedData.length;
  }

  const centralDirOffset = offset;
  const centralDirSize = centralHeaders.reduce((acc, h) => acc + h.length, 0);

  // End of central directory record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // signature
  eocd.writeUInt16LE(0, 4);          // disk number
  eocd.writeUInt16LE(0, 6);          // disk with central dir
  eocd.writeUInt16LE(entries.length, 8);  // entries on disk
  eocd.writeUInt16LE(entries.length, 10); // total entries
  eocd.writeUInt32LE(centralDirSize, 12); // size of central directory
  eocd.writeUInt32LE(centralDirOffset, 16); // offset of central directory
  eocd.writeUInt16LE(0, 20);         // comment length

  return Buffer.concat([...localHeaders, ...centralHeaders, eocd]);
}

function collectFiles(dir, baseDir = dir) {
  const files = [];
  const items = fs.readdirSync(dir, { withFileTypes: true });

  for (const item of items) {
    // Ignore OS/IDE metadata files
    if (
      item.name.startsWith(".") ||
      item.name === "Thumbs.db" ||
      item.name === "desktop.ini"
    ) {
      continue;
    }

    const fullPath = path.join(dir, item.name);
    if (item.isDirectory()) {
      files.push(...collectFiles(fullPath, baseDir));
    } else if (item.isFile()) {
      const relPath = path.relative(baseDir, fullPath).replace(/\\/g, "/");
      if (relPath.endsWith(".ts")) continue;
      files.push({ fullPath, relPath });
    }
  }
  return files;
}

export function buildExtensionPackage() {
  console.log("=== WebMCP Darshan Packager ===");

  if (!fs.existsSync(EXTENSION_DIR)) {
    throw new Error(`Extension directory not found at: ${EXTENSION_DIR}`);
  }

  const manifestPath = path.join(EXTENSION_DIR, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error("Missing manifest.json in extension directory!");
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const version = manifest.version || "1.0.0";
  const name = (manifest.name || "webmcp-darshan")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/-+/g, "-");

  const files = collectFiles(EXTENSION_DIR);
  console.log(`Found ${files.length} files in extension/ directory.`);

  const entries = [];
  let totalUncompressed = 0;

  for (const file of files) {
    const rawData = fs.readFileSync(file.fullPath);
    const stat = fs.statSync(file.fullPath);
    const crc = calculateCrc32(rawData);

    // Deflate compression
    const deflated = zlib.deflateRawSync(rawData, { level: 9 });
    const useDeflate = deflated.length < rawData.length;

    const compressedData = useDeflate ? deflated : rawData;
    const method = useDeflate ? 8 : 0;

    entries.push({
      name: file.relPath,
      method,
      crc,
      compressedData,
      uncompressedSize: rawData.length,
      mtime: stat.mtime,
    });

    totalUncompressed += rawData.length;
    console.log(
      `  + ${file.relPath.padEnd(32)} ${String(rawData.length).padStart(7)} bytes -> ${String(compressedData.length).padStart(7)} bytes (${method === 8 ? "deflated" : "stored"})`
    );
  }

  const zipBuffer = createZipBuffer(entries);

  if (!fs.existsSync(DIST_DIR)) {
    fs.mkdirSync(DIST_DIR, { recursive: true });
  }

  const outputFileName = `${name}-v${version}.zip`;
  const outputPath = path.join(DIST_DIR, outputFileName);
  fs.writeFileSync(outputPath, zipBuffer);

  const totalCompressed = zipBuffer.length;
  const ratio = ((1 - totalCompressed / totalUncompressed) * 100).toFixed(1);

  // Verify the written zip file on disk by reading its binary Central Directory headers
  const verifiedEntries = verifyZipOnDisk(outputPath);
  if (!verifiedEntries.includes("manifest.json")) {
    throw new Error(`CRITICAL: Written zip ${outputPath} does not contain manifest.json at root!`);
  }

  console.log("\nPackage created and verified successfully!");
  console.log(`Output: ${outputPath}`);
  console.log(`Archive size: ${totalCompressed.toLocaleString()} bytes (saved ${ratio}%)`);
  console.log(`Files count: ${entries.length} (binary central directory verified: ${verifiedEntries.length} entries)`);
  console.log("Root contains: manifest.json [VERIFIED FROM DISK BINARY]");

  return { outputPath, outputFileName, fileCount: entries.length, size: totalCompressed };
}

// Safely inspects the raw zip file on disk by parsing from the End-of-Central-Directory (EOCD) record
function verifyZipOnDisk(zipFilePath) {
  const buf = fs.readFileSync(zipFilePath);
  if (buf.length < 22) {
    throw new Error(`Corrupt zip file ${zipFilePath}: size less than EOCD minimum header (22 bytes).`);
  }

  // Find End of Central Directory record signature (0x06054b50) searching backwards from end of file
  let eocdOffset = -1;
  const minEocdSearch = Math.max(0, buf.length - 65557); // 65535 max comment + 22 bytes
  for (let i = buf.length - 22; i >= minEocdSearch; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new Error(`Corrupt zip file ${zipFilePath}: missing End-of-Central-Directory record (0x06054b50).`);
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (cdOffset + cdSize > eocdOffset) {
    throw new Error(`Corrupt zip file ${zipFilePath}: Central Directory exceeds EOCD offset boundary.`);
  }

  const foundEntries = [];
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;

  while (pos < cdEnd) {
    if (pos + 46 > buf.length) {
      throw new Error(`Unexpected EOF while reading Central Directory record at byte offset ${pos}.`);
    }

    const sig = buf.readUInt32LE(pos);
    if (sig !== 0x02014b50) {
      throw new Error(`Expected Central Directory signature (0x02014b50) at offset ${pos}, found 0x${sig.toString(16)}.`);
    }

    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);

    if (pos + 46 + nameLen > buf.length) {
      throw new Error(`Filename overflows zip buffer at Central Directory offset ${pos}.`);
    }

    const name = buf.toString("utf8", pos + 46, pos + 46 + nameLen);
    foundEntries.push(name);

    pos += 46 + nameLen + extraLen + commentLen;
  }

  if (foundEntries.length !== totalEntries) {
    throw new Error(`Central Directory entry count mismatch: expected ${totalEntries}, parsed ${foundEntries.length}.`);
  }

  return foundEntries;
}

// Run when executed directly (handles Windows drive-letter casing, symlinks, and short paths)
function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  try {
    const executed = fs.realpathSync(path.resolve(process.argv[1])).toLowerCase();
    const current = fs.realpathSync(fileURLToPath(import.meta.url)).toLowerCase();
    return executed === current;
  } catch {
    return path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase();
  }
}

if (isExecutedDirectly()) {
  try {
    buildExtensionPackage();
  } catch (err) {
    console.error("Packaging failed:", err);
    process.exit(1);
  }
}

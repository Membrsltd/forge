// The report export's zip writer (integrations/zipWriter.ts), read back by a
// parser written here from the zip format (APPNOTE 4.3), not by the writer's
// own code: the end-of-central-directory record, every central directory
// entry and the local header it points to, CRC-32 against node:zlib's, and
// the stored bytes extracted back.
import zlib from "node:zlib";
import { createZipWriter } from "../integrations/zipWriter.js";

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const UTF8_FLAG = 0x0800;

type Central = {
  versionMadeBy: number;
  versionNeeded: number;
  flags: number;
  method: number;
  modTime: number;
  modDate: number;
  crc: number;
  compressedSize: number;
  size: number;
  extraLength: number;
  commentLength: number;
  diskStart: number;
  internalAttributes: number;
  externalAttributes: number;
  localOffset: number;
  rawName: Buffer;
  name: string;
};

type Parsed = {
  end: { disk: number; cdDisk: number; entriesOnDisk: number; entries: number; cdSize: number; cdOffset: number; commentLength: number; at: number };
  entries: (Central & { data: Buffer; local: { flags: number; method: number; crc: number; compressedSize: number; size: number; modTime: number; modDate: number; extraLength: number; rawName: Buffer; dataStart: number } })[];
};

/** Reads a zip the way an unzipper does: from the end record back to the central directory, then to each local header. */
const parseZip = (zip: Buffer): Parsed => {
  // The end record is the last 22 bytes when there is no archive comment; search back for it anyway.
  let at = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i -= 1) {
    if (zip.readUInt32LE(i) === END) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new Error("no end-of-central-directory record");
  const end = {
    disk: zip.readUInt16LE(at + 4),
    cdDisk: zip.readUInt16LE(at + 6),
    entriesOnDisk: zip.readUInt16LE(at + 8),
    entries: zip.readUInt16LE(at + 10),
    cdSize: zip.readUInt32LE(at + 12),
    cdOffset: zip.readUInt32LE(at + 16),
    commentLength: zip.readUInt16LE(at + 20),
    at,
  };
  const entries: Parsed["entries"] = [];
  let p = end.cdOffset;
  for (let n = 0; n < end.entries; n += 1) {
    if (zip.readUInt32LE(p) !== CENTRAL) throw new Error(`central entry ${n}: bad signature at ${p}`);
    const nameLength = zip.readUInt16LE(p + 28);
    const extraLength = zip.readUInt16LE(p + 30);
    const commentLength = zip.readUInt16LE(p + 32);
    const rawName = zip.subarray(p + 46, p + 46 + nameLength);
    const central: Central = {
      versionMadeBy: zip.readUInt16LE(p + 4),
      versionNeeded: zip.readUInt16LE(p + 6),
      flags: zip.readUInt16LE(p + 8),
      method: zip.readUInt16LE(p + 10),
      modTime: zip.readUInt16LE(p + 12),
      modDate: zip.readUInt16LE(p + 14),
      crc: zip.readUInt32LE(p + 16),
      compressedSize: zip.readUInt32LE(p + 20),
      size: zip.readUInt32LE(p + 24),
      extraLength,
      commentLength,
      diskStart: zip.readUInt16LE(p + 34),
      internalAttributes: zip.readUInt16LE(p + 36),
      externalAttributes: zip.readUInt32LE(p + 38),
      localOffset: zip.readUInt32LE(p + 42),
      rawName,
      name: rawName.toString("utf8"),
    };
    p += 46 + nameLength + extraLength + commentLength;

    const l = central.localOffset;
    if (zip.readUInt32LE(l) !== LOCAL) throw new Error(`local header for ${central.name}: bad signature at ${l}`);
    const localNameLength = zip.readUInt16LE(l + 26);
    const localExtraLength = zip.readUInt16LE(l + 28);
    const dataStart = l + 30 + localNameLength + localExtraLength;
    const local = {
      flags: zip.readUInt16LE(l + 6),
      method: zip.readUInt16LE(l + 8),
      modTime: zip.readUInt16LE(l + 10),
      modDate: zip.readUInt16LE(l + 12),
      crc: zip.readUInt32LE(l + 14),
      compressedSize: zip.readUInt32LE(l + 18),
      size: zip.readUInt32LE(l + 22),
      extraLength: localExtraLength,
      rawName: zip.subarray(l + 30, l + 30 + localNameLength),
      dataStart,
    };
    entries.push({ ...central, local, data: zip.subarray(dataStart, dataStart + central.compressedSize) });
  }
  if (p !== end.cdOffset + end.cdSize) throw new Error(`central directory is ${p - end.cdOffset} bytes, the end record says ${end.cdSize}`);
  return { end, entries };
};

/** Every structural rule a reader relies on, checked for one archive. */
const expectValid = (zip: Buffer, files: { name: string; data: Buffer }[]) => {
  const { end, entries } = parseZip(zip);
  // End record: a single-disk archive, no comment, the last thing in the file.
  expect(end.disk).toBe(0);
  expect(end.cdDisk).toBe(0);
  expect(end.entriesOnDisk).toBe(files.length);
  expect(end.entries).toBe(files.length);
  expect(end.commentLength).toBe(0);
  expect(end.at + 22).toBe(zip.length);
  // The central directory sits between the last file's data and the end record.
  expect(end.cdOffset + end.cdSize).toBe(end.at);
  expect(entries).toHaveLength(files.length);

  let expectedOffset = 0;
  entries.forEach((entry, index) => {
    const file = files[index];
    expect(entry.name).toBe(file.name);
    expect(entry.versionNeeded).toBe(20);
    expect(entry.method).toBe(0); // stored
    expect(entry.diskStart).toBe(0);
    expect(entry.extraLength).toBe(0);
    expect(entry.commentLength).toBe(0);
    expect(entry.flags & 0x0001).toBe(0); // not encrypted
    expect(entry.flags & 0x0008).toBe(0); // sizes are in the headers, no data descriptor follows
    expect(entry.size).toBe(file.data.length);
    expect(entry.compressedSize).toBe(file.data.length);
    expect(entry.crc).toBe(zlib.crc32(file.data));
    // The local header agrees with the central directory, field for field.
    expect(entry.localOffset).toBe(expectedOffset);
    expect(entry.local.flags).toBe(entry.flags);
    expect(entry.local.method).toBe(entry.method);
    expect(entry.local.crc).toBe(entry.crc);
    expect(entry.local.size).toBe(entry.size);
    expect(entry.local.compressedSize).toBe(entry.compressedSize);
    expect(entry.local.modTime).toBe(entry.modTime);
    expect(entry.local.modDate).toBe(entry.modDate);
    expect(entry.local.rawName.equals(entry.rawName)).toBe(true);
    // Stored data extracts back to the original bytes.
    expect(entry.data.equals(file.data)).toBe(true);
    expectedOffset = entry.local.dataStart + entry.compressedSize;
  });
  // Nothing between the last file and the central directory.
  expect(end.cdOffset).toBe(expectedOffset);
  return { end, entries };
};

const build = (files: { name: string; data: Buffer }[], date?: Date) => {
  const writer = createZipWriter();
  for (const file of files) writer.addFile(file.name, file.data, date);
  return writer.toBuffer();
};

describe("report export zip (integrations/zipWriter.ts)", () => {
  it("round-trips the files a report export writes: valid end record, central directory and local headers", () => {
    const files = [
      { name: "report.json", data: Buffer.from(JSON.stringify({ title: "Bike tyre sensor", score: 71 }, null, 2), "utf8") },
      { name: "roadmap-sops.json", data: Buffer.from('{"steps":[]}', "utf8") },
      { name: "report.pdf", data: Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "latin1") },
      { name: "media/01-blueprint.png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]) },
    ];
    expectValid(build(files), files);
  });

  it("CRC-32 of every entry equals node:zlib's crc32, for text, binary and every byte value", () => {
    const allBytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    const random = Buffer.alloc(70_000);
    let seed = 12345;
    for (let i = 0; i < random.length; i += 1) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      random[i] = seed >>> 24;
    }
    const files = [
      { name: "a.txt", data: Buffer.from("The quick brown fox jumps over the lazy dog", "utf8") },
      { name: "bytes.bin", data: allBytes },
      { name: "ff.bin", data: Buffer.alloc(1000, 0xff) },
      { name: "random.bin", data: random },
    ];
    const { entries } = expectValid(build(files), files);
    // A known value, so a CRC that merely agreed with a broken zlib would still be caught.
    expect(entries[0].crc).toBe(0x414fa339);
    for (const [index, entry] of entries.entries()) expect(entry.crc).toBe(zlib.crc32(files[index].data));
  });

  it("unicode file names come back intact, with the UTF-8 flag (bit 11) set in both headers", () => {
    const files = [
      { name: "résumé.json", data: Buffer.from("{}") },
      { name: "media/01-日本語の図.png", data: Buffer.from([1, 2, 3]) },
      { name: "Ünïcødé/naïve – “quotes”.txt", data: Buffer.from("text") },
      { name: "emoji-🚲.txt", data: Buffer.from("bike") },
    ];
    const { entries } = expectValid(build(files), files);
    for (const [index, entry] of entries.entries()) {
      expect(entry.flags & UTF8_FLAG).toBe(UTF8_FLAG);
      expect(entry.local.flags & UTF8_FLAG).toBe(UTF8_FLAG);
      // The name is the UTF-8 bytes themselves, not a lossy re-encoding.
      expect(entry.rawName.equals(Buffer.from(files[index].name, "utf8"))).toBe(true);
    }
  });

  it("empty files are stored with size 0 and CRC 0, and the entries after them stay readable", () => {
    const files = [
      { name: "empty.txt", data: Buffer.alloc(0) },
      { name: "after.txt", data: Buffer.from("still here") },
      { name: "empty-again.json", data: Buffer.from("") },
    ];
    const { entries } = expectValid(build(files), files);
    expect(entries[0].size).toBe(0);
    expect(entries[0].crc).toBe(0);
    expect(entries[2].size).toBe(0);
    expect(entries[1].data.toString()).toBe("still here");
  });

  it("an archive with no files is a valid, empty zip (a lone end record)", () => {
    const zip = build([]);
    expect(zip.length).toBe(22);
    expectValid(zip, []);
  });

  it("many entries (1,500) all extract back, at the offsets the central directory gives", () => {
    const files = Array.from({ length: 1500 }, (_, i) => ({
      name: `media/${String(i).padStart(4, "0")}-asset.txt`,
      data: Buffer.from(`entry ${i} `.repeat(i % 17), "utf8"),
    }));
    expectValid(build(files), files);
  });

  it("stored data extracts back byte for byte, for a file larger than a megabyte", () => {
    const big = Buffer.alloc(1_300_000);
    for (let i = 0; i < big.length; i += 1) big[i] = (i * 31 + (i >> 8)) & 0xff;
    const files = [{ name: "report.pdf", data: big }, { name: "tail.txt", data: Buffer.from("end") }];
    expectValid(build(files), files);
  });

  it("Windows back-slashes in a name become forward slashes in both headers", () => {
    const writer = createZipWriter();
    writer.addFile("media\\02-preview.png", Buffer.from("png"));
    expectValid(writer.toBuffer(), [{ name: "media/02-preview.png", data: Buffer.from("png") }]);
  });

  it("each entry's DOS date and time are the date given (to the 2 seconds DOS time allows)", () => {
    const date = new Date(2026, 11, 17, 14, 37, 59); // local time, as DOS stores it
    const { entries } = expectValid(build([{ name: "a.txt", data: Buffer.from("a") }], date), [{ name: "a.txt", data: Buffer.from("a") }]);
    const { modDate, modTime } = entries[0];
    expect({ year: 1980 + (modDate >> 9), month: (modDate >> 5) & 0x0f, day: modDate & 0x1f }).toEqual({ year: 2026, month: 12, day: 17 });
    expect({ hours: modTime >> 11, minutes: (modTime >> 5) & 0x3f, seconds: (modTime & 0x1f) * 2 }).toEqual({ hours: 14, minutes: 37, seconds: 58 });
  });

  it("says it was made on Unix (version made by 0x0314) with ordinary file permissions, so Info-ZIP's unzip honours UTF-8 names", () => {
    // Info-ZIP on Debian and Ubuntu converts names from an MS-DOS host (0)
    // through a code page and ignores bit 11; from a Unix host (3) it keeps
    // them. A Unix host also means unzip takes the file's permissions from
    // the upper 16 bits of the external attributes, so those must be a
    // regular file's (0644), not 0.
    const files = [{ name: "résumé.json", data: Buffer.from("{}") }, { name: "report.pdf", data: Buffer.from("%PDF") }];
    const { entries } = expectValid(build(files), files);
    for (const entry of entries) {
      expect(entry.versionMadeBy).toBe(0x0314);
      expect(entry.versionMadeBy >> 8).toBe(3); // Unix
      expect(entry.externalAttributes >>> 16).toBe(0o100644);
    }
  });

  // QA-078 (open, QA_FINDINGS.md): an entry whose name ends in "/" is a
  // folder, but it is given a regular file's permissions (0644), so unzip makes
  // the folder without its execute bit and the files in it cannot be opened.
  // The app never writes one today. Pinned with it.failing: it fails while the
  // finding is open; once fixed, make it an it.
  it.failing("QA-078: an entry whose name ends in / is marked as a folder (040755), so its files can be opened after unzip", () => {
    const zip = build([
      { name: "assets/", data: Buffer.alloc(0) },
      { name: "assets/a.txt", data: Buffer.from("a") },
    ]);
    const { entries } = parseZip(zip);
    expect(entries.map((entry) => [entry.name, (entry.externalAttributes >>> 16).toString(8)])).toEqual([
      ["assets/", "40755"],
      ["assets/a.txt", "100644"],
    ]);
  });

  it("toBuffer can be called twice and gives the same archive", () => {
    const writer = createZipWriter();
    writer.addFile("a.txt", Buffer.from("a"));
    writer.addFile("b.txt", Buffer.from("bb"));
    expect(writer.toBuffer().equals(writer.toBuffer())).toBe(true);
  });
});

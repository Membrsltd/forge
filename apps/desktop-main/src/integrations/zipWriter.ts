type ZipEntry = {
  name: string;
  data: Buffer;
  crc: number;
  size: number;
  offset: number;
  modTime: number;
  modDate: number;
};

const toDosTime = (date: Date) => {
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  return (hours << 11) | (minutes << 5) | seconds;
};

const toDosDate = (date: Date) => {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return ((year - 1980) << 9) | (month << 5) | day;
};

const buildCrcTable = () => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
};

const crcTable = buildCrcTable();

const crc32 = (data: Buffer) => {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
};

// General-purpose flag bit 11: the entry's name is UTF-8. Without it, readers
// fall back to the old DOS code page (CP437) and a non-ASCII name comes out
// garbled ("résumé" as "r├⌐sum├⌐"). ASCII names are valid UTF-8, so it is
// always set.
const UTF8_NAME_FLAG = 0x0800;

// "Version made by": host 3 (Unix), spec 2.0. Info-ZIP's unzip on Debian and
// Ubuntu ignores bit 11 for an archive made on MS-DOS (host 0, what this
// said before) and converts its names through a code page, which garbled
// them again ("résumé" as "r├йsum├й"). From a Unix host it keeps them.
const VERSION_MADE_BY = (3 << 8) | 20;
// A Unix host means unzip takes permissions from the upper 16 bits of the
// external attributes: a regular file, rw-r--r--.
const EXTERNAL_ATTRIBUTES = (0o100644 << 16) >>> 0;

const writeUInt32LE = (value: number) => {
  const buf = Buffer.alloc(4);
  buf.writeUInt32LE(value >>> 0, 0);
  return buf;
};

const writeUInt16LE = (value: number) => {
  const buf = Buffer.alloc(2);
  buf.writeUInt16LE(value & 0xffff, 0);
  return buf;
};

export const createZipWriter = () => {
  const entries: ZipEntry[] = [];
  const chunks: Buffer[] = [];
  let offset = 0;

  const addFile = (name: string, data: Buffer, date = new Date()) => {
    const sanitizedName = name.replace(/\\/g, "/");
    const nameBuffer = Buffer.from(sanitizedName);
    const size = data.length;
    const crc = crc32(data);
    const modTime = toDosTime(date);
    const modDate = toDosDate(date);

    const localHeader = Buffer.concat([
      writeUInt32LE(0x04034b50),
      writeUInt16LE(20),
      writeUInt16LE(UTF8_NAME_FLAG),
      writeUInt16LE(0),
      writeUInt16LE(modTime),
      writeUInt16LE(modDate),
      writeUInt32LE(crc),
      writeUInt32LE(size),
      writeUInt32LE(size),
      writeUInt16LE(nameBuffer.length),
      writeUInt16LE(0),
      nameBuffer,
    ]);

    entries.push({
      name: sanitizedName,
      data,
      crc,
      size,
      offset,
      modTime,
      modDate,
    });

    chunks.push(localHeader, data);
    offset += localHeader.length + data.length;
  };

  const toBuffer = () => {
    const centralChunks: Buffer[] = [];
    let centralSize = 0;

    for (const entry of entries) {
      const nameBuffer = Buffer.from(entry.name);
      const centralHeader = Buffer.concat([
        writeUInt32LE(0x02014b50),
        writeUInt16LE(VERSION_MADE_BY),
        writeUInt16LE(20),
        writeUInt16LE(UTF8_NAME_FLAG),
        writeUInt16LE(0),
        writeUInt16LE(entry.modTime),
        writeUInt16LE(entry.modDate),
        writeUInt32LE(entry.crc),
        writeUInt32LE(entry.size),
        writeUInt32LE(entry.size),
        writeUInt16LE(nameBuffer.length),
        writeUInt16LE(0),
        writeUInt16LE(0),
        writeUInt16LE(0),
        writeUInt16LE(0),
        writeUInt32LE(EXTERNAL_ATTRIBUTES),
        writeUInt32LE(entry.offset),
        nameBuffer,
      ]);
      centralChunks.push(centralHeader);
      centralSize += centralHeader.length;
    }

    const centralOffset = offset;
    const endRecord = Buffer.concat([
      writeUInt32LE(0x06054b50),
      writeUInt16LE(0),
      writeUInt16LE(0),
      writeUInt16LE(entries.length),
      writeUInt16LE(entries.length),
      writeUInt32LE(centralSize),
      writeUInt32LE(centralOffset),
      writeUInt16LE(0),
    ]);

    return Buffer.concat([...chunks, ...centralChunks, endRecord]);
  };

  return { addFile, toBuffer };
};

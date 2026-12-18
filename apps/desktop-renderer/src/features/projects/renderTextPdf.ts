import { formatMarginTextLines } from "./marginFormat";

export type PdfBlock = {
  kind: "title" | "heading" | "subheading" | "body" | "bullet";
  text: string;
};

type PdfFont = "F1" | "F2";

type PositionedLine = {
  text: string;
  font: PdfFont;
  fontSize: number;
  x: number;
  y: number;
};

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN_X = 48;
const MARGIN_TOP = 54;
const MARGIN_BOTTOM = 54;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;

const STYLE_FOR_KIND: Record<
  PdfBlock["kind"],
  { font: PdfFont; fontSize: number; lineHeight: number; indent: number; spaceBefore: number; spaceAfter: number }
> = {
  title: { font: "F2", fontSize: 16, lineHeight: 20, indent: 0, spaceBefore: 0, spaceAfter: 8 },
  heading: { font: "F2", fontSize: 12, lineHeight: 16, indent: 0, spaceBefore: 10, spaceAfter: 4 },
  subheading: { font: "F2", fontSize: 10.5, lineHeight: 14, indent: 0, spaceBefore: 6, spaceAfter: 2 },
  body: { font: "F1", fontSize: 9.5, lineHeight: 13, indent: 0, spaceBefore: 0, spaceAfter: 2 },
  bullet: { font: "F1", fontSize: 9.5, lineHeight: 13, indent: 12, spaceBefore: 0, spaceAfter: 2 },
};

const normalizePdfAscii = (input: string): string => {
  const replaced = input
    .replace(/\u2192/g, "->")
    .replace(/\u2190/g, "<-")
    .replace(/\u2014/g, " -- ")
    .replace(/\u2013/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u00a3/g, "GBP ")
    .replace(/\u20ac/g, "EUR ")
    .replace(/\u00d7/g, "x")
    .replace(/\u00b1/g, "+/-")
    .replace(/\u2264/g, "<=")
    .replace(/\u2265/g, ">=")
    .replace(/\u03a9/g, "ohm")
    .replace(/\u2212/g, "-")
    .replace(/\u2022/g, "-")
    .replace(/[\r\t]+/g, " ");

  let out = "";
  for (let i = 0; i < replaced.length; i += 1) {
    const code = replaced.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      out += replaced[i];
    } else if (code === 0x0a) {
      out += "\n";
    } else {
      out += "?";
    }
  }
  return out;
};

const escapePdfLiteral = (text: string): string =>
  text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

const wrapLine = (text: string, maxChars: number): string[] => {
  const trimmed = text.trim();
  if (!trimmed) return [""];
  if (trimmed.length <= maxChars) return [trimmed];

  const words = trimmed.split(/\s+/);
  const lines: string[] = [];
  let current = "";

  const pushWord = (word: string) => {
    if (word.length <= maxChars) {
      current = word;
      return;
    }
    let offset = 0;
    while (offset < word.length) {
      const chunk = word.slice(offset, offset + maxChars);
      if (offset + maxChars < word.length) {
        lines.push(chunk);
      } else {
        current = chunk;
      }
      offset += maxChars;
    }
  };

  for (const word of words) {
    if (!current) {
      pushWord(word);
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = "";
      pushWord(word);
    }
  }

  if (current) {
    lines.push(current);
  }

  return lines;
};

const paginateBlocks = (blocks: PdfBlock[]): PositionedLine[][] => {
  const pages: PositionedLine[][] = [[]];
  let y = PAGE_HEIGHT - MARGIN_TOP;

  const ensureSpace = (neededHeight: number) => {
    if (y - neededHeight < MARGIN_BOTTOM) {
      pages.push([]);
      y = PAGE_HEIGHT - MARGIN_TOP;
    }
  };

  for (const block of blocks) {
    const style = STYLE_FOR_KIND[block.kind];
    const normalized = normalizePdfAscii(block.text);
    const paragraphs = normalized.split("\n");
    const avgCharWidth = style.fontSize * 0.52;
    const maxChars = Math.max(24, Math.floor((CONTENT_WIDTH - style.indent) / avgCharWidth));

    if (pages[pages.length - 1].length > 0 && style.spaceBefore > 0) {
      y -= style.spaceBefore;
    }

    for (const paragraph of paragraphs) {
      const wrapped = wrapLine(paragraph, maxChars);
      for (const line of wrapped) {
        ensureSpace(style.lineHeight);
        pages[pages.length - 1].push({
          text: line,
          font: style.font,
          fontSize: style.fontSize,
          x: MARGIN_X + style.indent,
          y,
        });
        y -= style.lineHeight;
      }
    }

    if (style.spaceAfter > 0) {
      y -= style.spaceAfter;
    }
  }

  return pages;
};

const renderPageStream = (lines: PositionedLine[], pageIndex: number, totalPages: number): string => {
  const ops: string[] = ["BT"];
  for (const line of lines) {
    ops.push(`/${line.font} ${line.fontSize} Tf`);
    ops.push(`1 0 0 1 ${line.x.toFixed(2)} ${line.y.toFixed(2)} Tm`);
    ops.push(`(${escapePdfLiteral(line.text)}) Tj`);
  }
  const footer = `Page ${pageIndex + 1} of ${totalPages}`;
  ops.push("/F1 8.5 Tf");
  ops.push(`1 0 0 1 ${MARGIN_X.toFixed(2)} ${(MARGIN_BOTTOM - 22).toFixed(2)} Tm`);
  ops.push(`(${escapePdfLiteral(footer)}) Tj`);
  ops.push("ET");
  return `${ops.join("\n")}\n`;
};

export const buildMarginPdfBlocks = (
  margin?: ForgeMarginReport,
  stressMix?: ForgeStressMixReport
): PdfBlock[] => {
  const lines = formatMarginTextLines(margin, stressMix);
  if (lines.length === 0) return [];
  return lines.map((line, index) => {
    if (index === 0) {
      return { kind: "heading", text: line };
    }
    if (/^  (?:- |\d+\. )/.test(line)) {
      return { kind: "bullet", text: line.trim() };
    }
    if (/^[A-Za-z][^:]*:$/.test(line.trim())) {
      return { kind: "subheading", text: line.trim() };
    }
    return { kind: "body", text: line };
  });
};

export const buildPdfFromBlocks = (blocks: PdfBlock[]): Uint8Array => {
  const encoder = new TextEncoder();
  const pages = paginateBlocks(blocks);
  const totalPages = pages.length;

  // Object IDs:
  // 1: Catalog
  // 2: Pages
  // 3: Font F1 (Helvetica)
  // 4: Font F2 (Helvetica-Bold)
  // 5..(5 + 2*N - 1): alternating Page object & Content stream object
  const objects: string[] = [];
  const pageIds: number[] = [];

  for (let i = 0; i < totalPages; i += 1) {
    const pageObjId = 5 + i * 2;
    pageIds.push(pageObjId);
  }

  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${totalPages} >>\nendobj\n`
  );
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
  objects.push("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n");

  for (let i = 0; i < totalPages; i += 1) {
    const pageObjId = 5 + i * 2;
    const contentObjId = pageObjId + 1;
    const stream = renderPageStream(pages[i], i, totalPages);
    const streamLength = encoder.encode(stream).byteLength;

    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${streamLength} >>\nstream\n${stream}endstream\nendobj\n`
    );
  }

  const chunks: Uint8Array[] = [];
  const headerBytes = encoder.encode("%PDF-1.4\n");
  chunks.push(headerBytes);

  let offset = headerBytes.byteLength;
  const offsets: number[] = [0];

  for (const obj of objects) {
    offsets.push(offset);
    const bytes = encoder.encode(obj);
    chunks.push(bytes);
    offset += bytes.byteLength;
  }

  const xrefOffset = offset;
  const xrefLines = [`xref\n0 ${offsets.length}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(encoder.encode(xrefLines.join("") + trailer));

  const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const result = new Uint8Array(totalBytes);
  let writePos = 0;
  for (const chunk of chunks) {
    result.set(chunk, writePos);
    writePos += chunk.byteLength;
  }
  return result;
};

/**
 * Vector PDF of the dimensioned blueprint, written in plain TypeScript.
 *
 * Pure: no Electron (no printToPDF), no filesystem, no dependencies. It renders
 * the blueprint with the same layout code as the SVG (./blueprint.ts), so
 * views, scale, dimension lines, title block and BOM rows match the SVG.
 *
 * - Fixed A3 landscape pages, 420 x 297 mm = 1190.551 x 841.89 pt
 *   (layoutBlueprintPages). Page 1 has the views, notes and the BOM rows
 *   that fit; a long BOM continues on further pages under a repeated header
 *   row, and every page's title block says "Sheet n of N". (The SVG stays a
 *   single sheet that grows taller.)
 * - Geometry uses path operators (m, l, c, re) with stroke/fill; dimension
 *   lines get filled triangular arrowheads with the tip on each end point.
 * - Text uses the standard Helvetica / Helvetica-Bold Type 1 fonts with
 *   WinAnsiEncoding. Characters WinAnsi can show (Latin-1, plus Ø, ×, —, €,
 *   curly quotes...) are kept; any other character becomes "?". Control
 *   characters are dropped. Strings escape "(", ")" and "\" and write every
 *   byte outside printable ASCII as an octal escape, so the file stays 7-bit
 *   apart from the binary-marker comment, and byte offsets are exact.
 * - Each drawn element is wrapped in marked content (BDC/EMC) carrying the
 *   same class/id names as the SVG ("Node" for elements, "Group" for groups).
 *   Viewers ignore it; it keeps the PDF's structure inspectable.
 * - Uncompressed content stream; classic xref table with 20-byte entries.
 */
import {
  ARROW_HALF_WIDTH_MM,
  ARROW_LENGTH_MM,
  layoutBlueprintPages,
  type BlueprintSpec,
  type LayoutNode,
  type LayoutText,
} from "./blueprint.js";

const PT_PER_MM = 72 / 25.4;
const KAPPA = 0.5522847498; // cubic Bezier control distance for a quarter circle

/* ---------------------------------------------------------------------- */
/* Text encoding                                                            */
/* ---------------------------------------------------------------------- */

/** Unicode code points that WinAnsiEncoding places in 0x80-0x9F. */
const WIN_ANSI_HIGH = new Map<number, number>([
  [0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84], [0x2026, 0x85], [0x2020, 0x86],
  [0x2021, 0x87], [0x02c6, 0x88], [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c],
  [0x017d, 0x8e], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95],
  [0x2013, 0x96], [0x2014, 0x97], [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b],
  [0x0153, 0x9c], [0x017e, 0x9e], [0x0178, 0x9f],
]);
const QUESTION_MARK = 0x3f;

/** WinAnsi bytes for a string: unmappable characters become "?", controls are dropped. */
const winAnsiBytes = (value: string): number[] => {
  const out: number[] = [];
  for (const ch of String(value ?? "")) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x20 || cp === 0x7f || (cp >= 0x80 && cp <= 0x9f)) continue; // C0, DEL, C1 controls
    if (cp <= 0x7e) out.push(cp);
    else if (cp >= 0xa0 && cp <= 0xff) out.push(cp);
    else out.push(WIN_ANSI_HIGH.get(cp) ?? QUESTION_MARK);
  }
  return out;
};

/** A PDF literal string: ( ) \ escaped, bytes outside printable ASCII as \ooo. */
const pdfString = (value: string) =>
  "(" +
  winAnsiBytes(value)
    .map((b) => {
      if (b === 0x28 || b === 0x29 || b === 0x5c) return `\\${String.fromCharCode(b)}`;
      if (b < 0x20 || b > 0x7e) return `\\${b.toString(8).padStart(3, "0")}`;
      return String.fromCharCode(b);
    })
    .join("") +
  ")";

/** Helvetica advance widths (1/1000 em) for ASCII 32..126. */
const HELVETICA_ASCII = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
  278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
  334, 260, 334, 584,
];
const HELVETICA_HIGH: Record<number, number> = { 0xd7: 584, 0xd8: 778, 0x97: 1000, 0x85: 1000, 0xb0: 400 };

/** Width of a string in points at the given size (Helvetica metrics; used for centring). */
const textWidth = (value: string, sizePt: number) =>
  (winAnsiBytes(value).reduce(
    (sum, b) => sum + (b >= 0x20 && b <= 0x7e ? HELVETICA_ASCII[b - 0x20] : HELVETICA_HIGH[b] ?? 556),
    0
  ) *
    sizePt) /
  1000;

/* ---------------------------------------------------------------------- */
/* Content stream                                                           */
/* ---------------------------------------------------------------------- */

/** Number text: 3 decimals, no exponent, no "-0". */
const n = (v: number) => String(Math.round(v * 1000) / 1000 || 0);

type Style = { stroke?: number; fill?: number; width?: number; dash?: number[] };

/** Print palette (grey levels, 0 = black), widths in paper mm. */
const STYLES: Record<string, Style> = {
  outline: { stroke: 0, width: 0.5 },
  centerline: { stroke: 0.3, width: 0.18, dash: [6, 1.5, 1, 1.5] },
  "dim-line": { stroke: 0.25, fill: 0.25, width: 0.2 },
  "dim-ext": { stroke: 0.25, width: 0.2 },
  frame: { stroke: 0, width: 0.35 },
  rule: { stroke: 0, width: 0.18 },
  "bom-head": { stroke: 0, fill: 0.9, width: 0.18 },
  "bom-cell": { stroke: 0, width: 0.18 },
};
const MUTED_TEXT = new Set(["view-caption", "section-title", "tb-label"]);

const styleOps = (style: Style) => {
  const ops: string[] = [];
  if (style.width !== undefined) ops.push(`${n(style.width * PT_PER_MM)} w`);
  if (style.stroke !== undefined) ops.push(`${n(style.stroke)} G`);
  if (style.fill !== undefined) ops.push(`${n(style.fill)} g`);
  if (style.dash) ops.push(`[${style.dash.map((d) => n(d * PT_PER_MM)).join(" ")}] 0 d`);
  return ops;
};

const markedProps = (props: Record<string, string | number | undefined>) =>
  "<<" +
  Object.entries(props)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => ` /${k} ${typeof v === "number" ? n(v) : pdfString(v as string)}`)
    .join("") +
  " >>";

const renderContent = (nodes: LayoutNode[], sheetHeightMm: number): string => {
  const X = (x: number) => x * PT_PER_MM;
  const Y = (y: number) => (sheetHeightMm - y) * PT_PER_MM;
  const out: string[] = [];

  const textOps = (t: LayoutText) => {
    const sizePt = t.size * PT_PER_MM;
    const font = t.bold ? "/F2" : "/F1";
    const grey = MUTED_TEXT.has(t.cls) ? 0.35 : 0;
    t.lines.forEach((line, i) => {
      if (!line) return;
      const half = t.anchor === "middle" ? textWidth(line, sizePt) / 2 : 0;
      const bx = X(t.x);
      const by = Y(t.y + i * t.lineHeight);
      // rotate -90 in the y-down layout reads upwards: text x-axis along +Y on the page
      const matrix = t.rotate ? `0 1 -1 0 ${n(bx)} ${n(by - half)}` : `1 0 0 1 ${n(bx - half)} ${n(by)}`;
      out.push(`BT ${font} ${n(sizePt)} Tf ${n(grey)} g ${matrix} Tm ${pdfString(line)} Tj ET`);
    });
  };

  const arrowHead = (tipX: number, tipY: number, fromX: number, fromY: number) => {
    // tip on the end point, body pointing back along the line (towards "from")
    const len = Math.hypot(fromX - tipX, fromY - tipY) || 1;
    const ux = (fromX - tipX) / len;
    const uy = (fromY - tipY) / len;
    const bx = tipX + ux * ARROW_LENGTH_MM * PT_PER_MM;
    const by = tipY + uy * ARROW_LENGTH_MM * PT_PER_MM;
    const px = -uy * ARROW_HALF_WIDTH_MM * PT_PER_MM;
    const py = ux * ARROW_HALF_WIDTH_MM * PT_PER_MM;
    out.push(`${n(tipX)} ${n(tipY)} m ${n(bx + px)} ${n(by + py)} l ${n(bx - px)} ${n(by - py)} l h f`);
  };

  const visit = (node: LayoutNode) => {
    if (node.kind === "group") {
      out.push(`/Group ${markedProps({ Id: node.id, Class: node.cls, Row: node.row })} BDC`);
      node.children.forEach(visit);
      out.push("EMC");
      return;
    }
    out.push(`/Node ${markedProps({ Class: node.cls, Field: node.kind === "text" ? node.field : undefined })} BDC q`);
    const style = STYLES[node.cls] ?? { stroke: 0, width: 0.2 };
    switch (node.kind) {
      case "line": {
        out.push(...styleOps(style));
        const [x1, y1, x2, y2] = [X(node.x1), Y(node.y1), X(node.x2), Y(node.y2)];
        out.push(`${n(x1)} ${n(y1)} m ${n(x2)} ${n(y2)} l S`);
        if (node.arrows) {
          if (style.dash) out.push("[] 0 d");
          arrowHead(x1, y1, x2, y2);
          arrowHead(x2, y2, x1, y1);
        }
        break;
      }
      case "rect": {
        out.push(...styleOps(style));
        const paint = style.fill !== undefined ? "B" : "S";
        out.push(`${n(X(node.x))} ${n(Y(node.y + node.h))} ${n(node.w * PT_PER_MM)} ${n(node.h * PT_PER_MM)} re ${paint}`);
        break;
      }
      case "circle": {
        out.push(...styleOps(style));
        const cx = X(node.cx);
        const cy = Y(node.cy);
        const r = node.r * PT_PER_MM;
        const k = r * KAPPA;
        out.push(
          `${n(cx + r)} ${n(cy)} m ` +
            `${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)} c ` +
            `${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)} c ` +
            `${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)} c ` +
            `${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)} c h S`
        );
        break;
      }
      case "text":
        textOps(node);
        break;
    }
    out.push("Q EMC");
  };

  nodes.forEach(visit);
  return out.join("\n");
};

/* ---------------------------------------------------------------------- */
/* File                                                                     */
/* ---------------------------------------------------------------------- */

/** Build the blueprint as a vector PDF on fixed A3 pages. */
export const buildBlueprintPdf = (spec: BlueprintSpec): Uint8Array => {
  const layout = layoutBlueprintPages(spec);

  // 1 Catalog, 2 Pages, 3-4 fonts, 5 Info, then a Page and its content per sheet
  const firstPage = 6;
  const pageNum = (i: number) => firstPage + 2 * i;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${layout.pages.map((_, i) => `${pageNum(i)} 0 R`).join(" ")}] /Count ${layout.pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    `<< /Title ${pdfString(layout.title)} /Producer (Forge desktop blueprint export) >>`,
  ];
  layout.pages.forEach((page, i) => {
    const content = renderContent(page.nodes, page.height);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(page.width * PT_PER_MM)} ${n(page.height * PT_PER_MM)}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageNum(i) + 1} 0 R >>`,
      // content is 7-bit ASCII, so its string length is its byte length
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
    );
  });

  // Header with a binary-marker comment (bytes > 127), as the spec recommends.
  let file = "%PDF-1.4\n%âãÏÓ\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(file.length);
    file += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) file += `${String(offset).padStart(10, "0")} 00000 n \n`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;

  // Every character is < 256, so one char = one byte and offsets are byte offsets.
  const bytes = new Uint8Array(file.length);
  for (let i = 0; i < file.length; i += 1) bytes[i] = file.charCodeAt(i);
  return bytes;
};

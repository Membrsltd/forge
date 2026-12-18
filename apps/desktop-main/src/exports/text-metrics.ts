/**
 * Text measurement for laying out SVG/PDF text without a font engine.
 * Helvetica metrics (Arial has the same advance widths), so line breaks match
 * what Helvetica/Arial render; other fonts in the SVG font stack differ a little.
 */

/** Helvetica advance widths (1/1000 em) for ASCII 32..126. */
export const HELVETICA_ASCII = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
  278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
  334, 260, 334, 584,
];
/** Advances (1/1000 em) of the non-ASCII characters the exports commonly draw. */
const HELVETICA_UNICODE: Record<number, number> = {
  0xd7: 584, // ×
  0xd8: 778, // Ø
  0xb0: 400, // °
  0x2014: 1000, // —
  0x2013: 556, // –
  0x2026: 1000, // …
};

/**
 * Advance of one character in 1/1000 em. ASCII and the characters above use
 * Helvetica's widths; other Latin letters count as a wide capital (778), and
 * everything else (CJK, emoji, symbols) as a full em, so measurements err wide.
 */
const advance = (cp: number) => {
  if (cp >= 0x20 && cp <= 0x7e) return HELVETICA_ASCII[cp - 0x20];
  const known = HELVETICA_UNICODE[cp];
  if (known !== undefined) return known;
  return cp < 0x250 ? 778 : 1000;
};

/** Bold glyphs are counted 10% wider than regular. */
const BOLD_FACTOR = 1.1;

/** Rendered width of `text` in px at `sizePx`; trailing spaces are not counted. */
export const textWidthPx = (text: string, sizePx: number, bold = false): number =>
  ([...text.trimEnd()].reduce((sum, ch) => sum + advance(ch.codePointAt(0)!), 0) * sizePx * (bold ? BOLD_FACTOR : 1)) / 1000;

/**
 * Wrap text so every line measures at most `maxWidthPx`, without losing any
 * character: joining the lines gives back the input exactly. Lines break
 * after whitespace; a word wider than a line is split between characters.
 */
export const wrapToWidth = (value: string, maxWidthPx: number, sizePx: number, bold = false): string[] => {
  if (!value) return [""];
  const fits = (s: string) => textWidthPx(s, sizePx, bold) <= maxWidthPx;
  const lines: string[] = [];
  let line = "";
  for (const token of value.match(/\S+\s*/g) ?? [value]) {
    if (fits(line + token)) {
      line += token;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    // a word wider than a whole line: split it between characters
    let piece = "";
    for (const ch of token) {
      if (piece && !fits(piece + ch)) {
        lines.push(piece);
        piece = "";
      }
      piece += ch;
    }
    line = piece;
  }
  if (line) lines.push(line);
  return lines;
};

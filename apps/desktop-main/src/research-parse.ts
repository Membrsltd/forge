// Reading web pages as plain HTML text: search results and article text.
// Pure functions with no browser needed, so the desktop app and the browser
// version share them and they can be tested.
//
// The search-result reader is deliberately generic. It does not depend on any
// one search engine's page layout: it collects outbound links with a title and
// the text that follows, then keeps only those that mention the words searched
// for. A redesign of a results page therefore does not break it.

export type ParsedResult = { title: string; url: string; snippet: string };

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", pound: "£", euro: "€" };

export const decodeEntities = (value: string) =>
  value
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16) || 32))
    .replace(/&#(\d+);/g, (_m, num) => String.fromCodePoint(Number(num) || 32))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITY[name.toLowerCase()] ?? match);

export const stripTags = (html: string) =>
  decodeEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

const queryWords = (value: string) =>
  value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3);

/** True when the text mentions at least two of the words searched for (or a close form: sensor / sensors). */
export const isRelevant = (query: string, resultText: string, minMatches = 2) => {
  const wanted = [...new Set(queryWords(query))];
  if (wanted.length === 0) return true;
  const have = [...new Set(queryWords(resultText))];
  const matches = wanted.filter((word) => have.some((other) => other.startsWith(word) || word.startsWith(other)));
  return matches.length >= Math.min(minMatches, wanted.length);
};

// Hosts that belong to search engines themselves, their adverts or their account pages.
const ENGINE_HOSTS =
  /(^|\.)(duckduckgo\.com|duck\.com|bing\.com|microsoft\.com|msn\.com|live\.com|qwant\.com|yahoo\.com|google\.[a-z.]+|brave\.com|mojeek\.com|startpage\.com|bingj\.com|microsofttranslator\.com)$/i;

/** Search engines often wrap the real address in a redirect link; this recovers it. */
export const unwrapUrl = (raw: string): string => {
  let url = decodeEntities(raw).trim();
  if (url.startsWith("//")) url = `https:${url}`;
  try {
    const parsed = new URL(url);
    const uddg = parsed.searchParams.get("uddg");
    if (uddg) return uddg;
    if (parsed.hostname.endsWith("bing.com") && parsed.pathname.startsWith("/ck/")) {
      const encoded = parsed.searchParams.get("u");
      if (encoded?.startsWith("a1")) {
        const base64 = encoded.slice(2).replace(/-/g, "+").replace(/_/g, "/");
        const decoded = Buffer.from(base64, "base64").toString("utf8");
        if (/^https?:\/\//.test(decoded)) return decoded;
      }
    }
    return parsed.toString();
  } catch {
    return "";
  }
};

export const normUrl = (url: string) => {
  try {
    const parsed = new URL(url);
    return (parsed.hostname.replace(/^www\./, "") + parsed.pathname).replace(/\/$/, "").toLowerCase();
  } catch {
    return url;
  }
};

const withoutNoise = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, " ");

export const looksLikeChallenge = (html: string) => {
  const text = stripTags(withoutNoise(html)).slice(0, 3000).toLowerCase();
  return (
    /challenge-form|anomaly-modal|b_captcha|cf-challenge|turnstile|g-recaptcha|h-captcha/i.test(html.slice(0, 200_000)) ||
    /unusual traffic|are you a (robot|human)|verify you are (a )?human|access denied|just a moment|captcha|select all squares/.test(text)
  );
};

/** Reads results off any search results page. */
export const parseSearchHtml = (
  html: string,
  query: string,
  limit = 10,
  minMatches = 2
): { challenge: boolean; results: ParsedResult[] } => {
  const body = withoutNoise(html);
  const anchor = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  type Found = { url: string; title: string; end: number; start: number };
  const found: Found[] = [];
  let match: RegExpExecArray | null;
  while ((match = anchor.exec(body))) {
    const href = /\bhref\s*=\s*"([^"]+)"|\bhref\s*=\s*'([^']+)'/i.exec(match[1]);
    if (!href) continue;
    const url = unwrapUrl(href[1] ?? href[2]);
    if (!/^https?:\/\//i.test(url)) continue;
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      continue;
    }
    if (ENGINE_HOSTS.test(host)) continue;
    const title = stripTags(match[2]).slice(0, 200);
    found.push({ url, title, start: match.index, end: anchor.lastIndex });
  }

  // Several links can point at one result (breadcrumb, title, image). Keep the one whose text reads like a title.
  const byUrl = new Map<string, { url: string; title: string; end: number; start: number }>();
  for (const item of found) {
    const key = normUrl(item.url);
    const titleLike = item.title.length >= 12 && !/^https?:|^www\.|›/.test(item.title) && /\s/.test(item.title);
    const existing = byUrl.get(key);
    if (!existing) {
      byUrl.set(key, titleLike ? item : { ...item, title: "" });
    } else if (titleLike && item.title.length > existing.title.length) {
      byUrl.set(key, { ...item, start: existing.start });
    }
  }

  const ordered = [...byUrl.values()].filter((item) => item.title).sort((a, b) => a.start - b.start);
  const results: ParsedResult[] = [];
  ordered.forEach((item, index) => {
    const nextStart = ordered[index + 1]?.start ?? item.end + 1500;
    const after = stripTags(body.slice(item.end, Math.min(nextStart, item.end + 2500)));
    // Drop the breadcrumb or repeated title that often leads the text.
    const snippet = after.replace(item.title, "").trim().slice(0, 320);
    if (!isRelevant(query, `${item.title} ${snippet}`, minMatches)) return;
    results.push({ title: item.title, url: item.url, snippet });
  });

  return { challenge: results.length === 0 && looksLikeChallenge(html), results: results.slice(0, limit) };
};

/** The readable text of an article or product page, without menus, adverts or scripts. */
export const extractPageText = (html: string, maxChars = 1500): string => {
  let body = withoutNoise(html).replace(/<(nav|header|footer|aside|form|button|select|figure|menu)\b[\s\S]*?<\/\1>/gi, " ");
  const main = /<(article|main)\b[\s\S]*<\/\1>/i.exec(body);
  if (main && stripTags(main[0]).length > 400) body = main[0];
  const blocks = body
    .split(/<\/(?:p|div|li|h[1-6]|section|tr|blockquote)>|<br\s*\/?>/i)
    .map((part) => stripTags(part))
    // Real sentences, not menu labels or cookie notices.
    .filter((part) => part.length >= 60 && !/cookie|accept all|privacy policy|sign in|subscribe|javascript/i.test(part.slice(0, 160)));
  const seen = new Set<string>();
  let out = "";
  for (const block of blocks) {
    const key = block.slice(0, 80);
    if (seen.has(key)) continue;
    seen.add(key);
    out += (out ? " " : "") + block;
    if (out.length >= maxChars) break;
  }
  return out.slice(0, maxChars);
};

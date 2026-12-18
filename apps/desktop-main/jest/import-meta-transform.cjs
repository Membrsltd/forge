/**
 * ts-jest, plus one rewrite: `import.meta.url` becomes the CommonJS
 * equivalent before the file is compiled.
 *
 * The app is ESM ("type": "module") and finds its own folder through
 * import.meta.url. Jest runs the same sources as CommonJS, where import.meta
 * is a syntax error. Rewriting it here keeps the production code in its plain
 * ESM form, instead of working around Jest in code that ships. An earlier
 * workaround in main.ts broke the packaged app (see security-preload-path.test.ts).
 */
const tsJest = require("ts-jest").default;

const IMPORT_META_URL = /\bimport\.meta\.url\b/g;
const COMMONJS_URL = 'require("node:url").pathToFileURL(__filename).href';
/*
 * Only a real expression is rewritten. A test that reads a source file off disk
 * and replaces the text "import.meta.url" in it names the expression inside a
 * string, and rewriting that produced nested quotes and a file that would not
 * parse (journeys-e2e.test.ts). A whole string literal is left alone; a regex
 * literal already escapes the dots, so it never matched.
 */
const quotedWhole = (source, offset, length) =>
  (source[offset - 1] === '"' || source[offset - 1] === "'" || source[offset - 1] === "`") &&
  source[offset - 1] === source[offset + length];
const rewrite = (source) =>
  source.replace(IMPORT_META_URL, (match, offset) =>
    quotedWhole(source, offset, match.length) ? match : COMMONJS_URL
  );

module.exports = {
  createTransformer(options) {
    const inner = tsJest.createTransformer(options);
    return {
      canInstrument: inner.canInstrument,
      process: (source, file, config) => inner.process(rewrite(source), file, config),
      processAsync: (source, file, config) => inner.processAsync(rewrite(source), file, config),
      getCacheKey: (source, file, config) => inner.getCacheKey(rewrite(source), file, config),
      getCacheKeyAsync: (source, file, config) => inner.getCacheKeyAsync(rewrite(source), file, config),
    };
  },
};

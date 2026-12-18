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
const rewrite = (source) => source.replace(IMPORT_META_URL, COMMONJS_URL);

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

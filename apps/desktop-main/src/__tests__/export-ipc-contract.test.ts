/**
 * The CAD export channel names must agree across the four places that name
 * them: ipc.ts (handlers), preload.cts (Electron bridge), global.d.ts (renderer
 * types) and web-shim.ts (browser build). Each file's method -> channel map is
 * read from its source independently and compared.
 */
import fs from "node:fs";
import path from "node:path";

const repo = path.resolve(__dirname, "../../../..");
const read = (rel: string) => fs.readFileSync(path.join(repo, rel), "utf8");

const ipc = read("apps/desktop-main/src/ipc.ts");
const preload = read("apps/desktop-main/src/preload.cts");
const types = read("apps/desktop-renderer/src/global.d.ts");
const shim = read("apps/desktop-renderer/src/web-shim.ts");

const EXPECTED: Record<string, string> = {
  exportPrototypeStl: "cad:export-stl",
  exportGltf: "cad:export-gltf",
  exportBlueprintSvg: "cad:export-blueprint-svg",
  exportBlueprintPdf: "cad:export-blueprint-pdf",
  exportAnimation: "cad:export-animation",
};

const CHANNEL = /"(cad:export-[a-z0-9-]+)"/;

/** ipc.ts: every cad:export-* channel with an ipcMain.handle. */
const ipcChannels = () => [...ipc.matchAll(/ipcMain\.handle\(\s*"(cad:export-[a-z0-9-]+)"/g)].map((m) => m[1]);

/** preload.cts: method -> channel from `name: (payload...) => ipcRenderer.invoke("cad:export-...")`. */
const preloadMap = () => {
  const map: Record<string, string> = {};
  for (const m of preload.matchAll(/\n\s+(\w+): \([^)]*\)\s*=>\s*ipcRenderer\.invoke\("(cad:export-[a-z0-9-]+)"/g)) {
    map[m[1]] = m[2];
  }
  return map;
};

/** global.d.ts: method -> channel from `interface ForgeCadExportChannels { name: "cad:export-..."; }`. */
const typesMap = () => {
  const block = /interface ForgeCadExportChannels \{([^}]*)\}/.exec(types);
  if (!block) return {};
  const map: Record<string, string> = {};
  for (const m of block[1].matchAll(/(\w+): "(cad:export-[a-z0-9-]+)";/g)) map[m[1]] = m[2];
  return map;
};

/** web-shim.ts: method -> the cad:export-* channel named in that method of the `forge` object. */
const shimMap = () => {
  const start = shim.indexOf("const forge = {");
  const end = shim.indexOf("\n  };", start);
  const body = shim.slice(start, end);
  const map: Record<string, string> = {};
  for (const chunk of body.split(/\n {4}(?=\w+:)/).slice(1)) {
    const name = /^(\w+):/.exec(chunk)![1];
    const channel = CHANNEL.exec(chunk);
    if (channel) map[name] = channel[1];
  }
  return map;
};

describe("CAD export channel names agree across ipc.ts, preload.cts, global.d.ts and web-shim.ts", () => {
  it("the extractors find each file's channels (self-check)", () => {
    expect(ipcChannels().length).toBeGreaterThanOrEqual(5);
    expect(Object.keys(preloadMap()).length).toBeGreaterThanOrEqual(5);
  });

  it("preload.cts exposes each export on its channel", () => {
    expect(preloadMap()).toEqual(EXPECTED);
  });

  it("global.d.ts declares the same method -> channel map", () => {
    expect(typesMap()).toEqual(preloadMap());
  });

  it("global.d.ts types every method in that map on window.forge", () => {
    for (const method of Object.keys(typesMap())) {
      expect(types).toMatch(new RegExp(`\\n\\s+${method}: \\(payload: \\{`));
    }
  });

  it("web-shim.ts names the same channel for each method", () => {
    expect(shimMap()).toEqual(preloadMap());
  });

  it("ipc.ts handles every channel the preload exposes", () => {
    const handled = new Set(ipcChannels());
    for (const channel of Object.values(preloadMap())) expect([channel, handled.has(channel)]).toEqual([channel, true]);
  });

  it("ipc.ts has no cad:export-* handler the renderer cannot reach", () => {
    const reachable = new Set([...Object.values(preloadMap()), "cad:export-source"]);
    for (const channel of ipcChannels()) expect([channel, reachable.has(channel)]).toEqual([channel, true]);
    expect(shim).toContain('invoke("cad:export-source", payload)');
  });
});

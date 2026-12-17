/**
 * The labs with research switched off: what the real-world stage and the
 * explorer use when Settings say research is "off", which promises that
 * nothing is looked up online. (Services the person set up, such as an
 * external simulation engine, have their own switches.)
 *
 * - Every public-database lookup (fetch*) finds nothing, without being called.
 * - The material lookup runs, but on the curated table alone (no Wikidata).
 * - UniProt and AlphaFold downloads refuse, saying why.
 * - Boltz-2 runs without the public MSA server.
 *
 * Every other tool runs on this computer and is passed through untouched.
 */

const NOTHING_FOUND: Record<string, null | []> = {
  fetchChemblBioactivity: null,
  fetchClinicalTrials: null,
  fetchDiseaseTargets: null,
  fetchOpenFda: null,
  fetchSecEdgar: null,
  fetchGithubRepos: null,
  fetchUniProtTarget: null,
  fetchWorldBankIndicator: null,
  fetchEuropePmc: null,
  fetchScholarlyPapers: [],
};

const NEEDS_INTERNET: Record<string, string> = {
  runUniprotSequence: "Fetching a protein sequence from UniProt",
  runAlphaFoldDock: "Downloading an AlphaFold structure",
};

type AnyTool = (...args: unknown[]) => Promise<unknown>;

export const withoutOnlineLookups = <T extends object>(labs: T): T => {
  const tools = { ...labs } as Record<string, unknown>;
  for (const [name, nothing] of Object.entries(NOTHING_FOUND)) {
    if (name in tools) tools[name] = async () => (Array.isArray(nothing) ? [] : null);
  }
  for (const [name, what] of Object.entries(NEEDS_INTERNET)) {
    if (name in tools) {
      tools[name] = async () => {
        throw new Error(`${what} needs the internet, and research is off in Settings.`);
      };
    }
  }
  const materialLookup = tools.runMaterialLookup as AnyTool | undefined;
  if (materialLookup) {
    tools.runMaterialLookup = (args: unknown, ...rest: unknown[]) =>
      materialLookup({ ...(args as object), offline: true }, ...rest);
  }
  const boltz = tools.runBoltz2 as AnyTool | undefined;
  if (boltz) {
    tools.runBoltz2 = (args: unknown, ...rest: unknown[]) => boltz({ ...(args as object), allowMsaServer: false }, ...rest);
  }
  return tools as T;
};

// Compound checks: real measured and computed data for named chemical
// compounds, from PubChem (US National Institutes of Health).
//
// For each compound the idea depends on, this looks up its basic properties and
// hazard statements and applies two well-known rules of thumb for whether a
// molecule can work as a medicine taken by mouth (Lipinski and Veber). It is a
// screen, not a prediction of whether a compound treats anything.
//
// Only the compound's name is sent to PubChem.

export type CompoundCheck = {
  name: string;
  found: boolean;
  cid?: number;
  formula?: string;
  molecularWeight?: number;
  logP?: number;
  hBondDonors?: number;
  hBondAcceptors?: number;
  polarSurfaceArea?: number;
  rotatableBonds?: number;
  /** Rules of thumb for a medicine taken by mouth that this compound breaks. */
  oralRuleBreaks?: string[];
  /** Official hazard statements, for example "H302: Harmful if swallowed". */
  hazards?: string[];
  smiles?: string;
  url?: string;
};

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

const BASE = "https://pubchem.ncbi.nlm.nih.gov/rest";
const PROPERTIES = "MolecularFormula,MolecularWeight,XLogP,HBondDonorCount,HBondAcceptorCount,TPSA,RotatableBondCount,SMILES,IsomericSMILES,CanonicalSMILES";

export const tidyCompoundNames = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const names: string[] = [];
  for (const item of raw) {
    const name = String(item ?? "").replace(/\s+/g, " ").trim();
    // A compound name, not a sentence: short, and made of characters chemical names use.
    if (name.length < 2 || name.length > 80 || !/^[A-Za-z0-9 ,.'()\[\]+\-α-ωΑ-Ω]+$/.test(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
    if (names.length === 5) break;
  }
  return names;
};

export const oralRuleBreaks = (compound: Pick<CompoundCheck, "molecularWeight" | "logP" | "hBondDonors" | "hBondAcceptors" | "polarSurfaceArea" | "rotatableBonds">): string[] => {
  const breaks: string[] = [];
  const over = (value: number | undefined, limit: number) => typeof value === "number" && value > limit;
  if (over(compound.molecularWeight, 500)) breaks.push(`Molecular weight ${compound.molecularWeight} is over 500`);
  if (over(compound.logP, 5)) breaks.push(`Too fat-soluble (logP ${compound.logP}, limit 5)`);
  if (over(compound.hBondDonors, 5)) breaks.push(`${compound.hBondDonors} hydrogen-bond donors (limit 5)`);
  if (over(compound.hBondAcceptors, 10)) breaks.push(`${compound.hBondAcceptors} hydrogen-bond acceptors (limit 10)`);
  if (over(compound.polarSurfaceArea, 140)) breaks.push(`Polar surface area ${compound.polarSurfaceArea} Å² is over 140`);
  if (over(compound.rotatableBonds, 10)) breaks.push(`${compound.rotatableBonds} rotatable bonds (limit 10)`);
  return breaks;
};

const collectHazards = (node: unknown, into: Map<string, string>) => {
  if (Array.isArray(node)) {
    node.forEach((item) => collectHazards(item, into));
    return;
  }
  if (!node || typeof node !== "object") return;
  const record = node as Record<string, unknown>;
  if (record.Name === "GHS Hazard Statements") {
    const strings = ((record.Value as Record<string, unknown> | undefined)?.StringWithMarkup ?? []) as { String?: unknown }[];
    for (const entry of Array.isArray(strings) ? strings : []) {
      const match = /^(H\d{3}[A-Za-z]*)(?:\s*\([^)]*\))?:\s*([^[]+)/.exec(String(entry?.String ?? ""));
      if (match && !into.has(match[1])) into.set(match[1], `${match[1]}: ${match[2].trim()}`.slice(0, 120));
    }
  }
  Object.values(record).forEach((value) => collectHazards(value, into));
};

const number = (value: unknown) => {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

export const checkCompounds = async (
  names: string[],
  options?: { fetchImpl?: FetchLike; signal?: AbortSignal }
): Promise<CompoundCheck[]> => {
  const fetchImpl = options?.fetchImpl ?? (fetch as unknown as FetchLike);
  const results: CompoundCheck[] = [];
  for (const name of tidyCompoundNames(names)) {
    try {
      const response = await fetchImpl(`${BASE}/pug/compound/name/${encodeURIComponent(name)}/property/${PROPERTIES}/JSON`, { signal: options?.signal });
      if (!response.ok) {
        results.push({ name, found: false });
        continue;
      }
      const body = (await response.json()) as { PropertyTable?: { Properties?: Record<string, unknown>[] } };
      const row = body.PropertyTable?.Properties?.[0];
      const cid = number(row?.CID);
      if (!row || !cid) {
        results.push({ name, found: false });
        continue;
      }
      const compound: CompoundCheck = {
        name,
        found: true,
        cid,
        formula: row.MolecularFormula ? String(row.MolecularFormula) : undefined,
        molecularWeight: number(row.MolecularWeight),
        logP: number(row.XLogP),
        hBondDonors: number(row.HBondDonorCount),
        hBondAcceptors: number(row.HBondAcceptorCount),
        polarSurfaceArea: number(row.TPSA),
        rotatableBonds: number(row.RotatableBondCount),
        smiles: (row.SMILES ? String(row.SMILES) : row.IsomericSMILES ? String(row.IsomericSMILES) : row.CanonicalSMILES ? String(row.CanonicalSMILES) : undefined),
        url: `https://pubchem.ncbi.nlm.nih.gov/compound/${cid}`,
      };
      compound.oralRuleBreaks = oralRuleBreaks(compound);
      try {
        const hazardResponse = await fetchImpl(`${BASE}/pug_view/data/compound/${cid}/JSON?heading=GHS+Classification`, { signal: options?.signal });
        if (hazardResponse.ok) {
          const hazards = new Map<string, string>();
          collectHazards(await hazardResponse.json(), hazards);
          compound.hazards = [...hazards.values()].slice(0, 6);
        }
      } catch (error) {
        if (options?.signal?.aborted) throw error;
        // Hazard data is a bonus; the properties still stand without it.
      }
      results.push(compound);
    } catch (error) {
      if (options?.signal?.aborted) throw error;
      results.push({ name, found: false });
    }
  }
  return results;
};

export const describeCompounds = (compounds: CompoundCheck[] | null | undefined): string => {
  const found = (compounds ?? []).filter((item) => item.found);
  if (found.length === 0) return "None looked up.";
  return found
    .map(
      (item) =>
        `- ${item.name} (${item.formula ?? "?"}, ${item.molecularWeight ?? "?"} g/mol, logP ${item.logP ?? "?"}): ` +
        (item.oralRuleBreaks?.length ? `breaks oral-medicine rules of thumb: ${item.oralRuleBreaks.join("; ")}` : "passes the oral-medicine rules of thumb") +
        (item.hazards?.length ? `. Hazards: ${item.hazards.join("; ")}` : "")
    )
    .join("\n");
};

import type { MaterialRecord } from "./lab-runner.js";

/** The mild-steel defaults used by tools/lab-runner/engineering.py when omitted. */
export const STEEL_DEFAULT_YOUNGS_MODULUS_PA = 200e9;
export const STEEL_DEFAULT_YIELD_STRENGTH_PA = 250e6;

export type MaterialLookupInput = {
  material?: MaterialRecord | null;
  error?: string;
};

export type ResolvedEngineeringInputs = {
  /** New inputs object with resolved SI properties (and conduction mirror of heat). */
  inputs: Record<string, unknown>;
  /** Plain-English notes when steel defaults were assumed because no material was named. */
  assumptions: string[];
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/**
 * The blocks this resolver writes `materialUnresolved` into, in the order a
 * report reads them. The key is written here, so the readers of it live here
 * too rather than as a copy in every stage that has to honour it.
 */
export const MATERIAL_SUBSYSTEMS = ["beam", "column", "conduction"] as const;

/** Why this block's material could not be resolved, if it could not be. */
export const materialUnresolvedReason = (block: unknown): string | undefined => {
  if (!isPlainObject(block)) return undefined;
  const reason = block.materialUnresolved;
  return typeof reason === "string" && reason.trim() ? reason.trim() : undefined;
};

/**
 * Every subsystem of this design whose material could not be resolved.
 *
 * A stage that cannot measure a subsystem for this reason reports it as
 * untested. The alternative is what engineering.py does with a block that
 * arrives without properties -- fills in mild steel and answers -- which for a
 * design that named a material is a verdict on a different design.
 */
export const untestedForMaterial = (
  inputs: Record<string, unknown>
): { subsystem: string; reason: string }[] =>
  MATERIAL_SUBSYSTEMS.flatMap((subsystem) => {
    const reason = materialUnresolvedReason(inputs[subsystem]);
    return reason ? [{ subsystem, reason }] : [];
  });

/** How an untested subsystem reads, so every stage says it the same way. */
export const untestedLine = (reason: string): string => `Untested: ${reason}`;

/** Positive finite number parser; treats 0, null, undefined and NaN as absent. */
const posNum = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return undefined;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

const formatMaterialLabel = (materialName: string, record: MaterialRecord | null): string =>
  record?.key && record.key.toLowerCase() !== materialName.toLowerCase()
    ? `${materialName} (${record.key})`
    : materialName;

/**
 * Resolve a proposal's named material (or steel defaults when none is named)
 * into explicit SI keys on `beam`, `column` and `conduction`, without mutating
 * the original proposal.
 *
 * When a material is named but cannot be resolved or lacks a needed property,
 * the affected block gets `materialUnresolved: "<plain reason>"` instead of a
 * steel default, so neither the explorer nor downstream variation/margin sweeps
 * can silently evaluate it as steel.
 */
export const resolveEngineeringInputs = (
  proposal: Record<string, unknown>,
  lookup: MaterialLookupInput = {}
): ResolvedEngineeringInputs => {
  const next: Record<string, unknown> = { ...proposal };
  const assumptions: string[] = [];

  const materialName = typeof proposal.material === "string" ? proposal.material.trim() : "";
  const hasNamedMaterial = materialName.length > 0;
  const record = lookup.material && lookup.material.key ? lookup.material : null;
  const lookupReason =
    lookup.error?.trim() ||
    (hasNamedMaterial && !record ? `no match for "${materialName}" in the materials table` : "");
  /*
   * A lookup that failed is not a table with nothing in it.
   *
   * A caller can hand over properties it already knows (the stronger-material
   * lever knows a modulus and a yield strength) together with the error from
   * asking for the rest. Choosing the message by whether a record is present
   * then said "the materials table has no thermal conductivity for aluminium
   * 6061" about a table that lists it at 167 W/m.K, blaming the data for a
   * service that was down.
   */
  const lookupFailed = Boolean(lookup.error?.trim());
  const unresolvable = !record || lookupFailed;
  const label = formatMaterialLabel(materialName, record);

  const tableE = posNum(record?.youngsModulusPa);
  const tableYield = posNum(record?.yieldStrengthPa);
  const tableK = posNum(record?.thermalConductivityWPerMK);

  if (isPlainObject(proposal.beam)) {
    const beam: Record<string, unknown> = { ...proposal.beam };
    delete beam.materialUnresolved;

    const explicitE = posNum(beam.youngs_modulus_Pa) ?? posNum(beam.youngsModulusPa);
    const explicitYield = posNum(beam.yield_strength_Pa) ?? posNum(beam.yieldStrengthPa);
    let resolvedE = explicitE ?? tableE;
    let resolvedYield = explicitYield ?? tableYield;

    if (hasNamedMaterial) {
      if (resolvedE !== undefined) beam.youngs_modulus_Pa = resolvedE;
      else delete beam.youngs_modulus_Pa;

      if (resolvedYield !== undefined) beam.yield_strength_Pa = resolvedYield;
      else delete beam.yield_strength_Pa;

      if (resolvedE === undefined && resolvedYield === undefined) {
        beam.materialUnresolved = unresolvable
          ? `Material "${materialName}" could not be resolved (${lookupReason}), so the beam was not evaluated.`
          : `The materials table has no Young's modulus or yield strength for ${label}, so the beam was not evaluated.`;
      } else if (resolvedE === undefined) {
        beam.materialUnresolved = unresolvable
          ? `Material "${materialName}" could not be resolved for beam Young's modulus (${lookupReason}).`
          : `The materials table has no Young's modulus for ${label}, so the beam was not evaluated.`;
      } else if (resolvedYield === undefined) {
        beam.materialUnresolved = unresolvable
          ? `Material "${materialName}" could not be resolved for beam yield strength (${lookupReason}), so no safety factor can be computed.`
          : `The materials table has no yield strength for ${label}, so no safety factor can be computed.`;
      }
    } else {
      const assumedE = resolvedE === undefined;
      const assumedYield = resolvedYield === undefined;
      if (assumedE) resolvedE = STEEL_DEFAULT_YOUNGS_MODULUS_PA;
      if (assumedYield) resolvedYield = STEEL_DEFAULT_YIELD_STRENGTH_PA;
      beam.youngs_modulus_Pa = resolvedE;
      beam.yield_strength_Pa = resolvedYield;
      if (assumedE && assumedYield) {
        assumptions.push("no material named — assumed mild steel defaults (200 GPa modulus, 250 MPa yield strength) for beam");
      } else if (assumedE) {
        assumptions.push("no material named — assumed mild steel Young's modulus (200 GPa) for beam");
      } else if (assumedYield) {
        assumptions.push("no material named — assumed mild steel yield strength (250 MPa) for beam");
      }
    }

    next.beam = beam;
  }

  if (isPlainObject(proposal.column)) {
    const column: Record<string, unknown> = { ...proposal.column };
    delete column.materialUnresolved;

    const explicitE = posNum(column.youngs_modulus_Pa) ?? posNum(column.youngsModulusPa);
    let resolvedE = explicitE ?? tableE;

    // Keep stated axial_load_kN (accepting camelCase spelling too); never invent one.
    const statedAxialLoad = posNum(column.axial_load_kN) ?? posNum(column.axialLoadKN);
    if (statedAxialLoad !== undefined) {
      column.axial_load_kN = statedAxialLoad;
    }

    if (hasNamedMaterial) {
      if (resolvedE !== undefined) {
        column.youngs_modulus_Pa = resolvedE;
      } else {
        delete column.youngs_modulus_Pa;
        column.materialUnresolved = unresolvable
          ? `Material "${materialName}" could not be resolved (${lookupReason}), so the column was not evaluated.`
          : `The materials table has no Young's modulus for ${label}, so the column was not evaluated.`;
      }
    } else {
      if (resolvedE === undefined) {
        resolvedE = STEEL_DEFAULT_YOUNGS_MODULUS_PA;
        assumptions.push("no material named — assumed mild steel Young's modulus (200 GPa) for column");
      }
      column.youngs_modulus_Pa = resolvedE;
    }

    next.column = column;
  }

  const existingConduction = isPlainObject(proposal.conduction) ? proposal.conduction : undefined;
  const existingHeat = isPlainObject(proposal.heat) ? proposal.heat : undefined;
  if (existingHeat) {
    /*
     * The stale note goes, as it does on beam, column and conduction: this
     * function answers the question afresh each time it is called, so a reason
     * from a previous answer is not an input to this one.
     */
    const heat: Record<string, unknown> = { ...existingHeat };
    delete heat.materialUnresolved;
    next.heat = heat;
  }
  const conductionSource = existingConduction ?? existingHeat;
  if (conductionSource) {
    const conduction: Record<string, unknown> = { ...conductionSource };
    delete conduction.materialUnresolved;

    const explicitK =
      posNum(conduction.thermal_conductivity_W_per_mK) ?? posNum(conduction.thermalConductivityWPerMK);
    const resolvedK = explicitK ?? tableK;

    if (resolvedK !== undefined) {
      conduction.thermal_conductivity_W_per_mK = resolvedK;
    } else if (hasNamedMaterial) {
      delete conduction.thermal_conductivity_W_per_mK;
      conduction.materialUnresolved = unresolvable
        ? `Material "${materialName}" could not be resolved (${lookupReason}), so the heat path was not evaluated.`
        : `The materials table has no thermal conductivity for ${label}, so the heat path was not evaluated.`;
    }

    next.conduction = conduction;
  }

  return { inputs: next, assumptions };
};

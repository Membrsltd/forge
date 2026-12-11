import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The chemistry domain routes sensor, reagent and test-strip ideas to the
 * materials lab, and a real end-to-end run showed every lookup failing: a
 * colorimetric lead strip asked for cellulose filter paper, a PET backing, a
 * PVA binder, a silica gel matrix and a nitrocellulose membrane, and the table
 * answered "Try: steel, aluminium, titanium, copper, PLA, PETG". The routing
 * was right; the table was built for structural engineering and had none of the
 * porous media a strip is actually made of.
 *
 * These assertions read the Python table directly. They are deliberately about
 * presence and physical ordering rather than exact figures: a datasheet value
 * may legitimately be revised, but polypropylene must never end up denser than
 * water, and porous silica gel must never be denser than solid silica.
 */
describe("materials table coverage", () => {
  const tablePath = resolve(
    __dirname, "..", "..", "..", "..", "tools", "lab-runner", "materials.py"
  );

  const source = (): string => {
    expect(existsSync(tablePath)).toBe(true);
    return readFileSync(tablePath, "utf8");
  };

  /** Pulls one numeric field out of a table entry. */
  const field = (src: string, key: string, name: string): number => {
    const entry = src.match(new RegExp(`"${key}":\\s*\\{[^}]*\\}`));
    expect(entry).not.toBeNull();
    const value = entry![0].match(new RegExp(`"${name}":\\s*([0-9.e+-]+)`));
    expect(value).not.toBeNull();
    return Number(value![1]);
  };

  it("holds every substrate the lead-strip run asked for", () => {
    const src = source();
    for (const key of [
      "cellulose_filter_paper",
      "nitrocellulose_membrane",
      "glass_microfibre_filter",
      "silica_gel",
      "pet_film",
      "pva",
    ]) {
      expect(src).toContain(`"${key}":`);
    }
  });

  it("holds the commodity polymers that were missing entirely", () => {
    const src = source();
    // Three of the most-used plastics in the world. Without them any idea
    // involving a moulded part, a bottle or a pipe fell through to Wikidata.
    for (const key of ["polypropylene", "hdpe", "ldpe", "pvc_rigid"]) {
      expect(src).toContain(`"${key}":`);
    }
  });

  it("reaches substrates by the verbose names an AI actually produces", () => {
    const src = source();
    // The failing run asked for "polyethylene terephthalate (PET) backing" and
    // "polyvinyl alcohol (PVA) binder", not for "pet_film" and "pva".
    expect(src).toMatch(/"polyethylene terephthalate"/);
    expect(src).toMatch(/"polyvinyl alcohol"/);
    expect(src).toMatch(/"lateral flow membrane"/);
    expect(src).toMatch(/"conjugate pad"/);
    expect(src).toMatch(/"mylar"/);
  });

  it("keeps ambiguous bare words off the specialist forms", () => {
    const src = source();
    const gel = src.match(/"silica_gel":\s*\{[^}]*\}/)![0];
    // "silica" alone means solid SiO2 far more often than the porous gel, and
    // the two differ by more than threefold in density. Resolving it to the gel
    // would quietly hand back the wrong number.
    expect(gel).not.toMatch(/"silica"/);
    expect(src).toMatch(/"silicon_dioxide":\s*\{[^}]*"silica"/);

    const paper = src.match(/"cellulose_filter_paper":\s*\{[^}]*\}/)![0];
    // Likewise "paper" should not silently return a laboratory consumable.
    expect(paper).not.toMatch(/"paper",/);
    expect(paper).toMatch(/"filter paper"/);
  });

  it("separates a porous membrane from its solid polymer", () => {
    const src = source();
    // A cast PES membrane is 70-80% void, so it is roughly a quarter the
    // density of the solid polymer. One entry covering both would feed an
    // engineering calculation a figure wrong by 4x. A live run asked for
    // "polyethersulfone membrane" and got nothing, which is what added these.
    const membrane = field(src, "polyethersulfone_membrane", "density");
    const solid = field(src, "polyethersulfone", "density");
    expect(membrane).toBeLessThan(solid / 3);
    expect(solid).toBeGreaterThan(1200);

    // Bare "pes" belongs to the solid polymer, matching how bare "silica"
    // resolves to SiO2 rather than to the gel.
    const membraneEntry = src.match(/"polyethersulfone_membrane":\s*\{[^}]*\}/)![0];
    expect(membraneEntry).not.toMatch(/"pes",/);
    expect(src).toMatch(/"polyethersulfone":\s*\{[^}]*"pes"/);
  });

  it("keeps densities physically ordered", () => {
    const src = source();
    const pp = field(src, "polypropylene", "density");
    const ldpe = field(src, "ldpe", "density");
    const hdpe = field(src, "hdpe", "density");
    const water = field(src, "water", "density");
    // Polyolefins float, and the ordering between them is well established.
    expect(pp).toBeLessThan(ldpe);
    expect(ldpe).toBeLessThan(hdpe);
    expect(hdpe).toBeLessThan(water);

    // A porous mat or powder must be less dense than the solid it is made of.
    expect(field(src, "silica_gel", "density")).toBeLessThan(
      field(src, "silicon_dioxide", "density")
    );
    expect(field(src, "cellulose_filter_paper", "density")).toBeLessThan(
      field(src, "pva", "density")
    );
    expect(field(src, "glass_microfibre_filter", "density")).toBeLessThan(
      field(src, "glass_soda_lime", "density")
    );
  });

  it("gives every new entry a citable source", () => {
    const src = source();
    for (const key of [
      "cellulose_filter_paper",
      "nitrocellulose_membrane",
      "glass_microfibre_filter",
      "silica_gel",
      "pet_film",
      "pva",
      "polypropylene",
      "hdpe",
      "ldpe",
      "pvc_rigid",
      "agarose_hydrogel",
    ]) {
      const entry = src.match(new RegExp(`"${key}":\\s*\\{[^}]*\\}`))![0];
      const sourceField = entry.match(/"source":\s*"([^"]+)"/);
      expect(sourceField).not.toBeNull();
      // A density with no provenance cannot be checked, which makes it
      // indistinguishable from a guess.
      expect(sourceField![1].length).toBeGreaterThan(8);
    }
  });

  it("marks properties that do not apply as zero rather than inventing them", () => {
    const src = source();
    // A loose powder has no meaningful Young's modulus or tensile strength.
    // The table's convention for not-applicable is 0, and guessing a stiffness
    // for silica gel would feed a fabricated number into a real calculation.
    expect(field(src, "silica_gel", "E")).toBe(0);
    expect(field(src, "glass_microfibre_filter", "E")).toBe(0);
    // PVC decomposes instead of melting, so it has no melting point.
    expect(field(src, "pvc_rigid", "Tm")).toBe(0);
    // Paper and nitrocellulose char or deflagrate rather than melting.
    expect(field(src, "cellulose_filter_paper", "Tm")).toBe(0);
    expect(field(src, "nitrocellulose_membrane", "Tm")).toBe(0);
  });

  it("no longer claims a table size it does not have", () => {
    const src = source();
    // The docstring said "~80 common engineering materials" while the table
    // held 39.
    expect(src).not.toMatch(/~80 common engineering materials/);
  });
});

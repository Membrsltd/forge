import {
  fetchChemblBioactivity,
  fetchChemblCandidates,
  fetchChemblTarget,
  fetchClinicalTrials,
  fetchDiseaseTargets,
} from "../labs/biomed.js";

const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });

describe("biomedical APIs", () => {
  it("looks a compound up on ChEMBL and reports measured bioactivities", async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      if (url.includes("/molecule/search.json")) return reply({ molecules: [{ molecule_chembl_id: "CHEMBL521", pref_name: "IBUPROFEN" }] });
      if (url.includes("/activity.json")) {
        return reply({
          activities: [
            { target_pref_name: "Cyclooxygenase-2", standard_type: "IC50", standard_value: "2500", standard_units: "nM", activity_id: 1 },
            { target_pref_name: "Cyclooxygenase-2", standard_type: "IC50", standard_value: "2900", standard_units: "nM", activity_id: 2 },
            { target_pref_name: "Cyclooxygenase-1", standard_type: "IC50", standard_value: "7200", standard_units: "nM", activity_id: 3 },
            { target_pref_name: "", standard_type: "IC50", standard_value: "x", standard_units: "nM", activity_id: 4 },
          ],
        });
      }
      return reply({}, false);
    };
    const result = await fetchChemblBioactivity("ibuprofen", { fetchImpl: fetchImpl as any });
    expect(result).toMatchObject({ chemblId: "CHEMBL521", compoundName: "IBUPROFEN", activityCount: 4 });
    expect(result!.topTargets).toHaveLength(2);
    expect(result!.topTargets[0]).toMatchObject({ target: "Cyclooxygenase-2", measurement: "IC50", value: 2500 });
    expect(urls.every((u) => u.startsWith("https://www.ebi.ac.uk/chembl/"))).toBe(true);
  });

  it("returns null when the compound is unknown instead of throwing", async () => {
    const fetchImpl = async () => reply({ molecules: [] });
    expect(await fetchChemblBioactivity("unobtainium", { fetchImpl: fetchImpl as any })).toBeNull();
  });

  it("queries ClinicalTrials.gov with quoted terms and returns parsed trials", async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      return reply({
        totalCount: 42,
        studies: [
          {
            protocolSection: {
              identificationModule: { nctId: "NCT01234567", briefTitle: "Ibuprofen in migraine" },
              statusModule: { overallStatus: "COMPLETED" },
              designModule: { phases: ["PHASE3"] },
              conditionsModule: { conditions: ["Migraine", "Headache"] },
            },
          },
          { protocolSection: {} },
        ],
      });
    };
    const result = await fetchClinicalTrials(["ibuprofen", "migraine"], { fetchImpl: fetchImpl as any });
    expect(result!.totalCount).toBe(42);
    expect(result!.trials).toHaveLength(1);
    expect(result!.trials[0]).toMatchObject({ nctId: "NCT01234567", phase: "PHASE3", status: "COMPLETED" });
    expect(urls[0]).toContain('%22ibuprofen%22%20AND%20%22migraine%22');
  });

  it("looks a disease up on Open Targets and returns its top targets", async () => {
    const fetchImpl = async (url: string, init?: any) => {
      const body = JSON.parse(init.body);
      if (body.query.includes("search")) {
        return reply({ data: { search: { hits: [{ id: "MONDO_0005277", name: "migraine disorder" }] } } });
      }
      return reply({
        data: {
          disease: {
            name: "migraine disorder",
            associatedTargets: {
              count: 2990,
              rows: [
                { target: { approvedSymbol: "CALCA", approvedName: "calcitonin-related" }, score: 0.82 },
                { target: { approvedSymbol: "SCN1A", approvedName: "sodium channel" }, score: 0.86 },
              ],
            },
          },
        },
      });
    };
    const result = await fetchDiseaseTargets("migraine", { fetchImpl: fetchImpl as any });
    expect(result).toMatchObject({ efoId: "MONDO_0005277", name: "migraine disorder", targetCount: 2990 });
    expect(result!.topTargets.map((target) => target.symbol)).toEqual(["CALCA", "SCN1A"]);
  });

  it("is silent on network failure and returns null", async () => {
    const fetchImpl = async () => { throw new Error("offline"); };
    expect(await fetchChemblBioactivity("x", { fetchImpl: fetchImpl as any })).toBeNull();
    expect(await fetchClinicalTrials(["x"], { fetchImpl: fetchImpl as any })).toBeNull();
    expect(await fetchDiseaseTargets("x", { fetchImpl: fetchImpl as any })).toBeNull();
  });
});

describe("finding molecules that have been measured against a target", () => {
  const activity = (over: Record<string, unknown> = {}) => ({
    molecule_chembl_id: "CHEMBL499069",
    canonical_smiles: "COc1ccc(-c2c(-c3ccc(S(C)(=O)=O)cc3)[nH]c3ccccc23)cc1",
    standard_value: 0.02,
    standard_type: "IC50",
    pchembl_value: 10.7,
    ligand_efficiency: { le: 0.54 },
    assay_description: "In vitro inhibitory activity against human COX-2",
    document_journal: "Eur J Med Chem",
    document_year: 2008,
    document_chembl_id: "CHEMBL1234567",
    ...over,
  });

  it("resolves a gene symbol to the human single-protein target", async () => {
    const fetchImpl = async (url: string) => {
      expect(url).toContain("target/search.json");
      expect(url).toContain("SINGLE%20PROTEIN");
      return reply({ targets: [{ target_chembl_id: "CHEMBL230", pref_name: "Prostaglandin G/H synthase 2" }] });
    };
    const target = await fetchChemblTarget("PTGS2", { fetchImpl: fetchImpl as any });
    expect(target).toEqual({
      targetChemblId: "CHEMBL230",
      name: "Prostaglandin G/H synthase 2",
      url: "https://www.ebi.ac.uk/chembl/target_report_card/CHEMBL230/",
    });
  });

  it("asks for the most potent first, and carries the paper the number came from", async () => {
    let seen = "";
    const fetchImpl = async (url: string) => {
      seen = url;
      return reply({ activities: [activity()] });
    };
    const [candidate] = await fetchChemblCandidates("CHEMBL230", {
      minPchembl: 8,
      fetchImpl: fetchImpl as any,
    });
    // Without the sort the page returned is whichever rows come first, so a
    // bar of 100 nM fills up with 100 nM compounds while nanomolar ones wait.
    expect(seen).toContain("order_by=-pchembl_value");
    expect(seen).toContain("pchembl_value__gte=8");
    expect(candidate?.potencyNm).toBe(0.02);
    expect(candidate?.ligandEfficiency).toBe(0.54);
    expect(candidate?.paper).toEqual({ journal: "Eur J Med Chem", year: 2008, chemblId: "CHEMBL1234567" });
  });

  it("drops a row ChEMBL's own curators flagged, rather than reporting it as a find", async () => {
    const fetchImpl = async () =>
      reply({
        activities: [
          activity({ data_validity_comment: "Potential transcription error", molecule_chembl_id: "CHEMBL999" }),
          activity(),
        ],
      });
    const out = await fetchChemblCandidates("CHEMBL230", { fetchImpl: fetchImpl as any });
    expect(out.map((c) => c.chemblId)).toEqual(["CHEMBL499069"]);
  });

  it("drops a measurement with no structure, which nothing downstream could use", async () => {
    const fetchImpl = async () => reply({ activities: [activity({ canonical_smiles: null })] });
    expect(await fetchChemblCandidates("CHEMBL230", { fetchImpl: fetchImpl as any })).toEqual([]);
  });

  it("returns nothing, rather than throwing, when the service cannot be reached", async () => {
    const fetchImpl = async () => {
      throw new Error("offline");
    };
    expect(await fetchChemblCandidates("CHEMBL230", { fetchImpl: fetchImpl as any })).toEqual([]);
    expect(await fetchChemblTarget("PTGS2", { fetchImpl: fetchImpl as any })).toBeNull();
  });
});

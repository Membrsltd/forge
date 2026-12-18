/**
 * Failure paths in the biomedical data sources (labs/biomed.ts).
 *
 * Each fetcher used to wrap its request in a bare `catch {}` that returned the
 * same value as "nothing found": a dropped connection, an HTTP 503 and a reply
 * that was not JSON all read exactly like a compound with no ChEMBL record. The
 * return values stay as they were; the reason now travels through the
 * fetcher's `onFailure` option as a typed record.
 *
 * Options are passed as a variable, not a literal, so these tests compile
 * against the old fetchers too and fail on their assertions instead.
 */
import { fetchChemblBioactivity, fetchClinicalTrials, fetchDiseaseTargets } from "../labs/biomed.js";

type Failure = { source: string; kind: "network" | "http" | "parse"; status?: number; message: string };
type Reply = { ok: boolean; status: number; json: () => Promise<unknown>; text: () => Promise<string> };

const ok = (body: unknown): Reply => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
const status = (code: number): Reply => ({ ok: false, status: code, json: async () => ({}), text: async () => "" });
const garbled = (): Reply => ({
  ok: true,
  status: 200,
  json: async () => JSON.parse("<html>gateway</html>"),
  text: async () => "<html>gateway</html>",
});

const collect = () => {
  const failures: Failure[] = [];
  return { failures, onFailure: (failure: Failure) => void failures.push(failure) };
};

const netDown = async (): Promise<Reply> => {
  throw new TypeError("fetch failed");
};

const CHEMBL_MOLECULE = { molecules: [{ molecule_chembl_id: "CHEMBL25", pref_name: "ASPIRIN" }] };
const CHEMBL_ACTIVITY = {
  activities: [
    { target_pref_name: "Cyclooxygenase-1", standard_type: "IC50", standard_value: "1.7", standard_units: "uM", activity_id: 1 },
  ],
};
const TRIALS = {
  totalCount: 1,
  studies: [{ protocolSection: { identificationModule: { nctId: "NCT01", briefTitle: "A trial" } } }],
};
const OT_SEARCH = { data: { search: { hits: [{ id: "EFO_1", name: "asthma" }] } } };
const OT_DISEASE = {
  data: { disease: { name: "asthma", associatedTargets: { count: 1, rows: [{ target: { approvedSymbol: "ADRB2", approvedName: "beta-2" }, score: 0.9 }] } } },
};

describe("ChEMBL failure reasons", () => {
  it("reports a network failure on the lookup and still returns null", async () => {
    const sink = collect();
    const options = { fetchImpl: netDown, onFailure: sink.onFailure };
    await expect(fetchChemblBioactivity("aspirin", options)).resolves.toBeNull();
    expect(sink.failures).toEqual([{ source: "ChEMBL", kind: "network", message: "fetch failed" }]);
  });

  it("reports an HTTP error with its status", async () => {
    const sink = collect();
    const options = { fetchImpl: async () => status(503), onFailure: sink.onFailure };
    await expect(fetchChemblBioactivity("aspirin", options)).resolves.toBeNull();
    expect(sink.failures).toEqual([{ source: "ChEMBL", kind: "http", status: 503, message: "HTTP 503" }]);
  });

  it("reports a reply that is not JSON as a parse failure", async () => {
    const sink = collect();
    const options = { fetchImpl: async () => garbled(), onFailure: sink.onFailure };
    await expect(fetchChemblBioactivity("aspirin", options)).resolves.toBeNull();
    expect(sink.failures).toHaveLength(1);
    expect(sink.failures[0]).toMatchObject({ source: "ChEMBL", kind: "parse" });
  });

  it("keeps the compound when only the activity request fails, and says why it has no activities", async () => {
    const sink = collect();
    let call = 0;
    const options = {
      fetchImpl: async () => (++call === 1 ? ok(CHEMBL_MOLECULE) : status(500)),
      onFailure: sink.onFailure,
    };
    const result = await fetchChemblBioactivity("aspirin", options);
    // Same record as before the change: the molecule, with zero activities.
    expect(result).toEqual({
      chemblId: "CHEMBL25",
      compoundName: "ASPIRIN",
      activityCount: 0,
      topTargets: [],
      url: "https://www.ebi.ac.uk/chembl/compound_report_card/CHEMBL25/",
    });
    expect(sink.failures).toEqual([{ source: "ChEMBL", kind: "http", status: 500, message: "HTTP 500" }]);
  });

  it("reports nothing, and returns the same record, when both requests succeed", async () => {
    const sink = collect();
    let call = 0;
    const options = { fetchImpl: async () => (++call === 1 ? ok(CHEMBL_MOLECULE) : ok(CHEMBL_ACTIVITY)), onFailure: sink.onFailure };
    const result = await fetchChemblBioactivity("aspirin", options);
    expect(result?.activityCount).toBe(1);
    expect(result?.topTargets).toEqual([
      { target: "Cyclooxygenase-1", measurement: "IC50", value: 1.7, units: "uM", chemblActivityId: "1" },
    ]);
    expect(sink.failures).toEqual([]);
  });

  it("does not call a stopped request a failure", async () => {
    const sink = collect();
    const controller = new AbortController();
    controller.abort();
    const options = {
      signal: controller.signal,
      fetchImpl: async () => {
        throw Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
      },
      onFailure: sink.onFailure,
    };
    await expect(fetchChemblBioactivity("aspirin", options)).resolves.toBeNull();
    expect(sink.failures).toEqual([]);
  });
});

describe("ClinicalTrials.gov failure reasons", () => {
  it("reports a network failure and still returns null", async () => {
    const sink = collect();
    const options = { fetchImpl: netDown, onFailure: sink.onFailure };
    await expect(fetchClinicalTrials(["aspirin"], options)).resolves.toBeNull();
    expect(sink.failures).toEqual([{ source: "ClinicalTrials.gov", kind: "network", message: "fetch failed" }]);
  });

  it("reports an HTTP error with its status", async () => {
    const sink = collect();
    const options = { fetchImpl: async () => status(429), onFailure: sink.onFailure };
    await expect(fetchClinicalTrials(["aspirin"], options)).resolves.toBeNull();
    expect(sink.failures).toEqual([{ source: "ClinicalTrials.gov", kind: "http", status: 429, message: "HTTP 429" }]);
  });

  it("reports nothing and returns the same summary on success", async () => {
    const sink = collect();
    const options = { fetchImpl: async () => ok(TRIALS), onFailure: sink.onFailure };
    const result = await fetchClinicalTrials(["aspirin"], options);
    expect(result?.totalCount).toBe(1);
    expect(result?.trials.map((trial) => trial.nctId)).toEqual(["NCT01"]);
    expect(sink.failures).toEqual([]);
  });

  it("makes no request, and reports nothing, when there is no usable term", async () => {
    const sink = collect();
    const fetchImpl = jest.fn(netDown);
    await expect(fetchClinicalTrials(["  "], { fetchImpl, onFailure: sink.onFailure } as Parameters<typeof fetchClinicalTrials>[1])).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(sink.failures).toEqual([]);
  });
});

describe("Open Targets failure reasons", () => {
  it("reports a failed disease search", async () => {
    const sink = collect();
    const options = { fetchImpl: async () => status(502), onFailure: sink.onFailure };
    await expect(fetchDiseaseTargets("asthma", options)).resolves.toBeNull();
    expect(sink.failures).toEqual([{ source: "Open Targets", kind: "http", status: 502, message: "HTTP 502" }]);
  });

  it("reports a failed target request after a successful search", async () => {
    const sink = collect();
    let call = 0;
    const options = { fetchImpl: async () => (++call === 1 ? ok(OT_SEARCH) : garbled()), onFailure: sink.onFailure };
    await expect(fetchDiseaseTargets("asthma", options)).resolves.toBeNull();
    expect(sink.failures).toHaveLength(1);
    expect(sink.failures[0]).toMatchObject({ source: "Open Targets", kind: "parse" });
  });

  it("reports nothing and returns the same resolution on success", async () => {
    const sink = collect();
    let call = 0;
    const options = { fetchImpl: async () => (++call === 1 ? ok(OT_SEARCH) : ok(OT_DISEASE)), onFailure: sink.onFailure };
    const result = await fetchDiseaseTargets("asthma", options);
    expect(result).toEqual({
      efoId: "EFO_1",
      name: "asthma",
      topTargets: [{ symbol: "ADRB2", name: "beta-2", score: 0.9 }],
      targetCount: 1,
      url: "https://platform.opentargets.org/disease/EFO_1/associations",
    });
    expect(sink.failures).toEqual([]);
  });

  it("does not call a search with no hits a failure", async () => {
    const sink = collect();
    const options = { fetchImpl: async () => ok({ data: { search: { hits: [] } } }), onFailure: sink.onFailure };
    await expect(fetchDiseaseTargets("asthma", options)).resolves.toBeNull();
    expect(sink.failures).toEqual([]);
  });
});

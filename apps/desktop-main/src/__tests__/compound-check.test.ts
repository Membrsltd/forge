import { checkCompounds, describeCompounds, oralRuleBreaks, tidyCompoundNames } from "../compound-check.js";

const reply = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 404, json: async () => body });

describe("compound checks", () => {
  it("accepts compound names and rejects sentences and junk", () => {
    expect(
      tidyCompoundNames(["Ibuprofen", "ibuprofen", "2-[4-(2-methylpropyl)phenyl]propanoic acid", "x", "see https://evil.example/?q=1", "a/b", 7, "N,N-dimethyltryptamine"])
    ).toEqual(["Ibuprofen", "2-[4-(2-methylpropyl)phenyl]propanoic acid", "N,N-dimethyltryptamine"]);
    expect(tidyCompoundNames("aspirin")).toEqual([]);
    expect(tidyCompoundNames(["a1", "b2", "c3", "d4", "e5", "f6"])).toHaveLength(5);
  });

  it("applies the oral-medicine rules of thumb", () => {
    expect(oralRuleBreaks({ molecularWeight: 206.28, logP: 3.5, hBondDonors: 1, hBondAcceptors: 2, polarSurfaceArea: 37.3, rotatableBonds: 4 })).toEqual([]);
    const big = oralRuleBreaks({ molecularWeight: 1202.6, logP: 7.5, hBondDonors: 5, hBondAcceptors: 12, polarSurfaceArea: 279, rotatableBonds: 15 });
    expect(big).toHaveLength(5);
    expect(oralRuleBreaks({})).toEqual([]);
  });

  it("looks compounds up, reads hazards, and reports the ones it cannot find", async () => {
    const urls: string[] = [];
    const fetchImpl = async (url: string) => {
      urls.push(url);
      if (url.includes("/name/ibuprofen/")) {
        return reply({ PropertyTable: { Properties: [{ CID: 3672, MolecularFormula: "C13H18O2", MolecularWeight: "206.28", XLogP: 3.5, TPSA: 37.3, HBondDonorCount: 1, HBondAcceptorCount: 2, RotatableBondCount: 4 }] } });
      }
      if (url.includes("/compound/3672/")) {
        return reply({
          Record: {
            Section: [
              {
                Information: [
                  {
                    Name: "GHS Hazard Statements",
                    Value: { StringWithMarkup: [{ String: "H302 (100%): Harmful if swallowed [Warning Acute toxicity, oral]" }, { String: "H302: Harmful if swallowed [Warning Acute toxicity, oral]" }, { String: "H319 (72%): Causes serious eye irritation [Warning]" }] },
                  },
                ],
              },
            ],
          },
        });
      }
      return reply({}, false);
    };
    const result = await checkCompounds(["ibuprofen", "unobtainium oxide"], { fetchImpl });
    expect(result[0]).toMatchObject({ name: "ibuprofen", found: true, cid: 3672, molecularWeight: 206.28, oralRuleBreaks: [], hazards: ["H302: Harmful if swallowed", "H319: Causes serious eye irritation"] });
    expect(result[1]).toEqual({ name: "unobtainium oxide", found: false });
    expect(urls.every((url) => url.startsWith("https://pubchem.ncbi.nlm.nih.gov/rest/"))).toBe(true);
    expect(urls[2]).toContain("unobtainium%20oxide");
    expect(describeCompounds(result)).toContain("passes the oral-medicine rules of thumb. Hazards: H302");
    expect(describeCompounds([])).toBe("None looked up.");
  });

  it("survives a network failure", async () => {
    const result = await checkCompounds(["aspirin"], { fetchImpl: async () => { throw new Error("offline"); } });
    expect(result).toEqual([{ name: "aspirin", found: false }]);
  });
});

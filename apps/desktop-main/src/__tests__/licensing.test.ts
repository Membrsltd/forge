import crypto from "node:crypto";
import Database from "better-sqlite3";
import {
  applyMigrationsForTest,
  countRealAnalysesCompleted,
  recordRealAnalysisCompleted,
} from "../db.js";
import { mergeConfigSecrets, redactConfigSecrets } from "../env.js";
import {
  FREE_ANALYSIS_LIMIT,
  LICENSE_PUBLIC_KEY_PEM,
  LICENSE_REQUIRED_TOKEN,
  buildLicenseStatus,
  checkAnalysisAllowed,
  verifyLicenseKey,
  type LicensePayload,
} from "../licensing/index.js";

// Throwaway keypair: tests never use (or have access to) the production private key.
const makeKeypair = () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  return {
    privateKey,
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
};

const basePayload: LicensePayload = {
  v: 1,
  id: "lic_test_001",
  tier: "pro",
  name: "Ada Lovelace",
  email: "ada@example.com",
  issuedAt: "2026-12-08T10:00:00.000Z",
  updatesUntil: "2027-12-08T23:59:59.999Z",
};

const signSegment = (segment: string, privateKey: crypto.KeyObject) =>
  crypto.sign(null, Buffer.from(segment, "utf8"), privateKey).toString("base64url");

const issue = (payload: unknown, privateKey: crypto.KeyObject, prefix = "FAI1") => {
  const segment = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${prefix}.${segment}.${signSegment(segment, privateKey)}`;
};

describe("verifyLicenseKey", () => {
  const vendor = makeKeypair();
  const goodKey = issue(basePayload, vendor.privateKey);

  it("accepts a correctly signed key and returns its payload", () => {
    const result = verifyLicenseKey(goodKey, vendor.publicKeyPem);
    expect(result).toEqual({ ok: true, payload: basePayload, key: goodKey });
  });

  it("accepts personal tier and a null updatesUntil", () => {
    const key = issue({ ...basePayload, tier: "personal", updatesUntil: null }, vendor.privateKey);
    const result = verifyLicenseKey(key, vendor.publicKeyPem);
    expect(result.ok && result.payload.tier).toBe("personal");
    expect(result.ok && result.payload.updatesUntil).toBeNull();
  });

  it("tolerates whitespace and newlines around and inside the key", () => {
    const wrapped = `\n  ${goodKey.slice(0, 20)}\r\n${goodKey.slice(20, 61)} \t${goodKey.slice(61)}\n\n`;
    const result = verifyLicenseKey(wrapped, vendor.publicKeyPem);
    expect(result).toEqual({ ok: true, payload: basePayload, key: goodKey });
  });

  it("rejects a tampered payload", () => {
    const [prefix, , signature] = goodKey.split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...basePayload, name: "Mallory", email: "mallory@example.com" }),
      "utf8"
    ).toString("base64url");
    const result = verifyLicenseKey(`${prefix}.${forged}.${signature}`, vendor.publicKeyPem);
    expect(result).toMatchObject({ ok: false, reason: "bad-signature" });
  });

  it("rejects a tampered signature", () => {
    const [prefix, segment, signature] = goodKey.split(".");
    const flipped = (signature[0] === "A" ? "B" : "A") + signature.slice(1);
    const result = verifyLicenseKey(`${prefix}.${segment}.${flipped}`, vendor.publicKeyPem);
    expect(result).toMatchObject({ ok: false, reason: "bad-signature" });
  });

  it("rejects a key signed by a different private key", () => {
    const other = makeKeypair();
    expect(verifyLicenseKey(goodKey, other.publicKeyPem)).toMatchObject({
      ok: false,
      reason: "bad-signature",
    });
    // ...including against the embedded production key.
    expect(verifyLicenseKey(goodKey, LICENSE_PUBLIC_KEY_PEM)).toMatchObject({
      ok: false,
      reason: "bad-signature",
    });
  });

  it.each([
    ["empty string", ""],
    ["whitespace only", "  \n "],
    ["random text", "not a licence key"],
    ["missing prefix", goodKey.slice("FAI1.".length)],
    ["missing signature", goodKey.split(".").slice(0, 2).join(".")],
    ["truncated signature", goodKey.slice(0, -10)],
    ["extra segment", `${goodKey}.extra`],
    ["illegal characters", goodKey.replace(/\.[^.]+$/, ".!!!!")],
    ["non-string", 42 as unknown as string],
  ])("reports %s as malformed with a readable message", (_label, key) => {
    const result = verifyLicenseKey(key, vendor.publicKeyPem);
    expect(result).toMatchObject({ ok: false, reason: "malformed" });
    if (result.ok === false) {
      expect(result.message.length).toBeGreaterThan(10);
      expect(result.message).not.toMatch(/base64|signature|ed25519|JSON/i);
    }
  });

  it("explains an incomplete key specifically", () => {
    const result = verifyLicenseKey(goodKey.slice(0, -10), vendor.publicKeyPem);
    expect(result.ok === false ? result.message : "").toBe(
      "That key isn't complete — copy the whole key including the FAI1. prefix."
    );
  });

  it("reports unsupported versions (prefix or signed payload version)", () => {
    expect(
      verifyLicenseKey(issue(basePayload, vendor.privateKey, "FAI2"), vendor.publicKeyPem)
    ).toMatchObject({ ok: false, reason: "unsupported-version" });
    expect(
      verifyLicenseKey(issue({ ...basePayload, v: 2 }, vendor.privateKey), vendor.publicKeyPem)
    ).toMatchObject({ ok: false, reason: "unsupported-version" });
  });

  it("rejects a validly signed payload with missing or invalid fields", () => {
    for (const payload of [
      { ...basePayload, tier: "enterprise" },
      { ...basePayload, id: "" },
      { ...basePayload, issuedAt: "yesterday" },
      { v: 1 },
      "just a string",
    ]) {
      expect(
        verifyLicenseKey(issue(payload, vendor.privateKey), vendor.publicKeyPem)
      ).toMatchObject({ ok: false, reason: "malformed" });
    }
  });

  it("never throws, even with an unusable public key", () => {
    expect(verifyLicenseKey(goodKey, "not a pem")).toMatchObject({
      ok: false,
      reason: "bad-signature",
    });
  });
});

describe("free-tier limit", () => {
  const vendor = makeKeypair();
  const goodKey = issue(basePayload, vendor.privateKey);
  const statusFor = (used: number, storedKey?: string) =>
    buildLicenseStatus({
      storedKey,
      publicKeyPem: vendor.publicKeyPem,
      freeAnalysesUsed: used,
      purchaseUrl: "",
    });

  it("allows three free real analyses", () => {
    expect(FREE_ANALYSIS_LIMIT).toBe(3);
  });

  it("reports free status without a licence", () => {
    expect(statusFor(1)).toEqual({
      tier: "free",
      valid: false,
      name: null,
      email: null,
      issuedAt: null,
      updatesUntil: null,
      freeAnalysesUsed: 1,
      freeAnalysesLimit: FREE_ANALYSIS_LIMIT,
      canAnalyze: true,
      purchaseUrl: "",
    });
    expect(statusFor(FREE_ANALYSIS_LIMIT - 1).canAnalyze).toBe(true);
    expect(statusFor(FREE_ANALYSIS_LIMIT).canAnalyze).toBe(false);
    expect(statusFor(FREE_ANALYSIS_LIMIT + 5).canAnalyze).toBe(false);
  });

  it("reports the licence holder and lifts the limit with a valid key", () => {
    const status = statusFor(FREE_ANALYSIS_LIMIT + 10, goodKey);
    expect(status).toMatchObject({
      tier: "pro",
      valid: true,
      name: "Ada Lovelace",
      email: "ada@example.com",
      issuedAt: basePayload.issuedAt,
      updatesUntil: basePayload.updatesUntil,
      canAnalyze: true,
    });
    expect(JSON.stringify(status)).not.toContain(goodKey);
  });

  it("keeps a licence valid after its updatesUntil date has passed", () => {
    const key = issue(
      { ...basePayload, updatesUntil: "2001-01-01T00:00:00.000Z" },
      vendor.privateKey
    );
    expect(statusFor(99, key)).toMatchObject({ valid: true, canAnalyze: true });
  });

  it("falls back to the free tier when the stored key does not verify", () => {
    const other = makeKeypair();
    const status = statusFor(FREE_ANALYSIS_LIMIT, issue(basePayload, other.privateKey));
    expect(status).toMatchObject({ tier: "free", valid: false, canAnalyze: false });
  });

  it("blocks a real analysis at the limit with a LICENSE_REQUIRED message", () => {
    expect(checkAnalysisAllowed({ status: statusFor(2), isMock: false })).toEqual({
      allowed: true,
    });
    const gate = checkAnalysisAllowed({ status: statusFor(3), isMock: false });
    expect(gate.allowed).toBe(false);
    if (gate.allowed === false) {
      expect(gate.message.startsWith(LICENSE_REQUIRED_TOKEN)).toBe(true);
      expect(gate.message).toBe(
        "LICENSE_REQUIRED: You've used your 3 free analyses. Add a licence to keep analysing — your existing reports stay available."
      );
    }
  });

  it("never limits mock/demo analyses", () => {
    expect(checkAnalysisAllowed({ status: statusFor(50), isMock: true })).toEqual({
      allowed: true,
    });
  });

  it("never limits licensed users", () => {
    expect(
      checkAnalysisAllowed({
        status: statusFor(50, goodKey),
        isMock: false,
        realAnalysesInFlight: 4,
      })
    ).toEqual({ allowed: true });
  });

  it("counts running real analyses so the limit cannot be bypassed in parallel", () => {
    expect(
      checkAnalysisAllowed({ status: statusFor(1), isMock: false, realAnalysesInFlight: 1 })
    ).toEqual({ allowed: true });
    const gate = checkAnalysisAllowed({
      status: statusFor(2),
      isMock: false,
      realAnalysesInFlight: 1,
    });
    expect(gate.allowed).toBe(false);
    if (gate.allowed === false) expect(gate.message.startsWith(LICENSE_REQUIRED_TOKEN)).toBe(true);
  });
});

describe("free-tier usage ledger", () => {
  const openDb = () => {
    const db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    applyMigrationsForTest(db);
    return db;
  };

  it("starts at zero and counts each completed job exactly once", () => {
    const db = openDb();
    expect(countRealAnalysesCompleted(db)).toBe(0);
    expect(recordRealAnalysisCompleted(db, "job-1")).toBe(true);
    expect(recordRealAnalysisCompleted(db, "job-1")).toBe(false);
    expect(recordRealAnalysisCompleted(db, "job-2")).toBe(true);
    expect(countRealAnalysesCompleted(db)).toBe(2);
  });

  it("keeps the count when the project and its jobs are deleted", () => {
    const db = openDb();
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)"
    ).run("p1", "Project", now, now);
    db.prepare(
      `INSERT INTO analysis_jobs (id, project_id, status, started_at, ended_at, logs_json, stages_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run("job-1", "p1", "completed", now, now, "[]", "{}");
    recordRealAnalysisCompleted(db, "job-1");
    db.prepare("DELETE FROM projects WHERE id = ?").run("p1");
    expect(db.prepare("SELECT COUNT(*) AS c FROM analysis_jobs").get()).toEqual({ c: 0 });
    expect(countRealAnalysesCompleted(db)).toBe(1);
  });

  it("upgrades an existing v12 database without touching its data", () => {
    const db = openDb();
    db.exec("DROP TABLE analysis_usage");
    db.pragma("user_version = 12");
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)"
    ).run("p1", "Project", now, now);
    applyMigrationsForTest(db);
    expect(countRealAnalysesCompleted(db)).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS c FROM projects").get()).toEqual({ c: 1 });
  });
});

describe("licence key and the renderer config boundary", () => {
  it("never sends the licence key to the renderer and never lets it be overwritten", () => {
    const current = { openaiModel: "gpt-5.4", licenseKey: "FAI1.stored.key" };
    const rendererConfig = redactConfigSecrets(current);
    expect("licenseKey" in rendererConfig).toBe(false);

    expect(mergeConfigSecrets(rendererConfig, current).licenseKey).toBe("FAI1.stored.key");
    expect(
      mergeConfigSecrets({ ...rendererConfig, licenseKey: "FAI1.injected.key" }, current)
        .licenseKey
    ).toBe("FAI1.stored.key");
    expect(
      "licenseKey" in mergeConfigSecrets({ licenseKey: "FAI1.injected.key" }, {})
    ).toBe(false);
  });
});

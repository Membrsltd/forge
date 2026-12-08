// Offline licence-key verification and free-tier rules.
//
// Pure module: node:crypto only, no electron / database imports, so it can be
// unit-tested directly and reused by tooling.
//
// Key format:
//   FAI1.<base64url(JSON payload)>.<base64url(Ed25519 signature over the payload segment string)>
import crypto from "node:crypto";
import { FREE_ANALYSIS_LIMIT, LICENSE_REQUIRED_TOKEN, PURCHASE_URL } from "./constants.js";

export const LICENSE_KEY_PREFIX = "FAI1";

export type LicenseTier = "personal" | "pro";

export type LicensePayload = {
  v: 1;
  id: string;
  tier: LicenseTier;
  name: string;
  email: string;
  issuedAt: string;
  updatesUntil: string | null;
};

export type LicenseFailureReason = "malformed" | "bad-signature" | "unsupported-version";

export type LicenseVerifyResult =
  | { ok: true; payload: LicensePayload; key: string }
  | { ok: false; reason: LicenseFailureReason; message: string };

export type LicenseStatus = {
  tier: "free" | LicenseTier;
  valid: boolean;
  name: string | null;
  email: string | null;
  issuedAt: string | null;
  updatesUntil: string | null;
  freeAnalysesUsed: number;
  freeAnalysesLimit: number;
  canAnalyze: boolean;
  purchaseUrl: string;
};

const MESSAGES = {
  empty: "Paste your licence key first.",
  incomplete:
    "That key isn't complete — copy the whole key including the FAI1. prefix.",
  notAKey:
    "That doesn't look like a FeasibilityAI licence key. Keys start with FAI1. — copy it exactly as it appears in your purchase email.",
  badSignature:
    "That key isn't valid. It may have been mistyped or altered — copy it again from your purchase email.",
  unsupported:
    "That key was made for a newer version of FeasibilityAI. Update the app, then try again.",
} as const;

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const ED25519_SIGNATURE_BYTES = 64;

const failure = (reason: LicenseFailureReason, message: string): LicenseVerifyResult => ({
  ok: false,
  reason,
  message,
});

/** Removes whitespace/newlines (and wrapping quotes) that email clients add when a key is pasted. */
export const normalizeLicenseKey = (key: unknown): string =>
  typeof key === "string"
    ? key.replace(/[\s​-‍﻿]+/g, "").replace(/^["'`<]+|["'`>]+$/g, "")
    : "";

const isIsoDate = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && !Number.isNaN(Date.parse(value));

const parsePayload = (payloadSegment: string): LicensePayload | "unsupported" | null => {
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(payloadSegment, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.v !== 1) return typeof record.v === "number" ? "unsupported" : null;
  if (
    typeof record.id !== "string" ||
    !record.id ||
    (record.tier !== "personal" && record.tier !== "pro") ||
    typeof record.name !== "string" ||
    typeof record.email !== "string" ||
    !isIsoDate(record.issuedAt) ||
    !(record.updatesUntil === null || isIsoDate(record.updatesUntil))
  ) {
    return null;
  }
  return {
    v: 1,
    id: record.id,
    tier: record.tier,
    name: record.name,
    email: record.email,
    issuedAt: record.issuedAt as string,
    updatesUntil: record.updatesUntil as string | null,
  };
};

/**
 * Verifies a licence key against an Ed25519 public key (SPKI PEM). Never throws.
 * The signature is checked before any payload field is trusted.
 */
export const verifyLicenseKey = (key: unknown, publicKeyPem: string): LicenseVerifyResult => {
  const normalized = normalizeLicenseKey(key);
  if (!normalized) return failure("malformed", MESSAGES.empty);

  const parts = normalized.split(".");
  const prefix = parts[0];
  if (prefix !== LICENSE_KEY_PREFIX) {
    if (/^FAI\d+$/.test(prefix)) return failure("unsupported-version", MESSAGES.unsupported);
    // A key pasted without its "FAI1." prefix still has the two dotted segments.
    return failure(
      "malformed",
      parts.length === 2 && parts.every((part) => BASE64URL.test(part))
        ? MESSAGES.incomplete
        : MESSAGES.notAKey
    );
  }
  if (parts.length !== 3) return failure("malformed", MESSAGES.incomplete);

  const [, payloadSegment, signatureSegment] = parts;
  if (!payloadSegment || !signatureSegment) return failure("malformed", MESSAGES.incomplete);
  if (!BASE64URL.test(payloadSegment) || !BASE64URL.test(signatureSegment)) {
    return failure("malformed", MESSAGES.badSignature);
  }
  const signature = Buffer.from(signatureSegment, "base64url");
  if (signature.length < ED25519_SIGNATURE_BYTES) {
    return failure("malformed", MESSAGES.incomplete);
  }
  if (signature.length > ED25519_SIGNATURE_BYTES) {
    return failure("malformed", MESSAGES.badSignature);
  }

  let signatureOk = false;
  try {
    signatureOk = crypto.verify(
      null,
      Buffer.from(payloadSegment, "utf8"),
      crypto.createPublicKey(publicKeyPem),
      signature
    );
  } catch {
    signatureOk = false;
  }
  if (!signatureOk) return failure("bad-signature", MESSAGES.badSignature);

  const payload = parsePayload(payloadSegment);
  if (payload === "unsupported") return failure("unsupported-version", MESSAGES.unsupported);
  if (!payload) return failure("malformed", MESSAGES.badSignature);

  return { ok: true, payload, key: normalized };
};

const sanitizeCount = (value: number) =>
  Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

/**
 * Builds the renderer-facing status. The raw key is never included.
 * `updatesUntil` is informational (update entitlement); a licence never expires
 * and nothing here ever restricts access to existing reports.
 */
export const buildLicenseStatus = (input: {
  storedKey?: string | null;
  publicKeyPem: string;
  freeAnalysesUsed: number;
  freeAnalysesLimit?: number;
  purchaseUrl?: string;
}): LicenseStatus => {
  const freeAnalysesLimit = input.freeAnalysesLimit ?? FREE_ANALYSIS_LIMIT;
  const freeAnalysesUsed = sanitizeCount(input.freeAnalysesUsed);
  const purchaseUrl = input.purchaseUrl ?? PURCHASE_URL;
  const result = input.storedKey ? verifyLicenseKey(input.storedKey, input.publicKeyPem) : null;

  if (result?.ok) {
    return {
      tier: result.payload.tier,
      valid: true,
      name: result.payload.name,
      email: result.payload.email,
      issuedAt: result.payload.issuedAt,
      updatesUntil: result.payload.updatesUntil,
      freeAnalysesUsed,
      freeAnalysesLimit,
      canAnalyze: true,
      purchaseUrl,
    };
  }
  return {
    tier: "free",
    valid: false,
    name: null,
    email: null,
    issuedAt: null,
    updatesUntil: null,
    freeAnalysesUsed,
    freeAnalysesLimit,
    canAnalyze: freeAnalysesUsed < freeAnalysesLimit,
    purchaseUrl,
  };
};

export type AnalysisGate = { allowed: true } | { allowed: false; message: string };

/**
 * Decides whether an analysis may start.
 * - Mock/demo runs are never limited.
 * - A valid licence removes the limit.
 * - Otherwise completed real analyses plus real analyses still running must stay
 *   under the free limit (so the limit cannot be bypassed by starting several at once).
 */
export const checkAnalysisAllowed = (input: {
  status: Pick<LicenseStatus, "valid" | "freeAnalysesUsed" | "freeAnalysesLimit">;
  isMock: boolean;
  realAnalysesInFlight?: number;
}): AnalysisGate => {
  if (input.isMock || input.status.valid) return { allowed: true };
  const limit = input.status.freeAnalysesLimit;
  const used = sanitizeCount(input.status.freeAnalysesUsed);
  const plural = limit === 1 ? "analysis" : "analyses";
  if (used >= limit) {
    return {
      allowed: false,
      message: `${LICENSE_REQUIRED_TOKEN} You've used your ${limit} free ${plural}. Add a licence to keep analysing — your existing reports stay available.`,
    };
  }
  if (used + sanitizeCount(input.realAnalysesInFlight ?? 0) >= limit) {
    return {
      allowed: false,
      message: `${LICENSE_REQUIRED_TOKEN} Your last free analysis is already running. Wait for it to finish, or add a licence to run more at once — your existing reports stay available.`,
    };
  }
  return { allowed: true };
};

export const isLicenseRequiredError = (error: unknown): boolean =>
  error instanceof Error && error.message.startsWith(LICENSE_REQUIRED_TOKEN);

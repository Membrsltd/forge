#!/usr/bin/env node
// Vendor-side licence tooling for FeasibilityAI. Plain Node, no dependencies.
//
//   node scripts/license.mjs keygen
//   node scripts/license.mjs pubkey
//   node scripts/license.mjs issue --tier pro --name "Ada Lovelace" --email ada@example.com [--updates-until 2027-12-08]
//   node scripts/license.mjs verify <key>
//
// Key format (must match apps/desktop-main/src/licensing/license.ts):
//   FAI1.<base64url(JSON payload)>.<base64url(Ed25519 signature over the payload segment string)>
//
// The private key lives OUTSIDE the repository, in
//   ~/.config/feasibilityai-vendor/license-private.pem   (mode 0600)
// Never copy it into the repo, a build, or a support email. Back it up somewhere
// safe: if it is lost, no new licences can be issued for shipped builds.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KEY_PREFIX = "FAI1";
const TIERS = ["personal", "pro"];
const VENDOR_DIR = path.join(os.homedir(), ".config", "feasibilityai-vendor");
const PRIVATE_KEY_PATH = path.join(VENDOR_DIR, "license-private.pem");
const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLIC_KEY_SOURCE = path.join(
  REPO_ROOT,
  "apps",
  "desktop-main",
  "src",
  "licensing",
  "publicKey.ts"
);

const fail = (message) => {
  console.error(`error: ${message}`);
  process.exit(1);
};

const isInside = (root, candidate) => {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

const parseFlags = (args) => {
  const flags = {};
  const positional = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith("--")) {
      const name = arg.slice(2);
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) fail(`--${name} needs a value`);
      flags[name] = value;
      index += 1;
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
};

const loadPrivateKey = () => {
  if (!fs.existsSync(PRIVATE_KEY_PATH)) {
    fail(`no private key at ${PRIVATE_KEY_PATH}. Run: node scripts/license.mjs keygen`);
  }
  return crypto.createPrivateKey(fs.readFileSync(PRIVATE_KEY_PATH, "utf8"));
};

const publicPemOf = (privateKey) =>
  crypto.createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString();

const embeddedPublicKeyPem = () => {
  if (!fs.existsSync(PUBLIC_KEY_SOURCE)) return null;
  const source = fs.readFileSync(PUBLIC_KEY_SOURCE, "utf8");
  const match = source.match(/-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/);
  return match ? `${match[0]}\n` : null;
};

const keygen = () => {
  if (isInside(REPO_ROOT, PRIVATE_KEY_PATH)) {
    fail("refusing to write the private key inside the repository.");
  }
  if (fs.existsSync(PRIVATE_KEY_PATH)) {
    fail(
      `a private key already exists at ${PRIVATE_KEY_PATH}. Refusing to overwrite it — ` +
        "replacing it would invalidate every licence already issued. " +
        "Use `pubkey` to print its public key."
    );
  }
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  fs.mkdirSync(VENDOR_DIR, { recursive: true, mode: 0o700 });
  // "wx" fails if the file appeared in the meantime, so an existing key is never clobbered.
  fs.writeFileSync(PRIVATE_KEY_PATH, privateKey.export({ type: "pkcs8", format: "pem" }), {
    mode: 0o600,
    flag: "wx",
  });
  fs.chmodSync(PRIVATE_KEY_PATH, 0o600);
  console.error(`Private key written to ${PRIVATE_KEY_PATH} (mode 0600). Back it up; never commit it.`);
  console.error("Public key (embed in apps/desktop-main/src/licensing/publicKey.ts):");
  process.stdout.write(publicKey.export({ type: "spki", format: "pem" }).toString());
};

const pubkey = () => {
  process.stdout.write(publicPemOf(loadPrivateKey()));
};

const parseUpdatesUntil = (value) => {
  if (value === undefined) return null;
  const text = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text)
    ? new Date(`${text}T23:59:59.999Z`)
    : new Date(text);
  if (Number.isNaN(date.getTime())) {
    fail(`--updates-until "${value}" is not a date (use YYYY-MM-DD).`);
  }
  return date.toISOString();
};

const issue = (args) => {
  const { flags } = parseFlags(args);
  const tier = flags.tier;
  const name = (flags.name ?? "").trim();
  const email = (flags.email ?? "").trim();
  if (!TIERS.includes(tier)) fail(`--tier must be one of: ${TIERS.join(", ")}`);
  if (!name) fail("--name is required");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("--email must be an email address");

  const privateKey = loadPrivateKey();
  const payload = {
    v: 1,
    id: crypto.randomUUID(),
    tier,
    name,
    email,
    issuedAt: new Date().toISOString(),
    updatesUntil: parseUpdatesUntil(flags["updates-until"]),
  };
  const payloadSegment = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = crypto.sign(null, Buffer.from(payloadSegment, "utf8"), privateKey);
  const key = `${KEY_PREFIX}.${payloadSegment}.${signature.toString("base64url")}`;

  const embedded = embeddedPublicKeyPem();
  if (embedded && embedded.trim() !== publicPemOf(privateKey).trim()) {
    console.error(
      "warning: the public key embedded in publicKey.ts does not match this private key — " +
        "the app will reject this licence."
    );
  }
  console.error(`Issued ${tier} licence ${payload.id} for ${name} <${email}>`);
  console.log(key);
};

const verify = (args) => {
  const { flags, positional } = parseFlags(args);
  const key = positional.join("").replace(/\s+/g, "");
  if (!key) fail("usage: license.mjs verify <key> [--public-key <pem file>]");
  const pem = flags["public-key"]
    ? fs.readFileSync(flags["public-key"], "utf8")
    : embeddedPublicKeyPem();
  if (!pem) fail(`could not read the embedded public key from ${PUBLIC_KEY_SOURCE}`);

  const parts = key.split(".");
  if (parts.length !== 3 || parts[0] !== KEY_PREFIX) fail("INVALID: malformed key");
  const [, payloadSegment, signatureSegment] = parts;
  const base64url = /^[A-Za-z0-9_-]+$/;
  if (!base64url.test(payloadSegment) || !base64url.test(signatureSegment)) {
    fail("INVALID: malformed key");
  }
  const ok = crypto.verify(
    null,
    Buffer.from(payloadSegment, "utf8"),
    crypto.createPublicKey(pem),
    Buffer.from(signatureSegment, "base64url")
  );
  if (!ok) fail("INVALID: bad signature");
  console.log("VALID");
  console.log(JSON.stringify(JSON.parse(Buffer.from(payloadSegment, "base64url").toString("utf8")), null, 2));
};

const [command, ...rest] = process.argv.slice(2);
switch (command) {
  case "keygen":
    keygen();
    break;
  case "pubkey":
    pubkey();
    break;
  case "issue":
    issue(rest);
    break;
  case "verify":
    verify(rest);
    break;
  default:
    console.error(
      [
        "usage:",
        "  node scripts/license.mjs keygen",
        "  node scripts/license.mjs pubkey",
        '  node scripts/license.mjs issue --tier personal|pro --name "..." --email ... [--updates-until YYYY-MM-DD]',
        "  node scripts/license.mjs verify <key> [--public-key <pem file>]",
      ].join("\n")
    );
    process.exit(command ? 1 : 0);
}

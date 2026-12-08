// Production Ed25519 public key used to verify licence keys offline.
//
// The matching private key is held by the vendor only, outside this repository
// (~/.config/feasibilityai-vendor/license-private.pem — see scripts/license.mjs).
// Replacing this constant invalidates every licence issued with the old key.
export const LICENSE_PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA/gQ6sVoBpgkSnx/inG6XYAtWR+u/PNeNaBERV7RzM3M=
-----END PUBLIC KEY-----
`;

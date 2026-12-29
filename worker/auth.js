
// Cloudflare Workers WebCrypto PBKDF2 supports up to 100,000 iterations in production.
// verifyPassword() still accepts 100,000..1,000,000 so legacy local hashes remain valid.
const ITERATIONS = 100000;
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const MAX_PASSWORD_LENGTH = 128;

function toBase64Url(bytes) {
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(value) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  ) {
    throw new Error("Invalid encoded value.");
  }

  const base64 = value
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  const binary = atob(padded);

  const bytes = Uint8Array.from(
    binary,
    (char) => char.charCodeAt(0)
  );

  // Reject non-canonical Base64 URL encodings.
  if (toBase64Url(bytes) !== value) {
    throw new Error("Invalid encoded value.");
  }

  return bytes;
}

function constantTimeEqual(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) {
    return false;
  }

  if (a.length !== b.length) {
    return false;
  }

  let difference = 0;

  for (let i = 0; i < a.length; i += 1) {
    difference |= a[i] ^ b[i];
  }

  return difference === 0;
}

export async function hashPassword(password) {
  if (
    typeof password !== "string" ||
    password.length < 8 ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    throw new Error("Password must contain between 8 and 128 characters.");
  }

  const salt = crypto.getRandomValues(
    new Uint8Array(SALT_LENGTH)
  );

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: ITERATIONS,
      hash: "SHA-256",
    },
    key,
    KEY_LENGTH * 8
  );

  return [
    "pbkdf2-sha256",
    ITERATIONS,
    toBase64Url(salt),
    toBase64Url(new Uint8Array(derivedBits)),
  ].join("$");
}

export async function verifyPassword(password, storedHash) {
  if (
    typeof password !== "string" ||
    password.length > MAX_PASSWORD_LENGTH ||
    typeof storedHash !== "string"
  ) {
    return false;
  }

  const parts = storedHash.split("$");

  if (
    parts.length !== 4 ||
    parts[0] !== "pbkdf2-sha256"
  ) {
    return false;
  }

  const iterations = Number(parts[1]);

  if (
    !Number.isInteger(iterations) ||
    iterations < 100000 ||
    iterations > 1000000
  ) {
    return false;
  }

  try {
    const salt = fromBase64Url(parts[2]);
    const expectedHash = fromBase64Url(parts[3]);

    if (
      salt.length !== SALT_LENGTH ||
      expectedHash.length !== KEY_LENGTH
    ) {
      return false;
    }

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"]
    );

    const actualBits = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt,
        iterations,
        hash: "SHA-256",
      },
      key,
      KEY_LENGTH * 8
    );

    const actualHash = new Uint8Array(actualBits);

    return constantTimeEqual(actualHash, expectedHash);
  } catch {
    return false;
  }
}

export function createSessionToken() {
  return toBase64Url(
    crypto.getRandomValues(new Uint8Array(32))
  );
}

export async function hashSessionToken(token) {
  if (
    typeof token !== "string" ||
    token.length !== 43 ||
    !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) {
    throw new Error("Invalid session token.");
  }

  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token)
  );

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

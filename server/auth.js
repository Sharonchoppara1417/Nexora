
const {
  randomBytes,
  pbkdf2,
  createHash,
  timingSafeEqual,
} = require("node:crypto");

const { promisify } = require("node:util");

const pbkdf2Async = promisify(pbkdf2);

const ITERATIONS = 600000;
const KEY_LENGTH = 32;
const DIGEST = "sha256";
const SALT_LENGTH = 16;

// Generate a secure password hash.
async function hashPassword(password) {
  if (typeof password !== "string" || password.length < 8) {
    throw new Error("Password must contain at least 8 characters.");
  }

  const salt = randomBytes(SALT_LENGTH);

  const derivedKey = await pbkdf2Async(
    password,
    salt,
    ITERATIONS,
    KEY_LENGTH,
    DIGEST
  );

  return [
    "pbkdf2-sha256",
    ITERATIONS,
    salt.toString("base64url"),
    derivedKey.toString("base64url"),
  ].join("$");
}

// Verify a password against its stored hash.
async function verifyPassword(password, storedHash) {
  if (
    typeof password !== "string" ||
    typeof storedHash !== "string"
  ) {
    return false;
  }

  const parts = storedHash.split("$");

  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") {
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
    const salt = Buffer.from(parts[2], "base64url");
    const expectedHash = Buffer.from(parts[3], "base64url");

    if (
      salt.length !== SALT_LENGTH ||
      expectedHash.length !== KEY_LENGTH
    ) {
      return false;
    }

    const actualHash = await pbkdf2Async(
      password,
      salt,
      iterations,
      KEY_LENGTH,
      DIGEST
    );

    return timingSafeEqual(actualHash, expectedHash);
  } catch {
    return false;
  }
}

// Generate an unpredictable session token.
// Store only its hash in the database.
function createSessionToken() {
  return randomBytes(32).toString("base64url");
}

// Hash a session token before database storage or lookup.
function hashSessionToken(token) {
  if (typeof token !== "string" || token.length !== 43) {
    throw new Error("Invalid session token.");
  }

  return createHash("sha256")
    .update(token, "utf8")
    .digest("hex");
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSessionToken,
  hashSessionToken,
};

export const DEFAULT_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB
export const ATTACHMENT_ENTITY_TYPES = new Set(["note", "project", "task"]);

export const ALLOWED_ATTACHMENT_TYPES = {
  "application/pdf": { ext: "pdf", label: "PDF" },
  "image/png": { ext: "png", label: "PNG" },
  "image/jpeg": { ext: "jpg", label: "JPEG" },
  "image/webp": { ext: "webp", label: "WEBP" },
  "image/gif": { ext: "gif", label: "GIF" },
};

export function resolveMaxAttachmentBytes(env = {}) {
  const raw = Number(env.MAX_ATTACHMENT_BYTES);
  if (Number.isFinite(raw) && raw >= 1024 && raw <= 50 * 1024 * 1024) {
    return Math.floor(raw);
  }
  return DEFAULT_MAX_ATTACHMENT_BYTES;
}

export function sanitizeFileName(rawName) {
  const leaf = String(rawName || "attachment")
    .split(/[/\\]/)
    .pop();
  const stripped = Array.from(leaf, (char) => {
    const code = char.charCodeAt(0);
    if (code < 32 || code === 127 || '<>:"|?*'.includes(char)) {
      return "_";
    }
    return char;
  })
    .join("")
    .trim();
  const safe = stripped || "attachment";
  return safe.length > 180 ? safe.slice(0, 180) : safe;
}

export function buildStorageKey(userId, entityType, entityId, contentType) {
  const meta = ALLOWED_ATTACHMENT_TYPES[contentType];
  if (!meta) {
    throw new Error("Unsupported content type.");
  }
  return `users/${userId}/${entityType}/${entityId}/${crypto.randomUUID()}.${meta.ext}`;
}

export function matchesMagicBytes(bytes, contentType) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4) {
    return false;
  }

  switch (contentType) {
    case "application/pdf":
      // %PDF-
      return (
        bytes.length >= 5 &&
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46 &&
        bytes[4] === 0x2d
      );
    case "image/png":
      // 89 50 4E 47 0D 0A 1A 0A
      return (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    case "image/jpeg":
      // FF D8 FF
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/gif":
      // GIF87a or GIF89a
      return (
        bytes.length >= 6 &&
        bytes[0] === 0x47 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x38 &&
        (bytes[4] === 0x37 || bytes[4] === 0x39) &&
        bytes[5] === 0x61
      );
    case "image/webp":
      // RIFF....WEBP
      return (
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      );
    default:
      return false;
  }
}

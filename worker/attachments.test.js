import assert from "node:assert/strict";
import test from "node:test";
import {
  buildStorageKey,
  matchesMagicBytes,
  resolveMaxAttachmentBytes,
  sanitizeFileName,
} from "./attachments.js";

test("sanitizeFileName strips path traversal and unsafe characters", () => {
  assert.equal(sanitizeFileName("../../etc/passwd"), "passwd");
  assert.equal(sanitizeFileName("C:\\fakepath\\my<report>.pdf"), "my_report_.pdf");
  assert.equal(sanitizeFileName(""), "attachment");
});

test("buildStorageKey generates user-scoped UUID keys", () => {
  const key = buildStorageKey(42, "note", 7, "application/pdf");
  assert.match(key, /^users\/42\/note\/7\/[0-9a-f-]+\.pdf$/);
});

test("matchesMagicBytes validates PDF, PNG, JPEG, GIF, and WEBP headers", () => {
  assert.equal(matchesMagicBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), "application/pdf"), true);
  assert.equal(matchesMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png"), true);
  assert.equal(matchesMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg"), true);
  assert.equal(matchesMagicBytes(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), "image/gif"), true);
  assert.equal(matchesMagicBytes(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]), "image/webp"), true);

  // Spoofed executable bytes claiming to be PNG
  assert.equal(matchesMagicBytes(new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]), "image/png"), false);
});

test("resolveMaxAttachmentBytes uses configured env limit within bounds", () => {
  assert.equal(resolveMaxAttachmentBytes({}), 5 * 1024 * 1024);
  assert.equal(resolveMaxAttachmentBytes({ MAX_ATTACHMENT_BYTES: "2048" }), 2048);
  assert.equal(resolveMaxAttachmentBytes({ MAX_ATTACHMENT_BYTES: "invalid" }), 5 * 1024 * 1024);
});

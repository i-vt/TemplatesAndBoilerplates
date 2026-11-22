// Purpose: verify input sanitization helpers.

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  sanitizeRoomId,
  sanitizeFilename,
  sanitizeDisplayName,
  formatBytes,
  randomId,
} = require("../../src/sanitize");

test("room ids accept normal codes", () => {
  assert.equal(sanitizeRoomId("demo-room_1"), "demo-room_1");
  assert.equal(sanitizeRoomId("ABC"), "abc");
  assert.equal(sanitizeRoomId("a".repeat(32)), "a".repeat(32));
});

test("room ids reject unsafe values", () => {
  assert.equal(sanitizeRoomId("../etc"), null);
  assert.equal(sanitizeRoomId(".."), null);
  assert.equal(sanitizeRoomId("room with spaces"), null);
  assert.equal(sanitizeRoomId("a".repeat(33)), null);
  assert.equal(sanitizeRoomId(""), null);
  assert.equal(sanitizeRoomId(null), null);
  assert.equal(sanitizeRoomId("<script>"), null);
});

test("filenames lose path segments and control characters", () => {
  assert.equal(sanitizeFilename("../../etc/passwd"), "passwd");
  assert.equal(sanitizeFilename("..\\..\\evil.exe"), "evil.exe");
  assert.equal(sanitizeFilename("report<script>.pdf"), "reportscript.pdf");
  assert.equal(sanitizeFilename("notes: 2024?.txt"), "notes 2024.txt");
});

test("filenames fall back when empty", () => {
  assert.equal(sanitizeFilename(""), "file");
  assert.equal(sanitizeFilename("..."), "file");
});

test("filenames are cut to 100 characters", () => {
  const long = "x".repeat(150) + ".txt";
  assert.equal(sanitizeFilename(long).length, 100);
});

test("display names are trimmed and limited to 32 characters", () => {
  assert.equal(sanitizeDisplayName("  Ada   Lovelace  "), "Ada Lovelace");
  assert.equal(sanitizeDisplayName("x".repeat(40)), "x".repeat(32));
  assert.equal(sanitizeDisplayName(""), "");
});

test("formatBytes covers bytes, kilobytes, and megabytes", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB");
});

test("randomId returns unique hex strings", () => {
  const a = randomId();
  const b = randomId();
  assert.notEqual(a, b);
  assert.match(a, /^[a-f0-9]{24}$/);
});

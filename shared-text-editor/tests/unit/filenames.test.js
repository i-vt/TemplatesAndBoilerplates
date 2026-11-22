// Purpose: verify the upload file name builder.

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildUploadFilename,
  formatUserTimestamp,
  isValidTimeZone,
  FALLBACK_TIME_ZONE,
} = require("../../src/filenames");

const SAMPLE = new Date("2026-11-18T05:30:22.123Z");

test("isValidTimeZone accepts IANA names and rejects junk", () => {
  assert.equal(isValidTimeZone("UTC"), true);
  assert.equal(isValidTimeZone("Europe/Paris"), true);
  assert.equal(isValidTimeZone("not a zone"), false);
  assert.equal(isValidTimeZone("../etc/passwd"), false);
  assert.equal(isValidTimeZone(""), false);
  assert.equal(isValidTimeZone(42), false);
  assert.equal(isValidTimeZone("x".repeat(65)), false);
});

test("formatUserTimestamp builds YYYY_MM_DD-HHMMSS-msmsmsTZ in the given zone", () => {
  assert.equal(formatUserTimestamp(SAMPLE, "UTC"), "2026_11_18-053022-123UTC");
  assert.equal(formatUserTimestamp(SAMPLE, "Asia/Tokyo"), "2026_11_18-143022-123GMTp9");
  assert.equal(formatUserTimestamp(SAMPLE, "America/New_York"), "2026_11_18-003022-123EST");
});

test("milliseconds are padded to three digits", () => {
  assert.equal(formatUserTimestamp(new Date("2026-11-18T05:30:22.005Z"), "UTC"), "2026_11_18-053022-005UTC");
});

test("an invalid time zone falls back to UTC", () => {
  const built = buildUploadFilename("hello.txt", SAMPLE, "not a zone");
  assert.equal(built.name, "2026_11_18-053022-123UTC_hello.txt");
  assert.equal(built.id, built.name);
});

test("the name part is truncated and the extension stays whole", () => {
  const longBase = "a".repeat(80);
  const built = buildUploadFilename(`${longBase}.markdown`, SAMPLE, "UTC");
  assert.equal(built.name, `2026_11_18-053022-123UTC_${"a".repeat(50)}.markdown`);
});

test("a custom truncate length is honored", () => {
  const built = buildUploadFilename("abcdefghij.pdf", SAMPLE, "UTC", { truncateLength: 4 });
  assert.equal(built.name, "2026_11_18-053022-123UTC_abcd.pdf");
});

test("files without an extension keep no trailing dot", () => {
  const built = buildUploadFilename("README", SAMPLE, "UTC");
  assert.equal(built.name, "2026_11_18-053022-123UTC_README");
});

test("dotfiles are treated as names without an extension", () => {
  const built = buildUploadFilename(".gitignore", SAMPLE, "UTC");
  assert.equal(built.name, "2026_11_18-053022-123UTC_.gitignore");
});

test("only the last extension is kept and it is not truncated", () => {
  const built = buildUploadFilename("archive.tar.gz", SAMPLE, "UTC");
  assert.equal(built.name, "2026_11_18-053022-123UTC_archive.tar.gz");
  const longBuilt = buildUploadFilename(`${"b".repeat(60)}.tar.gz`, SAMPLE, "UTC");
  assert.equal(longBuilt.name, `2026_11_18-053022-123UTC_${"b".repeat(50)}.gz`);
});

test("unsafe characters and path segments are stripped", () => {
  const built = buildUploadFilename("../../etc/passwd", SAMPLE, "UTC");
  assert.equal(built.name, "2026_11_18-053022-123UTC_passwd");
});

test("dots-only names fall back to a safe name", () => {
  const built = buildUploadFilename("...", SAMPLE, "UTC");
  assert.equal(built.name, `2026_11_18-053022-123UTC_file`);
});

test("when the stamp is off the id stays unique and the name stays plain", () => {
  const first = buildUploadFilename("hello.txt", SAMPLE, "UTC", { timestampEnabled: false });
  const second = buildUploadFilename("hello.txt", SAMPLE, "UTC", { timestampEnabled: false });
  assert.equal(first.name, "hello.txt");
  assert.match(first.id, /^[0-9]+-[0-9a-f]{8}-hello\.txt$/);
  assert.notEqual(first.id, second.id);
});

test("an empty truncate length falls back to 50", () => {
  const built = buildUploadFilename(`${"c".repeat(60)}.txt`, SAMPLE, "UTC", { truncateLength: 0 });
  assert.equal(built.name, `2026_11_18-053022-123UTC_${"c".repeat(50)}.txt`);
});

test("the fallback time zone constant is UTC", () => {
  assert.equal(FALLBACK_TIME_ZONE, "UTC");
});

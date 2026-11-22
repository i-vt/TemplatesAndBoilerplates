// Purpose: verify local avatar generation and file caching.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { generateAvatarSvg, ensureAvatarFile, avatarFileFor } = require("../../src/avatars");
const { makeTempRoot } = require("../helpers");

const SEED = "12345678-1234-1234-1234-123456789012";

test("generated avatars are deterministic and vary by seed", () => {
  const a1 = generateAvatarSvg("seed-a");
  const a2 = generateAvatarSvg("seed-a");
  const b = generateAvatarSvg("seed-b");
  assert.equal(a1, a2);
  assert.notEqual(a1, b);
  assert.ok(a1.includes("<svg"));
  assert.ok(a1.includes("hsl("));
});

test("avatarFileFor only accepts UUID shaped ids", () => {
  const dir = makeTempRoot();
  assert.ok(avatarFileFor(dir, SEED).endsWith(".svg"));
  assert.equal(avatarFileFor(dir, "../../etc/passwd"), null);
  assert.equal(avatarFileFor(dir, "not-a-uuid"), null);
  assert.equal(avatarFileFor(dir, ""), null);
});

test("ensureAvatarFile writes the file once and reuses it", () => {
  const dir = path.join(makeTempRoot(), "avatars");
  const first = ensureAvatarFile(dir, SEED);
  assert.ok(fs.existsSync(first));
  const content = fs.readFileSync(first, "utf8");
  assert.ok(content.includes("<svg"));

  fs.writeFileSync(first, "tampered");
  assert.equal(ensureAvatarFile(dir, SEED), first);
  assert.equal(fs.readFileSync(first, "utf8"), "tampered");
});

test("ensureAvatarFile rejects invalid ids", () => {
  const dir = path.join(makeTempRoot(), "avatars");
  assert.equal(ensureAvatarFile(dir, "../bad"), null);
  assert.equal(ensureAvatarFile(dir, "<script>"), null);
});

// Purpose: verify session ids, cookie parsing, the avatar pool, and presence rosters.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { SessionManager, isValidSessionId, readCookieValue } = require("../../src/sessions");
const { makeTempRoot } = require("../helpers");

function makeManager(t, overrides = {}) {
  const manager = new SessionManager({
    avatarsDir: path.join(makeTempRoot(), "avatars"),
    poolSize: 5,
    refillSize: 5,
    ttlMs: 60000,
    graceMs: 60,
    sweepIntervalMs: 3600 * 1000,
    ...overrides,
  });
  t.after(() => manager.close());
  return manager;
}

test("session id check accepts only UUID shaped values", () => {
  assert.equal(isValidSessionId("12345678-1234-1234-1234-123456789012"), true);
  assert.equal(isValidSessionId("AAAAAAAA-AAAA-1AAA-9AAA-AAAAAAAAAAAA"), true);
  assert.equal(isValidSessionId("not-a-uuid"), false);
  assert.equal(isValidSessionId("123456781234123412341234123456789012"), false);
  assert.equal(isValidSessionId("12345678-1234-1234-1234-12345678901x"), false);
  assert.equal(isValidSessionId("12345678-1234-1234-1234-123456789012extra"), false);
  assert.equal(isValidSessionId("<script>alert(1)</script>"), false);
  assert.equal(isValidSessionId("../../etc/passwd"), false);
  assert.equal(isValidSessionId(null), false);
  assert.equal(isValidSessionId(42), false);
  assert.equal(isValidSessionId(""), false);
});

test("cookie parser reads only the named cookie", () => {
  const header = "theme=dark; ste_session=12345678-1234-1234-1234-123456789012; other=1";
  assert.equal(readCookieValue(header, "ste_session"), "12345678-1234-1234-1234-123456789012");
  assert.equal(readCookieValue(header, "missing"), null);
  assert.equal(readCookieValue(null, "ste_session"), null);
  assert.equal(readCookieValue("no-equals-sign", "ste_session"), null);
});

test("cookie parser rejects oversized input", () => {
  const huge = "a=".padEnd(5000, "a");
  assert.equal(readCookieValue(huge, "a"), null);
  const longValue = `ste_session=${"x".repeat(100)}`;
  assert.equal(readCookieValue(longValue, "ste_session"), null);
});

test("pool boots at pool size with avatar files on disk", (t) => {
  const manager = makeManager(t);
  assert.equal(manager.pool.length, 5);
  const files = fs.readdirSync(manager.avatarsDir).filter((f) => f.endsWith(".svg"));
  assert.equal(files.length, 5);
  for (const file of files) {
    assert.ok(fs.readFileSync(path.join(manager.avatarsDir, file), "utf8").includes("<svg"));
  }
});

test("an empty pool refills with new avatars", (t) => {
  const manager = makeManager(t);
  for (let i = 0; i < 5; i += 1) manager.takeAvatar();
  assert.equal(manager.pool.length, 0);

  const taken = manager.takeAvatar();
  assert.ok(isValidSessionId(taken));
  assert.equal(manager.pool.length, 4);
  assert.equal(fs.readdirSync(manager.avatarsDir).filter((f) => f.endsWith(".svg")).length, 10);
});

test("destroyed sessions return their avatar to the pool", (t) => {
  const manager = makeManager(t);
  const session = manager.createSession();
  const avatarId = session.avatarId;

  assert.equal(manager.destroySession(session.id), true);
  assert.ok(manager.pool.includes(avatarId));
  assert.equal(manager.getSession(session.id), null);
  assert.equal(manager.destroySession(session.id), false);
});

test("sessions get unique ids and unique avatars", (t) => {
  const manager = makeManager(t);
  const a = manager.createSession();
  const b = manager.createSession();
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.avatarId, b.avatarId);
});

test("getSession rejects malformed and unknown ids", (t) => {
  const manager = makeManager(t);
  assert.equal(manager.getSession("bad-id"), null);
  assert.equal(manager.getSession("12345678-1234-1234-1234-123456789012"), null);
  const session = manager.createSession();
  assert.equal(manager.getSession(session.id).id, session.id);
});

test("room roster tracks joins, counts, and grace removal", async (t) => {
  const manager = makeManager(t, { graceMs: 80 });
  const session = manager.createSession();
  const id = session.id;

  manager.joinRoom(id, "room-a");
  manager.joinRoom(id, "room-a");
  assert.equal(manager.roomRoster("room-a").length, 1);

  // One socket leaves. The session stays visible.
  assert.equal(manager.leaveRoom(id, "room-a"), true);
  assert.equal(manager.roomRoster("room-a").length, 1);

  // The last socket leaves. Grace starts, then the session drops out.
  assert.equal(manager.leaveRoom(id, "room-a"), false);
  assert.equal(manager.roomRoster("room-a").length, 1);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(manager.roomRoster("room-a").length, 0);
});

test("a rejoin during grace cancels the removal", async (t) => {
  const manager = makeManager(t, { graceMs: 120 });
  const session = manager.createSession();
  const id = session.id;

  manager.joinRoom(id, "room-a");
  manager.leaveRoom(id, "room-a");
  manager.joinRoom(id, "room-a");
  await new Promise((resolve) => setTimeout(resolve, 220));
  assert.equal(manager.roomRoster("room-a").length, 1);
});

test("expired sessions are swept and avatars return to the pool", (t) => {
  const manager = makeManager(t, { ttlMs: 50 });
  const session = manager.createSession();
  const avatarId = session.avatarId;
  const poolBefore = manager.pool.length;

  session.lastSeen = Date.now() - 1000;
  manager.sweepExpired();

  assert.equal(manager.sessionCount(), 0);
  assert.equal(manager.pool.length, poolBefore + 1);
  assert.ok(manager.pool.includes(avatarId));
});

test("onRoomLeft fires when the grace period ends", async (t) => {
  const manager = makeManager(t, { graceMs: 60 });
  const left = [];
  manager.onRoomLeft = (sessionId, room) => left.push([sessionId, room]);

  const session = manager.createSession();
  manager.joinRoom(session.id, "room-a");
  manager.leaveRoom(session.id, "room-a");
  assert.equal(left.length, 0);

  await new Promise((resolve) => setTimeout(resolve, 160));
  assert.deepEqual(left, [[session.id, "room-a"]]);
});

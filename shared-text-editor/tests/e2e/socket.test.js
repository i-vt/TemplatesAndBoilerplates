// Purpose: verify live text sync and presence over sockets end to end.

const test = require("node:test");
const assert = require("node:assert/strict");
const { io: ioc } = require("socket.io-client");
const { startTestServer } = require("../helpers");

let srv;

function nextEvent(socket, event, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), timeoutMs);
    socket.once(event, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

async function newSession() {
  return fetch(`${srv.baseUrl}/api/session`).then((r) => r.json());
}

// Joins after the connection is up, which is the same pattern the browser uses.
function connectAndJoin(room, session) {
  const client = ioc(srv.baseUrl, { transports: ["websocket"] });
  client.on("connect", () => client.emit("join", { room, session: session.sessionId }));
  return client;
}

test.before(async () => {
  srv = await startTestServer();
});

test.after(async () => {
  await srv.stop();
});

test("two clients in one room sync text both ways", async () => {
  const sessionA = await newSession();
  const sessionB = await newSession();
  const a = connectAndJoin("sync-room", sessionA);
  const b = connectAndJoin("sync-room", sessionB);
  try {
    // Attach both listeners before awaiting, so no sync is missed.
    const syncA = nextEvent(a, "text:sync");
    const syncB = nextEvent(b, "text:sync");
    assert.equal((await syncB).text, "");
    assert.equal((await syncA).text, "");

    const receivedByB = nextEvent(b, "text:sync");
    a.emit("text:update", { room: "sync-room", text: "from A" });
    assert.equal((await receivedByB).text, "from A");

    const receivedByA = nextEvent(a, "text:sync");
    b.emit("text:update", { room: "sync-room", text: "from B" });
    assert.equal((await receivedByA).text, "from B");
  } finally {
    a.disconnect();
    b.disconnect();
  }
});

test("a new joiner receives the current room state", async () => {
  const session = await newSession();
  const first = connectAndJoin("state-room", session);
  try {
    await nextEvent(first, "text:sync");
    first.emit("text:update", { room: "state-room", text: "saved state" });
    await new Promise((resolve) => setTimeout(resolve, 150));

    const second = connectAndJoin("state-room", await newSession());
    try {
      const sync = nextEvent(second, "text:sync");
      assert.equal((await sync).text, "saved state");
    } finally {
      second.disconnect();
    }
  } finally {
    first.disconnect();
  }
});

test("rooms are isolated from each other", async () => {
  const a = connectAndJoin("room-one", await newSession());
  const b = connectAndJoin("room-two", await newSession());
  try {
    await nextEvent(a, "text:sync");
    await nextEvent(b, "text:sync");

    const bShouldHearNothing = nextEvent(b, "text:sync", 400).then(
      () => "received",
      () => "timeout",
    );
    a.emit("text:update", { room: "room-one", text: "private" });
    assert.equal(await bShouldHearNothing, "timeout");
  } finally {
    a.disconnect();
    b.disconnect();
  }
});

test("presence shows who is online in the room", async () => {
  const sessionA = await newSession();
  const sessionB = await newSession();

  const a = connectAndJoin("presence-room", sessionA);
  const firstPresence = nextEvent(a, "presence:update");
  const b = connectAndJoin("presence-room", sessionB);
  const secondPresence = nextEvent(b, "presence:update");
  try {
    const solo = await firstPresence;
    assert.equal(solo.room, "presence-room");
    assert.deepEqual(solo.sessions.map((s) => s.sessionId), [sessionA.sessionId]);

    const duo = await secondPresence;
    assert.equal(duo.sessions.length, 2);
    const ids = duo.sessions.map((s) => s.sessionId).sort();
    assert.deepEqual(ids, [sessionA.sessionId, sessionB.sessionId].sort());
    for (const entry of duo.sessions) {
      assert.match(entry.avatarUrl, /^\/avatars\/[0-9a-f-]{36}$/i);
    }
  } finally {
    a.disconnect();
    b.disconnect();
  }
});

test("presence removes a session after its sockets disconnect", async () => {
  const srv2 = await startTestServer({ PRESENCE_GRACE_SECONDS: "1" });
  try {
    const sessionA = await fetch(`${srv2.baseUrl}/api/session`).then((r) => r.json());
    const sessionB = await fetch(`${srv2.baseUrl}/api/session`).then((r) => r.json());

    const a = ioc(srv2.baseUrl, { transports: ["websocket"] });
    a.on("connect", () => a.emit("join", { room: "grace-room", session: sessionA.sessionId }));
    const b = ioc(srv2.baseUrl, { transports: ["websocket"] });
    b.on("connect", () => b.emit("join", { room: "grace-room", session: sessionB.sessionId }));

    try {
      await nextEvent(a, "presence:update"); // a joins
      await nextEvent(b, "presence:update"); // b joins

      const lastPresence = nextEvent(a, "presence:update");
      b.disconnect();
      const payload = await lastPresence;
      assert.equal(payload.sessions.length, 1);
      assert.equal(payload.sessions[0].sessionId, sessionA.sessionId);
    } finally {
      a.disconnect();
    }
  } finally {
    await srv2.stop();
  }
});

test("joining with an invalid room returns an error message", async () => {
  const client = ioc(srv.baseUrl, { transports: ["websocket"] });
  try {
    await new Promise((resolve) => client.on("connect", resolve));
    const error = nextEvent(client, "error:message");
    client.emit("join", { room: "../bad", session: "x" });
    assert.match((await error).error, /Invalid room code/);
  } finally {
    client.disconnect();
  }
});

test("joining with an unknown or malformed session is rejected", async () => {
  const client = ioc(srv.baseUrl, { transports: ["websocket"] });
  try {
    await new Promise((resolve) => client.on("connect", resolve));

    const unknown = nextEvent(client, "error:message");
    client.emit("join", { room: "sec-room", session: "12345678-1234-1234-1234-123456789012" });
    assert.match((await unknown).error, /Unknown session/);

    const malformed = nextEvent(client, "error:message");
    client.emit("join", { room: "sec-room", session: "'; drop table--" });
    assert.match((await malformed).error, /Unknown session/);
  } finally {
    client.disconnect();
  }
});

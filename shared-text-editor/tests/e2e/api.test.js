// Purpose: verify the HTTP API end to end against a live server.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { startTestServer } = require("../helpers");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_COOKIE = "ste_session";

let srv;

test.before(async () => {
  srv = await startTestServer();
});

test.after(async () => {
  await srv.stop();
});

test("health endpoint reports ok", async () => {
  const res = await fetch(`${srv.baseUrl}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, "ok");
  assert.equal(body.name, "shared-text-editor");
});

test("index redirects to a room", async () => {
  const res = await fetch(`${srv.baseUrl}/`, { redirect: "manual" });
  assert.equal(res.status, 302);
  assert.match(res.headers.get("location"), /^\/room\?room=[a-z0-9]+$/);
});

test("room page serves the client app", async () => {
  const res = await fetch(`${srv.baseUrl}/room?room=demo`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('id="editor"'));
  assert.ok(html.includes('id="dropZone"'));
  assert.ok(html.includes('id="presenceStack"'));
  assert.ok(html.includes("/socket.io/socket.io.js"));
});

test("static client assets are served", async () => {
  for (const asset of ["/styles.css", "/app.js"]) {
    const res = await fetch(`${srv.baseUrl}${asset}`);
    assert.equal(res.status, 200, asset);
  }
});

test("session endpoint creates a session and sets a UUID cookie", async () => {
  const res = await fetch(`${srv.baseUrl}/api/session`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.match(body.sessionId, UUID);
  assert.match(body.avatarUrl, /^\/avatars\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

  const setCookie = res.headers.get("set-cookie") || "";
  assert.ok(setCookie.includes(`${SESSION_COOKIE}=${body.sessionId}`));
  assert.ok(setCookie.includes("HttpOnly"));
  assert.ok(setCookie.includes("SameSite=Lax"));

  const avatar = await fetch(`${srv.baseUrl}${body.avatarUrl}`);
  assert.equal(avatar.status, 200);
  assert.match(avatar.headers.get("content-type"), /image\/svg\+xml/);
  assert.ok((await avatar.text()).includes("<svg"));
  assert.ok(fs.existsSync(path.join(srv.config.paths.avatars, `${body.avatarUrl.slice(9)}.svg`)));
});

test("same cookie returns the same session and avatar", async () => {
  const first = await fetch(`${srv.baseUrl}/api/session`).then((r) => r.json());
  const res = await fetch(`${srv.baseUrl}/api/session`, {
    headers: { cookie: `${SESSION_COOKIE}=${first.sessionId}` },
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.sessionId, first.sessionId);
  assert.equal(body.avatarUrl, first.avatarUrl);
  assert.equal(res.headers.get("set-cookie"), null);
});

test("malformed cookie is rejected and replaced with a fresh session", async () => {
  const attempts = [
    "not-a-uuid",
    "<script>alert(1)</script>",
    "../../etc/passwd",
    "123456781234123412341234123456789012",
  ];
  for (const bad of attempts) {
    const res = await fetch(`${srv.baseUrl}/api/session`, {
      headers: { cookie: `${SESSION_COOKIE}=${bad}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.match(body.sessionId, UUID, `bad cookie value: ${bad}`);
    const setCookie = res.headers.get("set-cookie") || "";
    assert.match(setCookie, new RegExp(`^${SESSION_COOKIE}=[0-9a-f-]{36};`), `bad cookie value: ${bad}`);
  }
});

test("cookie smuggling attempts stay inside the cookie value", async () => {
  // A semicolon or comma inside the value must not become a second cookie.
  const attempts = ["bad; X-Injected=1", "bad, X-Injected=1", "bad value with spaces"];
  for (const bad of attempts) {
    const res = await fetch(`${srv.baseUrl}/api/session`, {
      headers: { cookie: `${SESSION_COOKIE}=${bad}` },
    });
    const setCookie = res.headers.get("set-cookie") || "";
    assert.doesNotMatch(setCookie, /X-Injected/i, `payload: ${bad}`);
    assert.match(setCookie, new RegExp(`^${SESSION_COOKIE}=[0-9a-f-]{36};`), `payload: ${bad}`);
  }
});

test("avatar endpoint serves a cached avatar and rejects bad ids", async () => {
  const { avatarUrl } = await fetch(`${srv.baseUrl}/api/session`).then((r) => r.json());
  const ok = await fetch(`${srv.baseUrl}${avatarUrl}`);
  assert.equal(ok.status, 200);

  const bad = await fetch(`${srv.baseUrl}/avatars/..%2F..%2Fetc`);
  assert.equal(bad.status, 400);
});

async function waitForFile(filePath, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(filePath)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${filePath}`);
}

const STAMPED_NAME = /^\d{4}_\d{2}_\d{2}-\d{6}-\d{3}[A-Za-z0-9]+_.+\.txt$/;

test("upload, list, download, and delete a file", async () => {
  const form = new FormData();
  form.append("file", new Blob(["hello e2e"], { type: "text/plain" }), "hello.txt");

  // Without a time zone the server stamps the file in UTC.
  const uploaded = await fetch(`${srv.baseUrl}/upload/demo-room`, { method: "POST", body: form });
  assert.equal(uploaded.status, 201);
  const file = await uploaded.json();
  assert.match(file.name, STAMPED_NAME);
  assert.equal(file.id, file.name);

  // Room state is written with a short delay, so wait for the file.
  const roomFile = path.join(srv.config.paths.userRooms, "demo-room.json");
  await waitForFile(roomFile);
  const roomState = JSON.parse(fs.readFileSync(roomFile, "utf8"));
  assert.equal(roomState.files.length, 1);
  assert.equal(roomState.files[0].name, file.name);

  const download = await fetch(`${srv.baseUrl}${file.url}`);
  assert.equal(download.status, 200);
  assert.equal(await download.text(), "hello e2e");

  const deleted = await fetch(`${srv.baseUrl}/delete/demo-room/${file.id}`, { method: "DELETE" });
  assert.equal(deleted.status, 200);

  const gone = await fetch(`${srv.baseUrl}${file.url}`);
  assert.equal(gone.status, 404);

  const again = await fetch(`${srv.baseUrl}/delete/demo-room/${file.id}`, { method: "DELETE" });
  assert.equal(again.status, 404);
});

test("the stamp uses the uploader time zone and a long base is cut", async () => {
  const tokyo = new FormData();
  tokyo.append("file", new Blob(["tokyo"]), "tokyo.txt");
  const tokyoRes = await fetch(`${srv.baseUrl}/upload/tz-room?tz=${encodeURIComponent("Asia/Tokyo")}`, {
    method: "POST",
    body: tokyo,
  });
  assert.equal(tokyoRes.status, 201);
  const tokyoFile = await tokyoRes.json();
  assert.match(tokyoFile.name, /^\d{4}_\d{2}_\d{2}-\d{6}-\d{3}GMTp9_tokyo\.txt$/);

  const utc = new FormData();
  utc.append("file", new Blob(["utc"]), "utc.txt");
  const utcRes = await fetch(`${srv.baseUrl}/upload/tz-room?tz=UTC`, { method: "POST", body: utc });
  const utcFile = await utcRes.json();
  assert.match(utcFile.name, /^\d{4}_\d{2}_\d{2}-\d{6}-\d{3}UTC_utc\.txt$/);

  // A junk time zone falls back to UTC instead of failing the upload.
  const junk = new FormData();
  junk.append("file", new Blob(["junk"]), "junk.txt");
  const junkRes = await fetch(`${srv.baseUrl}/upload/tz-room?tz=${encodeURIComponent("../../etc")}`, {
    method: "POST",
    body: junk,
  });
  assert.equal(junkRes.status, 201);
  const junkFile = await junkRes.json();
  assert.match(junkFile.name, /^\d{4}_\d{2}_\d{2}-\d{6}-\d{3}UTC_junk\.txt$/);

  // The base is cut to FILE_NAME_TRUNCATE while the extension stays whole.
  const longBase = "x".repeat(90);
  const longForm = new FormData();
  longForm.append("file", new Blob(["long"]), `${longBase}.markdown`);
  const longRes = await fetch(`${srv.baseUrl}/upload/tz-room?tz=UTC`, { method: "POST", body: longForm });
  const longFile = await longRes.json();
  assert.match(longFile.name, new RegExp(`^\\d{4}_\\d{2}_\\d{2}-\\d{6}-\\d{3}UTC_${"x".repeat(50)}\\.markdown$`));

  const longId = encodeURIComponent(longFile.id);
  const del = await fetch(`${srv.baseUrl}/delete/tz-room/${longId}`, { method: "DELETE" });
  assert.equal(del.status, 200);
});

test("uploads keep plain names when the stamp is off", async () => {
  const srv2 = await startTestServer({ FILE_TIMESTAMP_ENABLED: "false" });
  try {
    const form = new FormData();
    form.append("file", new Blob(["plain"]), "plain.txt");
    const res = await fetch(`${srv2.baseUrl}/upload/plain-room`, { method: "POST", body: form });
    assert.equal(res.status, 201);
    const file = await res.json();
    assert.equal(file.name, "plain.txt");
    assert.match(file.id, /^[0-9]+-[0-9a-f]{8}-plain\.txt$/);
    const download = await fetch(`${srv2.baseUrl}${file.url}`);
    assert.equal(download.status, 200);
  } finally {
    await srv2.stop();
  }
});

test("upload without a file is rejected", async () => {
  const res = await fetch(`${srv.baseUrl}/upload/demo-room`, { method: "POST", body: new FormData() });
  assert.equal(res.status, 400);
});

test("invalid room codes are rejected", async () => {
  const form = new FormData();
  form.append("file", new Blob(["x"]), "x.txt");
  const upload = await fetch(`${srv.baseUrl}/upload/..%2Fetc`, { method: "POST", body: form });
  assert.equal(upload.status, 400);

  const del = await fetch(`${srv.baseUrl}/delete/..%2Fetc/file.txt`, { method: "DELETE" });
  assert.equal(del.status, 400);
});

test("oversized uploads are rejected with 413", async () => {
  const srv2 = await startTestServer({ MAX_UPLOAD_MB: "1" });
  try {
    const form = new FormData();
    form.append("file", new Blob([Buffer.alloc(1.5 * 1024 * 1024)]), "big.bin");
    const res = await fetch(`${srv2.baseUrl}/upload/big-room`, { method: "POST", body: form });
    assert.equal(res.status, 413);
  } finally {
    await srv2.stop();
  }
});

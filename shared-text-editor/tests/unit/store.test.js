// Purpose: verify room state storage and persistence.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { RoomStore } = require("../../src/store");
const { makeTempRoot } = require("../helpers");

function makeStore() {
  const roomsDir = path.join(makeTempRoot(), "rooms");
  return new RoomStore({ roomsDir, persistDelayMs: 25 });
}

test("text is stored and persisted", async () => {
  const store = makeStore();
  store.setText("demo", "hello room");
  store.flush();

  const reloaded = new RoomStore({ roomsDir: store.roomsDir, persistDelayMs: 25 });
  assert.equal(reloaded.get("demo").text, "hello room");
});

test("debounced persist writes after the delay", async () => {
  const store = makeStore();
  store.setText("demo", "autosaved");
  assert.equal(fs.existsSync(store.roomFile("demo")), false);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(fs.existsSync(store.roomFile("demo")), true);
});

test("files are added and removed", () => {
  const store = makeStore();
  const file = { id: "abc-notes.txt", name: "notes.txt", size: 10, url: "/uploads/abc-notes.txt" };
  store.addFile("demo", file);
  assert.equal(store.get("demo").files.length, 1);
  const removed = store.removeFile("demo", "abc-notes.txt");
  assert.equal(removed.id, "abc-notes.txt");
  assert.equal(store.get("demo").files.length, 0);
  assert.equal(store.removeFile("demo", "missing"), null);
});

test("file metadata survives a reload", () => {
  const store = makeStore();
  store.addFile("demo", { id: "f1", name: "a.txt", size: 1 });
  store.addFile("demo", { id: "f2", name: "b.txt", size: 2 });
  store.flush();

  const reloaded = new RoomStore({ roomsDir: store.roomsDir, persistDelayMs: 25 });
  assert.deepEqual(reloaded.get("demo").files.map((f) => f.id), ["f1", "f2"]);
});

test("invalid room codes are rejected", () => {
  const store = makeStore();
  assert.equal(store.get("../escape"), null);
  assert.equal(store.setText("../escape", "x"), null);
  assert.equal(store.addFile("../escape", { id: "f" }), null);
  assert.equal(store.removeFile("../escape", "f"), null);
});

test("corrupt room files are skipped on load", () => {
  const store = makeStore();
  fs.writeFileSync(path.join(store.roomsDir, "broken.json"), "{not json");
  store.setText("ok-room", "fine");
  store.flush();

  const reloaded = new RoomStore({ roomsDir: store.roomsDir, persistDelayMs: 25 });
  assert.equal(reloaded.get("ok-room").text, "fine");
  assert.equal(reloaded.get("broken").text, "");
});

test("text longer than the limit is cut", () => {
  const store = makeStore();
  store.setText("demo", "x".repeat(300000));
  assert.equal(store.get("demo").text.length, 200000);
});

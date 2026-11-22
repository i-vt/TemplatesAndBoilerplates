// Purpose: capture screenshots of the running app for the documentation.
// Bottom line: start the app first, then run: npm run docs:screenshots

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:3000";
const OUT_DIR = path.join(__dirname, "..", "docs", "screenshots");
const CHROMIUM = process.env.CHROMIUM_PATH || "/usr/bin/chromium";

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function openRoom(context, room) {
  const page = await context.newPage();
  await page.goto(`${BASE_URL}/room?room=${room}`, { waitUntil: "networkidle" });
  await page.waitForSelector(".presence-avatar", { timeout: 15000 });
  return page;
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const sampleFile = path.join(__dirname, "sample-notes.txt");
  fs.writeFileSync(sampleFile, "Shared notes\n\n1. Review the draft.\n2. Ship the release.\n");

  const browser = await chromium.launch({
    executablePath: CHROMIUM,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  // Two separate contexts give two sessions, so presence shows two avatars.
  const contextA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const contextB = await browser.newContext({ viewport: { width: 1280, height: 860 } });

  const a = await openRoom(contextA, "demo-room");
  const b = await openRoom(contextB, "demo-room");
  await a.waitForSelector(".presence-avatar.pop-in", { timeout: 15000 }).catch(() => {});
  await wait(700);

  await a.fill("#editor", "Hello room!\n\nThis text is shared live with everyone in the room.\nDrag the corner to resize this box, or use the full screen button.");
  await a.setInputFiles("#fileInput", sampleFile);
  await a.waitForSelector(".file-item", { timeout: 15000 });
  await wait(3600);
  await a.screenshot({ path: path.join(OUT_DIR, "room-dark.png") });

  await a.click("#themeLight");
  await wait(500);
  await a.screenshot({ path: path.join(OUT_DIR, "room-light.png") });
  await a.click("#themeDark");

  await a.click("#fullscreenBtn");
  await wait(500);
  await a.screenshot({ path: path.join(OUT_DIR, "editor-fullscreen.png") });
  await a.keyboard.press("Escape");
  await wait(300);

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await mobile.goto(`${BASE_URL}/room?room=demo-room`, { waitUntil: "networkidle" });
  await mobile.waitForSelector(".presence-avatar", { timeout: 15000 });
  await wait(600);
  await mobile.screenshot({ path: path.join(OUT_DIR, "room-mobile.png") });

  await browser.close();
  fs.rmSync(sampleFile, { force: true });
  console.log(`Screenshots saved to ${OUT_DIR}`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

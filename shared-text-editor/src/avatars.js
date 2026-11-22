// Purpose: generate avatar images locally and cache them on disk.
// Bottom line: one SVG per UUID seed. No network access needed.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function avatarFileFor(avatarsDir, id) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))) {
    return null;
  }
  return path.join(avatarsDir, `${String(id).toLowerCase()}.svg`);
}

// Draws a mirrored 5 by 5 identicon in two tones derived from the seed.
function generateAvatarSvg(seed) {
  const hash = crypto.createHash("sha256").update(String(seed)).digest();
  const hue = Math.round((hash[0] / 255) * 360);
  const accent = (hue + 40 + Math.round((hash[1] / 255) * 80)) % 360;
  let cells = "";
  for (let y = 0; y < 5; y += 1) {
    for (let x = 0; x < 3; x += 1) {
      if (hash[2 + y * 3 + x] % 2 === 0) continue;
      cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
      cells += `<rect x="${4 - x}" y="${y}" width="1" height="1"/>`;
    }
  }
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5 5" width="128" height="128" shape-rendering="crispEdges">',
    `<rect width="5" height="5" fill="hsl(${hue},45%,82%)"/>`,
    `<g fill="hsl(${accent},58%,42%)">${cells}</g>`,
    "</svg>",
  ].join("");
}

// Creates the SVG file when missing. Returns the file path or null for bad ids.
function ensureAvatarFile(avatarsDir, id) {
  const file = avatarFileFor(avatarsDir, id);
  if (!file) return null;
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(avatarsDir, { recursive: true });
  fs.writeFileSync(`${file}.tmp`, generateAvatarSvg(id));
  fs.renameSync(`${file}.tmp`, file);
  return file;
}

module.exports = { avatarFileFor, generateAvatarSvg, ensureAvatarFile };

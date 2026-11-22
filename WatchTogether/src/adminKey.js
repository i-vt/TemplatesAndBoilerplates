// Generates the admin key on boot and persists it to a file.
const fs = require("fs");
const path = require("path");
const { v4: uuidv4 } = require("uuid");
const { ROOT_DIR } = require("./config");

const ADMIN_KEY = uuidv4();

function persistAdminKey(key) {
  const keyContent = `Admin Key: ${key}\nDate: ${new Date().toISOString()}`;
  try {
    const tmpPath = path.join("/tmp", "WatchTogetherKey.txt");
    fs.writeFileSync(tmpPath, keyContent);
    console.log(`🔑 Admin Key saved to: ${tmpPath}`);
  } catch (err) {
    const localPath = path.join(ROOT_DIR, "WatchTogetherKey.txt");
    fs.writeFileSync(localPath, keyContent);
    console.log(`⚠️  Admin Key saved to: ${localPath}`);
  }
}

persistAdminKey(ADMIN_KEY);

module.exports = { ADMIN_KEY };

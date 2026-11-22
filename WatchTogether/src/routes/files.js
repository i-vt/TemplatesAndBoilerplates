// File management routes: list, rename, delete, upload (admin-only).
const fs = require("fs");
const path = require("path");
const express = require("express");
const multer = require("multer");
const { v4: uuidv4 } = require("uuid");
const { UPLOADS_DIR, MAX_UPLOAD_BYTES, UPLOAD_TIMEOUT_MS } = require("../config");
const { checkAdminKey } = require("../middleware/adminAuth");

const router = express.Router();

// ── Multer storage: UTC-timestamped, sanitized, unique filenames ──
const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, UPLOADS_DIR),
  filename: (_, file, cb) => {
    const ext = path.extname(file.originalname) || ".mp4";
    const base = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9]/g, "_").substring(0, 32);
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const ts = `UTC${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}_${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
    cb(null, `${ts}_${base}_${uuidv4()}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: MAX_UPLOAD_BYTES } });

// ── List uploaded files ──
router.get("/files", checkAdminKey, (req, res) => {
  fs.readdir(UPLOADS_DIR, (err, files) => {
    if (err) return res.status(500).json({ error: "Disk Error" });
    const list = files
      .filter((f) => !f.startsWith("."))
      .map((filename) => {
        try {
          const s = fs.statSync(path.join(UPLOADS_DIR, filename));
          return {
            name: filename,
            url: `/uploads/${filename}`,
            size: (s.size / 1024 / 1024).toFixed(2) + " MB",
            created: s.birthtime,
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.created - a.created);
    res.json(list);
  });
});

// ── Rename a file ──
router.post("/files/rename", checkAdminKey, (req, res) => {
  const { oldName, newName } = req.body;
  if (!oldName || !newName) return res.status(400).json({ error: "Missing filenames" });
  const safe = path.basename(newName);
  const oldP = path.join(UPLOADS_DIR, oldName);
  const newP = path.join(UPLOADS_DIR, safe);
  if (!fs.existsSync(oldP)) return res.status(404).json({ error: "File not found" });
  if (fs.existsSync(newP)) return res.status(400).json({ error: "Filename already exists" });
  try {
    fs.renameSync(oldP, newP);
    res.json({ success: true, newName: safe });
  } catch {
    res.status(500).json({ error: "Failed to rename" });
  }
});

// ── Delete a file ──
router.delete("/files/:filename", checkAdminKey, (req, res) => {
  const { filename } = req.params;
  if (filename.includes("..") || filename.includes("/")) return res.status(400).json({ error: "Invalid filename" });
  const fp = path.join(UPLOADS_DIR, filename);
  if (!fs.existsSync(fp)) return res.status(404).json({ error: "File not found" });
  try {
    fs.unlinkSync(fp);
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: "Failed to delete" });
  }
});

// ── Upload a video ──
router.post(
  "/upload",
  checkAdminKey,
  (req, res, next) => {
    req.setTimeout(UPLOAD_TIMEOUT_MS);
    next();
  },
  upload.single("video"),
  (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No file provided" });
    res.json({ url: `/uploads/${req.file.filename}`, filename: req.file.filename });
  },
  (err, req, res, next) => res.status(500).json({ error: err.message })
);

module.exports = router;

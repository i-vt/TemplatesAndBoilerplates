// Video streaming route with HTTP Range support (seekable playback).
const fs = require("fs");
const path = require("path");
const express = require("express");
const mime = require("mime-types");
const { UPLOADS_DIR } = require("../config");

const router = express.Router();

router.get("/uploads/:filename", (req, res) => {
  const fp = path.join(UPLOADS_DIR, req.params.filename);
  if (!fs.existsSync(fp)) return res.status(404).send("Not found");

  const stat = fs.statSync(fp);
  const fileSize = stat.size;
  const range = req.headers.range;
  const mimeType = mime.lookup(fp) || "video/mp4";

  // Uploaded filenames are UUID-unique, so they can be cached forever — this
  // is what lets the client's aggressive prefetch actually stick in the
  // browser cache and serve later range requests locally.
  const cacheHeaders = {
    "Cache-Control": "public, max-age=31536000, immutable",
  };

  if (!range) {
    res.writeHead(200, {
      "Content-Length": fileSize,
      "Content-Type": mimeType,
      "Accept-Ranges": "bytes",
      ...cacheHeaders,
    });
    fs.createReadStream(fp).pipe(res);
    return;
  }

  const [s, e] = range.replace(/bytes=/, "").split("-");
  const start = parseInt(s, 10);
  const end = e ? parseInt(e, 10) : fileSize - 1;
  if (start >= fileSize) return res.status(416).send("Range not satisfiable");

  res.writeHead(206, {
    "Content-Range": `bytes ${start}-${end}/${fileSize}`,
    "Accept-Ranges": "bytes",
    "Content-Length": end - start + 1,
    "Content-Type": mimeType,
    ...cacheHeaders,
  });
  fs.createReadStream(fp, { start, end }).pipe(res);
});

module.exports = router;

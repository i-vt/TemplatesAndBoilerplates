// Entry point: wires together HTTP server, socket.io, routes, and sockets.
//
//   npm install
//   npm start
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cookieParser = require("cookie-parser");

const { PORT, PUBLIC_DIR, IP_LOG_DIR } = require("./src/config");
const { ADMIN_KEY } = require("./src/adminKey");
const createSync = require("./src/rooms/sync");
const createAutoPause = require("./src/rooms/autoPause");
const registerSocketHandlers = require("./src/sockets");
const filesRouter = require("./src/routes/files");
const streamRouter = require("./src/routes/stream");
const createApiRouter = require("./src/routes/api");
const pagesRouter = require("./src/routes/pages");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
server.timeout = 0;

app.use(cookieParser());
app.use(express.json());
app.use(express.static(PUBLIC_DIR, { index: false })); // "/" redirects to /room instead

const sync = createSync(io);
const autoPause = createAutoPause(sync);

app.use(filesRouter);
app.use(streamRouter);
app.use(createApiRouter(sync));
app.use(pagesRouter);

registerSocketHandlers(io, sync, autoPause);

server.listen(PORT, () => {
  console.log(`🚀  Server running at http://localhost:${PORT}`);
  console.log(`🔑  Admin Key: ${ADMIN_KEY}`);
  console.log(`📁  IP logs stored in: ${IP_LOG_DIR}`);
  console.log(`\n📡  External Control API (all require ?key=ADMIN_KEY):`);
  console.log(`   GET  /api/rooms                            — list rooms`);
  console.log(`   GET  /api/rooms/:room/status               — room state`);
  console.log(`   GET  /api/rooms/:room/ips                  — IP log`);
  console.log(`   POST /api/rooms/:room/load  {url,startAt}  — load stream (optional startAt seconds)`);
  console.log(`   POST /api/rooms/:room/play                 — play`);
  console.log(`   POST /api/rooms/:room/pause                — pause`);
  console.log(`   POST /api/rooms/:room/seek  {time}         — seek to seconds`);
  console.log(`   POST /api/rooms/:room/speed {speed}        — set speed`);
  console.log(`   POST /api/rooms/:room/duration {duration}  — set duration`);
});

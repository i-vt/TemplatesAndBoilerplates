# Live Shared Text and Files

**Bottom line:** a self-hosted room where everyone sees the same live text and the same files. Run one script on Debian 12 or 13 and open the page.

![Room page, dark theme](docs/screenshots/room-dark.png)

## What it does

- Shares one live text per room. Everyone in the room types in the same text.
- Shares files per room. Upload with click or drag and drop. Delete when done.
- Keeps text and file lists on disk. A restart does not lose room content.
- Gives every session an avatar from a pool of 100 local images. When the pool runs out, the server generates 100 more.
- Shows who else is online in the room with a stack of avatars, like in shared documents.
- Runs plain HTTP by default. HTTPS works with a certificate pair.
- Comes back after a reboot through a systemd unit and Docker restart policies.

## Quick start

Requirements: Debian 12 or 13, root access, internet during install.

```bash
sudo ./install.sh
```

Open `http://localhost:3000`. The script installs Docker if needed, builds the image, starts the container, runs smoke tests, and enables auto start after reboot.

For a full reset that deletes all data and volumes:

```bash
sudo ./install.sh --reset --yes
```

## How it works

```mermaid
flowchart LR
    subgraph Browser
        UI[Room page]
    end
    subgraph Container[Docker container]
        APP[Express app]
        SIO[Socket.IO]
        STATE[(Room state JSON)]
    POOL[(Avatar pool)]
    end
    UI <-->|HTTP, WebSocket| APP
    APP --- SIO
    APP --- STATE
    APP --- POOL
```

The browser loads one page per room. Text changes travel over a WebSocket and are stored per room as JSON under `data/user/rooms`. Uploaded files go to `data/user/uploads`. Each browser gets a session cookie with a UUID. The server binds the session to one avatar from a pool of locally generated images and keeps the SVG under `data/app/avatars`. While you are in a room, your avatar shows in the presence stack of everyone there.

## Interface

Dark theme:

![Room page, dark theme](docs/screenshots/room-dark.png)

Light theme:

![Room page, light theme](docs/screenshots/room-light.png)

Full screen editor:

![Full screen editor](docs/screenshots/editor-fullscreen.png)

Room view on a phone:

![Room page on mobile](docs/screenshots/room-mobile.png)

Every input and button has a tooltip and a hint. The editor resizes from the corner and opens in full screen with the corner button. Copy buttons sit in the card headers. The avatar stack above the editor shows every session in the room. Your own avatar wears a ring. New avatars pop in when a session joins.

## Configuration

Copy `.env.example` to `.env` and adjust. The install script does this for you.

| Variable | Default | Purpose |
|---|---|---|
| `APP_NAME` | `shared-text-editor` | Name in logs and the health response. |
| `APP_PORT` | `3000` | Port on the host. |
| `HOST` | `0.0.0.0` | Address the app binds to inside the container. |
| `NODE_IMAGE` | `node:20-bookworm-slim` | Base image for the Docker build. Set a mirror when Docker Hub is unreachable. |
| `DATA_DIR` | `./data` | Data directory. User data in `data/user`. App data in `data/app`. |
| `MAX_UPLOAD_MB` | `25` | Max size of one uploaded file, in megabytes. Whole numbers from 1 to 1048576 (1 TiB). |
| `FILE_TIMESTAMP_ENABLED` | `true` | Add a time stamp in front of uploaded file names. |
| `FILE_NAME_TRUNCATE` | `50` | Max length of the name part. The extension stays whole. |
| `HTTPS_ENABLED` | `false` | Set `true` to serve HTTPS. |
| `HTTPS_DOMAIN` | empty | Domain used for HTTPS links. |
| `HTTPS_CERT_PATH` | `./data/certs/cert.pem` | Path to the TLS certificate. |
| `HTTPS_KEY_PATH` | `./data/certs/key.pem` | Path to the TLS private key. |
| `AVATAR_POOL_SIZE` | `100` | Avatars ready for new sessions. |
| `AVATAR_REFILL_SIZE` | `100` | New avatars generated when the pool runs out. |
| `SESSION_COOKIE_NAME` | `ste_session` | Name of the session cookie. |
| `SESSION_TTL_HOURS` | `24` | Idle time before a session ends and its avatar returns to the pool. |
| `PRESENCE_GRACE_SECONDS` | `15` | Time an avatar stays visible during a reconnect. |
| `LOG_LEVEL` | `info` | `error`, `warn`, `info`, or `debug`. |
| `NODE_ENV` | `production` | Node environment. Keep `production`. |

## Data layout

```text
data/
├── user/                  <- user generated content
│   ├── uploads/           <- uploaded files
│   └── rooms/             <- one JSON file per room
├── app/                   <- generated and operational data
│   ├── avatars/           <- generated avatar SVG files, including the pool
│   └── logs/              <- app.log, error.log, install.log
└── certs/                 <- optional TLS certificate files
```

Back up `data/` while the stack is stopped. Restore it and start again.

## HTTPS

Default is plain HTTP. To enable HTTPS:

1. Set `HTTPS_ENABLED=true` in `.env`.
2. Put the certificate and key in `data/certs/`.
3. Set `HTTPS_CERT_PATH` and `HTTPS_KEY_PATH`.
4. Run `sudo ./install.sh` again.

If the certificate files are missing at start, the app logs a warning and falls back to HTTP.

## Operations

| Task | Command |
|---|---|
| Watch app logs | `docker compose logs -f app` |
| Read log files | `data/app/logs/app.log` and `error.log` |
| Update | `sudo ./install.sh` (rebuilds, keeps data) |
| Full reset | `sudo ./install.sh --reset --yes` (deletes data and volumes) |
| Remove the app | `sudo ./uninstall.sh` (add `--purge` to remove images) |

When the install fails to pull `node:20-bookworm-slim`, the script tries mirror registries such as `mirror.gcr.io` and `public.ecr.aws`. When the host blocks public DNS, the script offers to set a working resolver in `/etc/docker/daemon.json` and restart Docker. You can also set `NODE_IMAGE` in `.env` to any reachable mirror of the same image.

## Testing

```bash
npm install
npm run test:unit     # unit tests
npm run test:e2e      # end to end tests with a live server
npm test              # everything
npm run smoke         # smoke test against a running server
```

The smoke test needs a running server. Set `BASE_URL` to point at it.

## Security notes

- Plain HTTP sends text and files without encryption. Enable HTTPS or a reverse proxy on untrusted networks.
- Anyone with the room code can read and edit the room text and delete room files. Share codes with care.
- There are no accounts. A session is a UUID in a cookie. The server checks the cookie format strictly and replaces anything else.
- Presence shows avatars only. The app stores no names and no personal data.
- Uploaded files get a server-built name: `YYYY_MM_DD-HHMMSS-msmsmsTZ_name.ext`. The stamp uses the time zone of the uploader browser. The name part is cut to `FILE_NAME_TRUNCATE` characters. The extension stays whole. Set `FILE_TIMESTAMP_ENABLED=false` to keep plain names.
- Set `MAX_UPLOAD_MB` to a value that fits your disk and your users.
- The content security policy allows scripts and styles from the app origin only.

## Project layout

```text
├── install.sh / uninstall.sh   <- deployment scripts
├── Dockerfile / docker-compose.yml
├── .env.example
├── src/
│   ├── server.js               <- entry point
│   ├── app.js                  <- routes and sockets
│   ├── config.js / logger.js / sanitize.js
│   ├── store.js / sessions.js / avatars.js
│   └── public/                 <- the room page
├── scripts/smoke.sh            <- smoke test
├── tests/                      <- unit and e2e tests
└── docs/screenshots/
```

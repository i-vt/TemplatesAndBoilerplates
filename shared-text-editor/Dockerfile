# Purpose: run the Shared Text Editor in a container.
# Bottom line: build with "docker build -t shared-text-editor ." or use docker compose.

# Base image. install.sh may pass a mirror registry when Docker Hub is unreachable.
ARG NODE_IMAGE=node:20-bookworm-slim

# Stage 1: install production dependencies.
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Stage 2: runtime image.
FROM ${NODE_IMAGE}
ENV NODE_ENV=production

# gosu drops root privileges in the entrypoint after fixing data ownership.
RUN apt-get update \
 && apt-get install -y --no-install-recommends gosu \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 3000
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "src/server.js"]

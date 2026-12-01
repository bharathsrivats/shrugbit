# Shrugbit on a cloud server. Built from the repository root: docker compose -f deploy/docker-compose.yml build
FROM node:22.23.4-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da AS build
WORKDIR /app
# better-sqlite3 is built from source here, never downloaded: its own install step would fetch a prebuilt binary with no checksum into the
# process that holds the open vault. So npm runs with every install script off, then the package's own build-from-source script is run, which has no download step.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
RUN cd node_modules/better-sqlite3 && npm run build-release && test -f build/Release/better_sqlite3.node
COPY tsconfig.json ./
COPY src ./src
RUN npx tsc && npm prune --omit=dev

FROM node:22.23.4-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da
WORKDIR /app
ENV NODE_ENV=production SHRUGBIT_HOME=/data/vault
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
# Liveness only: /healthz answers {"status":"ok"} and says nothing about the vault (a locked vault is still a healthy process).
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD ["node", "dist/index.js", "health", "3456"]
# --disable-sigusr1: no signal can open a debugger into a process holding an open vault.
CMD ["node", "--disable-sigusr1", "dist/index.js", "serve", "3456"]

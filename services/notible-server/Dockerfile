# syntax=docker/dockerfile:1.7
#
# Notible sync server. Multi-stage, non-root, read-only root filesystem.
# Build:   docker buildx build --platform linux/amd64,linux/arm64 -t notible-server .
# Guide:   docs/docker.md
#
# Node is pinned to an exact release and image digest. The server needs
# node:sqlite and TypeScript type stripping, both stable from 24.16. Bump
# NODE_VERSION and NODE_DIGEST together (docs/docker.md, "Updating Node").
ARG NODE_VERSION=24.24.0
ARG NODE_DIGEST=sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6

# ---- dependencies ------------------------------------------------------------
# Production dependencies are plain JavaScript (no native modules), so this
# stage runs on the build machine's own platform even for an arm64 image.
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-trixie-slim@${NODE_DIGEST} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm cache clean --force

# ---- runtime -----------------------------------------------------------------
FROM node:${NODE_VERSION}-trixie-slim@${NODE_DIGEST}

ARG VERSION=dev
ARG REVISION=unknown
ARG CREATED=unknown
LABEL org.opencontainers.image.title="Notible Server" \
      org.opencontainers.image.description="Self-hosted sync server for client-encrypted Notible workspaces" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.created="${CREATED}" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.source="https://github.com/prejas3/notible-server" \
      org.opencontainers.image.documentation="https://github.com/prejas3/notible-server/blob/main/docs/docker.md" \
      org.opencontainers.image.base.name="docker.io/library/node:${NODE_VERSION}-trixie-slim"

# Refresh the base digest for Debian security fixes (see docs/releases.md).
# Keep Debian copyright files, including those installed with tini.
# tini reaps and forwards signals as PID 1. npm, npx, corepack and yarn are
# not needed at run time, so they leave the image (and its scan surface).
# The service user owns only /data and /backups; the app stays root-owned.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini=0.19.0-3+b8 \
 && test -s /usr/share/doc/tini/copyright \
 && test -s /usr/share/doc/base-files/copyright \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* \
 && groupadd --system --gid 10001 notible \
 && useradd --system --uid 10001 --gid notible --home-dir /data --no-create-home \
           --shell /usr/sbin/nologin notible \
 && mkdir -p /data /backups \
 && chown notible:notible /data /backups \
 && chmod 0700 /data /backups

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
# .dockerignore lets only package.json, package-lock.json, LICENSE and src/
# through: no tests, docs, data, certificates or secrets. The admin panel's
# built bundle ships inside src/.
COPY . .
# The CLI as `notible-server`. A wrapper, not a symlink to cli.ts, so a
# checkout with CRLF line endings cannot break the shebang.
RUN printf '#!/bin/sh\nexec node /app/src/cli.ts "$@"\n' > /usr/local/bin/notible-server \
 && chmod 0755 /usr/local/bin/notible-server

# Container mode: listen on all interfaces inside the container and let the
# published ports decide who can reach them (docs/docker.md, "Exposure").
# Every other setting comes from the environment, a /run/secrets/notible_*
# file or /data/config.toml at run time. Nothing secret is baked in.
ENV NODE_ENV=production \
    NOTIBLE_DATA=/data \
    NOTIBLE_HOST=0.0.0.0 \
    NOTIBLE_ADMIN_HOST=0.0.0.0 \
    NOTIBLE_CONTAINER=true

VOLUME ["/data", "/backups"]
EXPOSE 7443 7444
USER 10001:10001

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "/app/src/healthcheck.ts"]

STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "/app/src/main.ts"]

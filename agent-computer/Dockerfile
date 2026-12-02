# The Bot's computer installs only the Playwright browser it launches.
#
# The image tag and Playwright dependency must be pinned to the same exact version. Bump both or
# neither.
FROM node:24.18.1-bookworm-slim AS node-toolchain
# npm carries its own copy of `tar`, and the one in this Node release is 7.5.15, which has a critical
# advisory (CVE-2026-59873, fixed in 7.5.19). npm 11.19.1 bundles tar ^7.5.22. The same line, and the
# same pin, as the root Dockerfile (tests/compose.test.ts keeps them equal); checked after, so a pin
# that stops delivering a fixed copy fails the build.
RUN npm install -g npm@11.19.1 \
  && node -e "const [major, minor, patch] = require('/usr/local/lib/node_modules/npm/node_modules/tar/package.json').version.split('.').map(Number); if (major !== 7 || minor < 5 || (minor === 5 && patch < 19)) { console.error('npm still bundles an old tar'); process.exit(1); } console.log('npm bundles tar 7.' + minor + '.' + patch)"
FROM oven/bun:1.3.14@sha256:e10577f0db68676a7024391c6e5cb4b879ebd17188ab750cf10024a6d700e5c4 AS bun-toolchain

FROM ubuntu:24.04

# The Bun image digest pins the amd64/arm64 release bytes, including if its tag changes.
ARG PLAYWRIGHT_VERSION=1.62.1
ENV BUN_INSTALL=/usr/local
ENV PATH="/usr/local/bin:${PATH}"
ENV DEBIAN_FRONTEND=noninteractive
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=node-toolchain /usr/local /usr/local
COPY --from=bun-toolchain /usr/local/bin/bun /usr/local/bin/bun
# Ubuntu's own package server, or Ubuntu's official mirror when it does not answer, for each step
# below that installs packages (docker/apt-sources-fallback).
COPY --chmod=0755 docker/apt-sources-fallback /usr/local/sbin/apt-sources-fallback
RUN apt-sources-fallback update && apt-get install -y --no-install-recommends \
      ca-certificates curl unzip xz-utils \
  && ln -s bun /usr/local/bin/bunx \
  && bunx --bun "playwright@${PLAYWRIGHT_VERSION}" install --with-deps chromium \
  && apt-sources-fallback restore \
  && rm -rf /root/.cache /tmp/* /var/lib/apt/lists/*

WORKDIR /app
# The lockfile as well as the manifest: `--frozen-lockfile` with no lockfile present resolves afresh
# and exits 0, so the file has to be here for the flag to mean anything.
COPY agent-computer/package.json agent-computer/bun.lock ./
RUN bun install --frozen-lockfile

COPY agent-computer/src ./src

# Durable working directory. Bot-produced files that must survive replacement live here.
RUN mkdir -p /workspace
ENV WORKSPACE_DIR=/workspace

ENV PORT=4100
EXPOSE 4100
# Readiness is exposed through Docker health so the supervisor need not know the network route.
HEALTHCHECK --interval=2s --timeout=3s --start-period=2s --retries=30 \
  CMD bun -e "const r = await fetch('http://localhost:4100/health'); process.exit(r.ok ? 0 : 1)"

CMD ["bun", "src/index.ts"]

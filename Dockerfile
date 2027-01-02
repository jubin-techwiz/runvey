# syntax=docker/dockerfile:1.7
# Runvey container image: build with pnpm, run only compiled output as a non-root user.

ARG NODE_IMAGE=node:24-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CI=true
RUN corepack enable
WORKDIR /repo

# Download every package in the lockfile once; later stages install offline from this store.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm fetch --frozen-lockfile

FROM deps AS build
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --offline --frozen-lockfile && pnpm build
# A self-contained server folder with production dependencies only.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @runvey/server deploy --prod --legacy /out

FROM ${NODE_IMAGE} AS runtime
LABEL org.opencontainers.image.title="Runvey" \
      org.opencontainers.image.description="Self-hosted API and browser testing with AI help" \
      org.opencontainers.image.source="https://github.com/jubin-techwiz/runvey" \
      org.opencontainers.image.licenses="AGPL-3.0-only"
ENV NODE_ENV=production \
    SERVE_WEB=true \
    PORT=4000 \
    WEB_DIST_DIR=/app/web \
    RUNVEY_DATA_DIR=/data \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN groupadd --system --gid 10001 runvey \
 && useradd --system --uid 10001 --gid runvey --no-create-home --shell /usr/sbin/nologin runvey \
 && mkdir /data && chown runvey:runvey /data && chmod 700 /data
# The only place the server writes (files and, if none is configured, the encryption key).
# Mount a named volume here and back it up with the database.
VOLUME ["/data"]
WORKDIR /app
# Files stay owned by root: the runvey user can read the app but not change it.
COPY --from=build /out/ ./
# Chromium for browser steps, from the Playwright release the server is pinned to, with the
# system libraries it needs. Installed as root and readable by everyone, so the runvey user can run
# it but not change it. --no-shell skips the separate headless shell: Runvey runs full Chromium.
RUN node node_modules/playwright-core/cli.js install --with-deps --no-shell chromium \
 && rm -rf /var/lib/apt/lists/* \
 && chmod -R a+rX /ms-playwright
COPY --from=build /repo/apps/web/dist ./web
# The pipeline script, served at /api/ci/runvey-ci.sh.
COPY --from=build /repo/scripts/runvey-ci.sh ./scripts/runvey-ci.sh
# Release notes for Help → What's new.
COPY CHANGELOG.md LICENSE ./
USER 10001:10001
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]

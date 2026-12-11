# Web app image (C8). Built by CI, pulled by the VPS. Runs as the unprivileged "node" user.
FROM node:22-bookworm-slim AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @seo/core build && pnpm --filter @seo/backend build && pnpm --filter @seo/web build
# Runtime = one bundled server file + the web UI + better-sqlite3 (ships prebuilt binaries, no compiler needed).
RUN mkdir /out && cp apps/backend/dist/server.cjs /out/ && cp -r apps/web/dist /out/public \
 && node -e "const v=require('./apps/backend/package.json').dependencies['better-sqlite3'];require('fs').writeFileSync('/out/package.json',JSON.stringify({private:true,dependencies:{'better-sqlite3':v}}))" \
 && cd /out && npm install --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:22-bookworm-slim
LABEL org.opencontainers.image.source="https://github.com/haipham1893-source/seo-manager"
WORKDIR /app
COPY --from=build /out /app
# Claude Code CLI: writes articles with the boss's Max plan token (D13). Pinned; auto-update off at runtime.
ARG CLAUDE_CODE_VERSION=2.1.341
RUN npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} --no-audit --no-fund && claude --version && npm cache clean --force
RUN mkdir -p /data && chown node:node /data
ARG APP_VERSION=dev
ENV NODE_ENV=production SEO_DATA_DIR=/data SEO_HOST=0.0.0.0 SEO_PORT=3000 SEO_PUBLIC_DIR=/app/public SEO_LOG_STDERR=1 \
    SEO_APP_VERSION=$APP_VERSION DISABLE_AUTOUPDATER=1
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.cjs"]

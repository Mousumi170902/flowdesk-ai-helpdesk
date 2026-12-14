# syntax=docker/dockerfile:1

# One container that serves the web app and the API from the same origin, for
# hosts that run a single service (the hosted demo uses this via render.yaml).
# `docker compose up` runs the full stack instead: nginx, API, AI service, Postgres.

FROM node:24-slim AS web
WORKDIR /web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web ./
RUN npx ng build

FROM node:24-slim AS api
WORKDIR /api
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json ./
COPY apps/api/src ./src
RUN npm run build

FROM node:24-alpine
ENV NODE_ENV=production PORT=10000 UPLOAD_DIR=/data/uploads WEB_DIR=/app/web
WORKDIR /app
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=api /api/dist ./dist
COPY apps/api/migrations ./migrations
COPY --from=web /web/dist/web/browser ./web
RUN mkdir -p /data/uploads && chown node:node /data/uploads
USER node
EXPOSE 10000
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=5 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" || exit 1
CMD ["node", "dist/index.js"]

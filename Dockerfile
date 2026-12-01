# syntax=docker/dockerfile:1
# One image = API + built web app. Compiled `node dist/`, runtime deps only, HEALTHCHECK.

# ---------- 1) build the web dashboard + guardian page ----------
FROM node:24-alpine AS web
WORKDIR /web
COPY apps/web/package*.json ./
RUN npm ci
COPY apps/web ./
RUN npm run build

# ---------- 2) compile the API (full deps: typescript, prisma generate) ----------
FROM node:24-alpine AS build
RUN apk add --no-cache openssl
WORKDIR /app
COPY apps/api/package*.json ./
RUN npm ci
COPY apps/api ./
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npx prisma generate && npm run build

# ---------- 3) runtime dependencies only ----------
FROM node:24-alpine AS deps
RUN apk add --no-cache openssl
WORKDIR /app
COPY apps/api/package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# ---------- 4) runtime ----------
FROM node:24-alpine
RUN apk add --no-cache openssl tini
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --chown=node:node apps/api/package.json apps/api/prisma.config.ts ./
COPY --chown=node:node apps/api/prisma ./prisma
COPY --chown=node:node apps/api/scripts ./scripts
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
# dist/ includes the compiled Prisma client (src/generated → dist/generated).
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=web --chown=node:node /web/dist ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["sh", "scripts/start.sh"]

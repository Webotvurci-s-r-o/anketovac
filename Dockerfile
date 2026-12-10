# Anketovač — produkční image. Server běží přímo z TypeScriptu (Node 26 type stripping), frontend se staví ve fázi build.
# Build:  docker build -t anketovac .
# Běh:    docker compose up -d   (viz docker-compose.yml a README, sekce Docker)
#
# Verze je připnutá na konkrétní vydání Node (tag; digest neověřený offline — při aktualizaci ho můžeš doplnit
# `docker buildx imagetools inspect node:26.15.0-slim` → FROM node:26.15.0-slim@sha256:…). Aktualizuj řízeně.
ARG NODE_IMAGE=node:26.15.0-slim

# --- 1) build: závislosti + vite build frontendu --------------------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# --- 2) produkční závislosti (bez dev balíčků) ----------------------------------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# --- 3) runtime ----------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/app/data/anketovac.db \
    ADMIN_TOKEN_FILE=/app/data/admin-token \
    TUNNEL=off
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
COPY --chown=node:node bin ./bin
COPY --chown=node:node src ./src
COPY --chown=node:node assets ./assets
COPY --chown=node:node docs/priklad-kviz.json ./docs/priklad-kviz.json
# Jen veřejné kvízy z repa (soukromé jsou v .dockerignore); vlastní kvízy připoj jako volume (docker-compose.yml).
COPY --chown=node:node quizzes ./quizzes
RUN mkdir -p /app/data && chown node:node /app/data && chmod 700 /app/data
USER node
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
STOPSIGNAL SIGTERM
CMD ["node", "src/server/index.ts"]

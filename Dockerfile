FROM node:22-slim AS builder

WORKDIR /app

# Copy package manifests first for layer caching
COPY package.json ./
COPY server/package*.json ./server/
COPY web/package*.json ./web/

RUN npm --prefix server ci && npm --prefix web ci

# Copy sources and dataset
COPY data ./data
COPY server ./server
COPY web ./web
COPY evals ./evals

RUN npm --prefix web run build && npm --prefix server run build

FROM node:22-slim AS runner

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV DATABASE_PATH=/app/data_store/twiggy.db

RUN mkdir -p /app/data_store

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/data ./data
COPY --from=builder /app/server/package*.json ./server/
COPY --from=builder /app/server/node_modules ./server/node_modules
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/web/dist ./web/dist

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/dist/index.js"]

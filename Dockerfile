# SemakBelian backend + static frontend build
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json ./
COPY package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci

COPY shared/ shared/
COPY backend/ backend/
COPY frontend/ frontend/

RUN npm run build --workspace backend \
 && npm run build --workspace frontend

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
# Fewer malloc arenas: OCR and PDF rendering run on several threads, and without this the
# process keeps memory it no longer uses (measured: 445 MiB vs 296 MiB after repeated OCR).
ENV MALLOC_ARENA_MAX=2
ENV HOST=0.0.0.0
COPY --from=build /app /app
EXPOSE 3001
WORKDIR /app/backend
CMD ["node", "dist/backend/src/index.js"]

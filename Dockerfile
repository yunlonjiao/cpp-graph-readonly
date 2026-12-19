FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production \
    READ_ONLY=1 \
    MAX_CACHED_EVENTS=1 \
    HOST=0.0.0.0 \
    PORT=43210

COPY cpp-search/server.mjs ./cpp-search/server.mjs
COPY cpp-search/public ./cpp-search/public
COPY cpp-search/graph.json ./cpp-search/graph.json
COPY cpp-search/tags.json ./cpp-search/tags.json
COPY cpp-search/streets.json ./cpp-search/streets.json

COPY datasets-lite ./datasets-lite
COPY datasets/cp28/manifest.json ./datasets/cp28/manifest.json
COPY datasets/cp29/manifest.json ./datasets/cp29/manifest.json
COPY datasets/cp30/manifest.json ./datasets/cp30/manifest.json
COPY datasets/cp31/manifest.json ./datasets/cp31/manifest.json
COPY datasets/cp32/manifest.json ./datasets/cp32/manifest.json
COPY datasets/cp33/manifest.json ./datasets/cp33/manifest.json

EXPOSE 43210
HEALTHCHECK --interval=30s --timeout=5s --start-period=35s --retries=3 \
  CMD wget -q -O - http://127.0.0.1:43210/api/health || exit 1

CMD ["node", "--expose-gc", "--max-old-space-size=256", "--max-semi-space-size=8", "--optimize-for-size", "cpp-search/server.mjs"]

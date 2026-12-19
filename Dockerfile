FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production \
    READ_ONLY=1 \
    EVENT_KEYS=cp33 \
    NODE_OPTIONS="--max-old-space-size=320" \
    HOST=0.0.0.0 \
    PORT=43210

COPY cpp-search/server.mjs ./cpp-search/server.mjs
COPY cpp-search/public ./cpp-search/public
COPY cpp-search/graph.json ./cpp-search/graph.json
COPY cpp-search/tags.json ./cpp-search/tags.json
COPY cpp-search/streets.json ./cpp-search/streets.json

COPY datasets/cp28 ./datasets/cp28
COPY datasets/cp29 ./datasets/cp29
COPY datasets/cp30 ./datasets/cp30
COPY datasets/cp31 ./datasets/cp31
COPY datasets/cp32 ./datasets/cp32
COPY datasets/cp33 ./datasets/cp33

EXPOSE 43210
HEALTHCHECK --interval=30s --timeout=5s --start-period=35s --retries=3 \
  CMD wget -q -O - http://127.0.0.1:43210/api/health || exit 1

CMD ["node", "cpp-search/server.mjs"]

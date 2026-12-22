# Napture Sync server. Light Node image, no npm dependencies.
FROM node:22-alpine

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8790 \
    DATA_DIR=/data

WORKDIR /app

# Only the files the server needs at runtime.
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public

RUN mkdir -p /data && chown node:node /data

# The image ships an unprivileged "node" user. Only /data is written.
USER node

VOLUME ["/data"]
EXPOSE 8790

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8790/api/healthz || exit 1

CMD ["node", "server.js"]

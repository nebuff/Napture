# Napture report page. Light Node image, no npm dependencies.
FROM node:22-alpine

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787

WORKDIR /app

# Only the files the server needs at runtime.
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public

# The image ships an unprivileged "node" user. Nothing is written to disk.
USER node

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8787/healthz || exit 1

CMD ["node", "server.js"]

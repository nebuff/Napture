# Napture Sync server

Small encrypted locker and front page for Napture Sync v1. Plain Node.js, no
npm dependencies.

The same container serves a small static page at `/` and the whole sync API
under `/api`. No API route lives at the bare root. The API keeps one pair row
per linked pair (pair id, two device names, last entry number, last used time)
and the encrypted change pieces waiting to be picked up. While a link waits, it
keeps a lookup value and a slow salted verifier, which are cleared on claim. It
never receives the link code, the encryption key or plaintext. Pieces are dropped once both computers confirm
them. Pairs expire after 8 months without a sync.

## Run on the iMac with Docker

```sh
cd SyncServer
docker compose up -d --build
```

The server listens on `127.0.0.1:8790` on the host. The front page is at
`http://127.0.0.1:8790/`. The separate sync privacy policy is at
`http://127.0.0.1:8790/privacy`. The API is under `http://127.0.0.1:8790/api`. Its data
lives in the `sync-data` Docker volume (JSON file `sync.json`). Check the health
endpoint:

```sh
curl http://127.0.0.1:8790/api/healthz
```

Stop it with:

```sh
docker compose down
```

## Test locally

From the repo root, start the server without Docker:

```sh
npm run sync-server
```

In a development window started with `npm start`, type `sync:local` in the
dev console to use `http://127.0.0.1:8790/api` for that run only. The setting is
not saved and clears when Napture closes. Use `sync:status` to check it and
`sync:default` to go back.

## cloudflared rule for sync.napture.xyz

Add one public hostname in the Cloudflare Zero Trust tunnel for this iMac:

- Subdomain: `sync`
- Domain: `napture.xyz`
- Service: `http://127.0.0.1:8790`

Or in `~/.cloudflared/config.yml`:

```yaml
ingress:
  - hostname: sync.napture.xyz
    service: http://127.0.0.1:8790
```

One rule covers both the front page and the API, because they share the host:
`https://sync.napture.xyz/` serves the page and `https://sync.napture.xyz/api/...`
serves the sync API. Restart cloudflared after the change. The browser's
default sync server is `https://sync.napture.xyz/api`; users can change it in
Settings.

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Listen address inside the container |
| `PORT` | `8790` | Listen port inside the container |
| `DATA_DIR` | `/data` | Folder for `sync.json` |
| `PAIR_TTL_DAYS` | `240` | Days without a sync before a pair is broken |
| `LINK_TTL_MS` | `600000` | Life time of an unused link code (10 minutes) |
| `CLEANUP_INTERVAL_MS` | `3600000` | Expired-pair cleanup timer interval |

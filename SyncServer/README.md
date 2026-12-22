# Napture Sync server

Small encrypted locker for Napture Sync v1. Plain Node.js, no npm dependencies.

It keeps one pair row per linked pair (pair id, two device names, last entry
number, last used time) and the encrypted change pieces waiting to be picked
up. It never receives the encryption key or plaintext. Pieces are dropped once
both computers confirm them. Pairs expire after 8 months without a sync.

## Run on the iMac with Docker

```sh
cd SyncServer
docker compose up -d --build
```

The server listens on `127.0.0.1:8790` on the host. Its data lives in the
`sync-data` Docker volume (JSON file `sync.json`). Check the health endpoint:

```sh
curl http://127.0.0.1:8790/healthz
```

Stop it with:

```sh
docker compose down
```

## cloudflared rule for sync.napture.xyz

Add a public hostname in the Cloudflare Zero Trust tunnel for this iMac:

- Subdomain: `sync`
- Domain: `napture.xyz`
- Service: `http://127.0.0.1:8790`

Or in `~/.cloudflared/config.yml`:

```yaml
ingress:
  - hostname: sync.napture.xyz
    service: http://127.0.0.1:8790
```

Then restart cloudflared. The browser's default sync server is
`https://sync.napture.xyz`; users can change it in Settings.

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Listen address inside the container |
| `PORT` | `8790` | Listen port inside the container |
| `DATA_DIR` | `/data` | Folder for `sync.json` |
| `PAIR_TTL_DAYS` | `240` | Days without a sync before a pair is broken |
| `LINK_TTL_MS` | `600000` | Life time of an unused link code (10 minutes) |
| `CLEANUP_INTERVAL_MS` | `3600000` | Expired-pair cleanup timer interval |

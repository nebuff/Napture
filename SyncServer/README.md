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
| `MAX_BODY_BYTES` | `8388608` | Maximum JSON request body size (8 MiB) |
| `MAX_ENTRY_BYTES` | `4194304` | Maximum size of one encrypted piece (4 MiB) |
| `MAX_PIECES_PER_REQUEST` | `500` | Maximum pieces accepted in one push |
| `MAX_PAGE_SIZE` | `500` | Maximum pieces returned in one pull page |
| `MAX_PAIRS` | `1000` | Maximum number of stored pairs |
| `MAX_PAIR_PIECES` | `50000` | Maximum waiting pieces per pair |
| `MAX_PAIR_BYTES` | `67108864` | Maximum waiting piece bytes per pair (64 MiB) |
| `MAX_TOTAL_BYTES` | `536870912` | Maximum waiting piece bytes on disk (512 MiB) |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Time window for the in-memory rate counters |
| `RATE_LIMIT_CREATE_PER_IP` | `30` | Pair creations per IP per window |
| `RATE_LIMIT_JOIN_PER_IP` | `60` | Join attempts per IP per window |
| `RATE_LIMIT_PUSH_PER_PAIR` | `600` | Push requests per pair per window |
| `RATE_LIMIT_PUSH_PER_IP` | `600` | Push requests per IP per window |
| `RATE_LIMIT_PULL_PER_PAIR` | `300` | Pull requests per pair per window |
| `RATE_LIMIT_PULL_PER_IP` | `300` | Pull requests per IP per window |
| `RATE_LIMIT_CONFIRM_PER_PAIR` | `300` | Confirm requests per pair per window |
| `RATE_LIMIT_CONFIRM_PER_IP` | `300` | Confirm requests per IP per window |
| `RATE_LIMIT_UNLINK_PER_PAIR` | `30` | Unlink requests per pair per window |
| `RATE_LIMIT_UNLINK_PER_IP` | `30` | Unlink requests per IP per window |

## Limits and quotas

The server keeps counters in memory and resets them after each window. A
request over a rate limit gets `429` with `{ "error": "rate_limited" }`. A big
first sync is split by the client into batches, so the default push and pull
limits do not stop a normal first sync.

A request body over `MAX_BODY_BYTES` gets `413`, a piece over
`MAX_ENTRY_BYTES` gets `413` with `{ "error": "entry_too_large" }`, and more
than `MAX_PIECES_PER_REQUEST` pieces get `400` with
`{ "error": "too_many_entries" }`. Pull requests keep the `since` and `limit`
fields, and one page never returns more than `MAX_PAGE_SIZE` pieces.

Quota errors are `409` with a short JSON reason:

- `{ "error": "pair_limit" }` when `MAX_PAIRS` is reached.
- `{ "error": "pair_quota_exceeded", "reason": "pieces" }` when a pair has
  `MAX_PAIR_PIECES` waiting pieces.
- `{ "error": "pair_quota_exceeded", "reason": "bytes" }` when a pair has
  `MAX_PAIR_BYTES` waiting piece bytes.
- `{ "error": "storage_full" }` when `MAX_TOTAL_BYTES` is reached for a new
  pair or a push.

Confirming pieces and cleaning up expired pairs free their space, so the quota
counts go down again.

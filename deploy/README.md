# Production deploy (2 GB Lightsail box)

Stack: `mongodb`, `redis`, `api`, `analytics`, `stock`, `caddy` on one Docker
network (`stratyix_internal`). Only `caddy` publishes ports (80/443, TLS via
Let's Encrypt); `api` and `stock` have no published port. Caddy proxies to
`api:3001` (WebSocket upgrades included) and the API reaches the stock service
at `http://stock:8000`.

Container memory caps total 1750 MiB (450 mongodb + 160 redis + 300 api +
450 analytics + 350 stock + 40 caddy). Against 2048 MiB that leaves about
300 MiB nominal for the OS and dockerd, and less in practice (the kernel and
Lightsail agent take a share of the "2 GB"). That is tight: it works only
because the caps are ceilings (idle use is far lower, see `MEMORY.md`) and the
2 GB swapfile absorbs spikes. There is no spare room for another service; do
not raise a cap without lowering another. Re-check `free -m` after deploy.

Layout assumption: `ggomruk_api_server/`, `ggomruk_analytics/` and
`ggomruk_stock_server/` are sibling directories (the analytics and stock images
are built from `../../ggomruk_analytics` and `../../ggomruk_stock_server`).

## Environment and least privilege

One `deploy/.env.prod` (gitignored; copy `.env.prod.example`) is passed to
compose with `--env-file`. It is not given to containers wholesale:
each service's `environment:` block in `docker-compose.prod.yml` lists only the
keys it needs, so for example `stock` never receives `JWT_SECRET`,
`JWT_REFRESH_SECRET`, `GOOGLE_*` or `BINANCE_*`, and `mongodb`/`redis` get only
their own credentials. Mongo/Redis connection strings are assembled in compose
from `MONGO_INITDB_ROOT_*` and `REDIS_PASSWORD`, so there is one place to set
each password. Generate every secret with `openssl rand -hex 32` (hex needs no
URL-encoding inside the URIs); single-quote any value containing `$`.

Not done: dedicated least-privilege Mongo users. `api`, `analytics` and `stock`
all connect as the root user; per-service users (readWrite on `stratyix`) are a
sensible follow-up.

- `stock` reads: `MONGO_URI`, `MONGO_DATABASE`, `REDIS_URL`,
  `INTERNAL_API_SECRET`, `FRED_API_KEY`, `EDGAR_IDENTITY`, `FINNHUB_API_KEY`,
  `ALPACA_API_KEY`, `ALPACA_API_SECRET`, `ALPACA_API_ENDPOINT`,
  `ANTHROPIC_API_KEY`. With `ENV=prod` it refuses to start if
  `INTERNAL_API_SECRET` is empty, shorter than 32 characters or a placeholder
  (`<...>`), or if the configured Mongo/Redis is unreachable (the restart
  policy retries until they are up). Its `/api/health` pings both live.
- `api` reads `INTERNAL_API_SECRET` (same rule, enforced by config validation)
  and `STOCK_API_URL=http://stock:8000` (fixed in compose).
- Authenticated `GET /api/v1/stocks/<rest>` on the API proxies to the stock
  service; if it is down the API returns 502 `stock_service_unavailable`, and
  504 `stock_service_timeout` if it does not answer within 50 s.
- Startup ordering: `mongodb` and `redis` have healthchecks and `api`,
  `analytics` and `stock` wait for them (`service_healthy`).
- Market ingest: with `INGEST_ENABLED=true` a symbol with no stored candle is
  backfilled for `INGEST_BACKFILL_DAYS` (default 30) of 1m candles, written page
  by page, resumable after a restart. Raise it deliberately; 30 days is roughly
  43k candles per symbol.
- All services rotate logs (`json-file`, 10 MB x 3).

## Order of operations

1. **Swap** (once per box, as root):
   `sudo ./deploy/setup-swap.sh` (idempotent; creates `/swapfile` 2G, adds it to
   `/etc/fstab`, sets `vm.swappiness=10`). Verify with `free -m`.
2. **DNS and firewall**: create a DNS `A` record `API_DOMAIN` (for example
   `api.stratyix.com`) pointing at the box's public IP, and open TCP 80 and
   443 in the Lightsail firewall (80 is required for the certificate
   challenge). Port 3001 no longer needs to be open; close it if it was.
3. **Env file**: `cp deploy/.env.prod.example deploy/.env.prod`, fill in every
   empty value and set `API_DOMAIN`. `.env.prod` is gitignored; values are
   injected at runtime and never baked into images.
4. **Compose up**:
   `docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml up -d --build`
5. Check: `docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml ps`,
   `curl https://$API_DOMAIN/api/v1/health`, `docker stats --no-stream`,
   `free -m`; record in `deploy/MEMORY.md`.

Note: MongoDB creates its root user only on the first start of an empty volume.

## Client on Vercel

- Client at `https://stratyix.com`, API at `https://api.stratyix.com`
  (`API_DOMAIN`). Caddy terminates TLS on 443 and proxies to `api:3001`, so the
  browser can call the API and open the socket.io WebSocket over HTTPS/WSS.
  The API runs with `trust proxy` = 1 hop, so rate limiting keys on the real
  client IP from `X-Forwarded-For`, not Caddy's address.
- In `.env.prod` set `CORS_ORIGIN=https://stratyix.com` and
  `CLIENT_URL=https://stratyix.com`. For multiple origins, comma-separate
  `CORS_ORIGIN`.
- `stratyix.com` and `api.stratyix.com` are same-site, so the `auth_token`
  cookie (`sameSite: 'lax'`) still flows on the `credentials: 'include'`
  exchange call in `client/app/auth/callback/page.tsx`.
- Vercel project env vars:
  - `NEXT_PUBLIC_API_URL=https://<API_DOMAIN>/api/v1`
  - `NEXT_PUBLIC_WS_URL=https://<API_DOMAIN>`
- Update the Google OAuth redirect URI to match `GOOGLE_CALLBACK_URL`.

## Cutover from the old deployment

The old `ggomruk_api_server/docker-compose.yml` publishes Mongo on host port
27018 and Redis on 6379 with a default password that is committed to git, and
the old data-server process ingests the same market data. Run both stacks at
once and you get double ingest and port conflicts, so cut over explicitly.

1. **Stop the writers.** Stop the old data-server process (systemd unit,
   pm2 or screen, whichever runs it) and the old API. Leave the old Mongo up
   only long enough to dump it.
2. **Migrate data, or start fresh on purpose.**
   Migrate (old Mongo container name shown as `old_mongo`; adjust):

   ```
   docker exec old_mongo mongodump --username admin --password '<OLD_PASSWORD>' \
     --authenticationDatabase admin --db stratyix --archive --gzip > stratyix.archive.gz
   docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml up -d mongodb
   docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml exec -T mongodb \
     sh -c 'mongorestore --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" \
     --authenticationDatabase admin --archive --gzip' < stratyix.archive.gz
   ```

   Or skip the restore and let the stack rebuild: market candles refill from
   Binance (`INGEST_BACKFILL_DAYS`) and users must register again.
   Caveats when restoring: (a) the new 90-day TTL index on on-chain documents
   is created at first build and deletes on-chain docs older than 90 days
   right away; (b) on-chain docs in the old shape (`btc`/`eth`,
   `exchangeName`) are not migrated to the new shape, so expect old rows to be
   ignored or purged.
3. **Start the new stack** (Order of operations above) and verify
   `https://<API_DOMAIN>/api/v1/health`.
4. **Retire the old stack**: `docker compose down` in the old directory (keep
   its volume until you trust the new data), and close host ports 27018, 6379
   and 3001 in the Lightsail firewall.
5. **Rotate secrets.** If the old Mongo/Redis ports were ever reachable from
   the internet or the default password was in use, treat that password as
   exposed: the new stack uses fresh values from `openssl rand -hex 32`, and
   old JWT secrets should be rotated too (this signs everyone out).

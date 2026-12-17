# Production deploy (2 GB Lightsail box)

Stack: `redis`, `api`, `analytics`, `stock`, `caddy` on one Docker network
(`stratyix_internal`). MongoDB is **MongoDB Atlas**, not a container: `api`,
`analytics` and `stock` all connect with the same `MONGO_URI` from `.env.prod`. Only `caddy` publishes ports (80/443, TLS via
Let's Encrypt); `api` and `stock` have no published port. Caddy proxies to
`api:3001` (WebSocket upgrades included) and the API reaches the stock service
at `http://stock:8000`.

Container memory caps total 1324 MiB (160 redis + 300 api + 450 analytics +
350 stock + 64 caddy). With MongoDB on Atlas, about 720 MiB of the 2048 MiB is
left nominally for the OS and dockerd (less in practice: the kernel and the
Lightsail agent take a share of the "2 GB"). The caps are ceilings (idle use is
far lower, see `MEMORY.md`, whose older measurements include a local mongodb
container) and the 2 GB swapfile absorbs spikes. Raise a cap deliberately and
re-check `free -m` after deploy.

Layout assumption: `ggomruk_api_server/`, `ggomruk_analytics/` and
`ggomruk_stock_server/` are sibling directories (the analytics and stock images
are built from `../../ggomruk_analytics` and `../../ggomruk_stock_server`).

## Environment and least privilege

One `deploy/.env.prod` (gitignored; copy `.env.prod.example`) is passed to
compose with `--env-file`. It is not given to containers wholesale:
each service's `environment:` block in `docker-compose.prod.yml` lists only the
keys it needs, so for example `stock` never receives `JWT_SECRET`,
`JWT_REFRESH_SECRET`, `GOOGLE_*` or `BINANCE_*`, and `redis` gets only its own
password. The Redis URL is assembled in compose from `REDIS_PASSWORD`, so there
is one place to set it. Generate every secret with `openssl rand -hex 32` (hex
needs no URL-encoding); single-quote any value containing `$`.

MongoDB Atlas: `MONGO_URI` is the Atlas driver string
(`mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority`);
`MONGO_DATABASE` (default `stratyix`) names the database, and the API passes it
as `dbName`, so the URI needs no database path. Use an Atlas database user
with `readWrite` on that database, not an Atlas admin, and URL-encode special
characters in its password. Atlas > Network Access must allow the box's
Lightsail **static IP**, or every service fails to connect. All three services
share one user; per-service users are a sensible follow-up.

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
- Startup ordering: `redis` has a healthcheck and `api`, `analytics` and
  `stock` wait for it (`service_healthy`). Atlas is external, so a wrong
  `MONGO_URI` or a missing IP allowlist entry shows up as connection errors
  in their logs (the stock service exits and is restarted until it connects).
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
3. **Atlas**: in Atlas > Network Access, add the box's Lightsail static IP.
   In Database Access, use a user with `readWrite` on `stratyix`. Copy the
   driver connection string (Connect > Drivers) for `MONGO_URI`.
4. **Env file**: `cp deploy/.env.prod.example deploy/.env.prod`, fill in every
   empty value, set `MONGO_URI` and `API_DOMAIN`. `.env.prod` is gitignored; values are
   injected at runtime and never baked into images.
5. **Compose up**:
   `docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml up -d --build`
6. Check: `docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml ps`,
   `curl https://$API_DOMAIN/api/v1/health`, `docker stats --no-stream`,
   `free -m`; record in `deploy/MEMORY.md`.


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

The old `ggomruk_api_server/docker-compose.yml` publishes a local Mongo on host
port 27018 and Redis on 6379 with a default password that is committed to git, and
the old data-server process ingests the same market data. Run both stacks at
once and you get double ingest and port conflicts, so cut over explicitly.

1. **Stop the writers.** Stop the old data-server process (systemd unit,
   pm2 or screen, whichever runs it) and the old API, so nothing writes to the
   database during the switch.
2. **Data.** If the old deployment already used this Atlas cluster, there is
   nothing to migrate: point `MONGO_URI` at the same cluster and database.
   If the data is in an old self-hosted Mongo container (`old_mongo`; adjust),
   copy it into Atlas:

   ```
   docker exec old_mongo mongodump --username admin --password '<OLD_PASSWORD>' \
     --authenticationDatabase admin --db stratyix --archive --gzip > stratyix.archive.gz
   docker exec -i old_mongo mongorestore \
     --uri 'mongodb+srv://<user>:<password>@<cluster>.mongodb.net' \
     --archive --gzip < stratyix.archive.gz
   ```

   Or start fresh on purpose: market candles refill from Binance
   (`INGEST_BACKFILL_DAYS`) and users must register again.
   Caveats with existing data: (a) the 90-day TTL index on on-chain documents
   is created at first start and deletes on-chain docs older than 90 days
   right away; (b) on-chain docs in the old shape (`btc`/`eth`,
   `exchangeName`) are not migrated to the new shape, so expect old rows to be
   ignored or purged.
3. **Start the new stack** (Order of operations above) and verify
   `https://<API_DOMAIN>/api/v1/health`.
4. **Retire the old stack**: `docker compose down` in the old directory (keep
   any old Mongo volume until you trust the data in Atlas), and close host
   ports 27018, 6379 and 3001 in the Lightsail firewall.
5. **Rotate secrets.** If the old Mongo/Redis ports were ever reachable from
   the internet or the default password was in use, treat that password as
   exposed: the new stack uses fresh values from `openssl rand -hex 32`, and
   old JWT secrets should be rotated too (this signs everyone out). If an
   Atlas password was ever committed or shared in plain text, rotate it in
   Atlas > Database Access.

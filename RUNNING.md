# Stratyix: how it fits together, how to run it, how to deploy it

This is the one-page map of the whole Stratyix system. It covers what each
repository is, how to run everything on your laptop, how to deploy to the
Lightsail box, and how to connect to the databases. The deep production
details (memory budget, least-privilege env, cutover from the old stack) live
in [`deploy/README.md`](deploy/README.md); this page links to it rather than
repeating it.

## 1. The story so far

Stratyix started as a crypto backtesting platform: a NestJS API, a Python
backtesting worker, a Next.js client, and a separate Node "data server" that
pulled Binance candles into MongoDB.

In December 2026 two things changed:

1. **The data server was merged into the API.** Market ingest now runs inside
   `ggomruk_api_server` (`src/ingest`), switched on with `INGEST_ENABLED=true`.
   `ggomruk_data_server` is archived; **do not run it**. Running both would
   ingest everything twice.
2. **Cherry Picker (stock analysis) was merged in** as a new service,
   `ggomruk_stock_server`. It is the Cherry Picker code with the screener,
   Telegram user sessions, Ollama and **Postgres removed** (see section 6).
   It is never exposed to the internet: the browser talks to the API, and the
   API forwards `/api/v1/stocks/*` to it after checking the user's login.

The design behind this is in the integration spec
(`docs/superpowers/specs/2026-12-15-cherry-picker-integration-design.md` in the
local `stratyix` folder, which is not a git repository).

## 2. The pieces

| Repository | Language | Port (local) | Role |
|---|---|---|---|
| `client` | Next.js 16 / React 19 | 3000 | The website. Deployed on **Vercel** |
| `ggomruk_api_server` | NestJS 11 | 3001 | Main backend: auth (JWT, Google), backtest requests, alerts, Socket.IO, Binance ingest, gateway to the stock service. Owns the production compose file |
| `ggomruk_analytics` | Python | 8765 | Backtest worker. Takes jobs from Redis, runs them, writes results to MongoDB, publishes progress |
| `ggomruk_stock_server` | Python 3.13 / FastAPI (uv) | 8000 | Stock analysis. Internal only; requires `X-Internal-Secret` from the API. Private repo |
| `ggomruk_data_server` | Node | none | **Archived.** Merged into the API |
| MongoDB | | 27018 (local) | Durable data: users, candles, backtests, results, alerts, stock data. **Local:** Docker container. **Production:** MongoDB Atlas |
| Redis 7 | | 6380 | Job queue + pub/sub between API and analytics, caches, per-user daily quotas |

```
Browser ──HTTPS──► Caddy ──► API (NestJS) ──┬──► MongoDB (Atlas in prod)
 (Vercel)                     │   ▲          ├──► Redis ◄──► Analytics worker
                              │   │ Socket.IO│
                              └──►└──────────┴──► Stock service (internal only)
```

Analytics and the stock service also connect to MongoDB directly (same
database), not through the API.

Request flow for a backtest: the client `POST`s `/api/v1/backtest/run` → the
API saves it and publishes a task to Redis → the analytics worker runs it and
stores the result in MongoDB → progress and the result reach the browser over
Socket.IO.

All repositories must sit **side by side in one folder** (the production compose
builds `../../ggomruk_analytics` and `../../ggomruk_stock_server` relative to
`ggomruk_api_server/deploy`):

```
stratyix/
├── client/
├── ggomruk_api_server/
├── ggomruk_analytics/
└── ggomruk_stock_server/
```

## 3. Running locally

### One-time setup

```bash
# clone side by side (stock server is private; you need org access)
git clone https://github.com/ggomruk/client.git
git clone https://github.com/ggomruk/ggomruk_api_server.git
git clone https://github.com/ggomruk/ggomruk_analytics.git
git clone https://github.com/ggomruk/ggomruk_stock_server.git

cd ggomruk_api_server && npm install && cp .env.sample .env && cd ..
cd client && npm install && cp .env.sample .env && cd ..
cd ggomruk_analytics && python -m venv .venv && .venv/bin/pip install -r requirements.txt && cp .sample.env .env && cd ..
cd ggomruk_stock_server && uv sync && cp .env.template .env && cd ..
```

Fill in each `.env` (never commit them; all are gitignored):

- **API** `.env`: `DB_HOST=localhost`, `DB_PORT=27018`, `REDIS_HOST=localhost`,
  `REDIS_PORT=6380`, JWT secrets, `INGEST_ENABLED=true`,
  `STOCK_API_URL=http://localhost:8000`, `INTERNAL_API_SECRET=<same value as the stock server>`.
- **Analytics** `.env`: `MONGO_URI=mongodb://<user>:<pass>@localhost:27018`,
  `MONGO_DATABASE=stratyix`, `REDIS_HOST=localhost`, `REDIS_PORT=6380`.
- **Stock** `.env`: `ENV=dev`, `MONGO_URI` (same Mongo), `MONGO_DATABASE=stratyix_stock`
  (or `stratyix`), `REDIS_URL=redis://localhost:6380/1`,
  `INTERNAL_API_SECRET=<same as the API>`, plus the data keys you have
  (`FRED_API_KEY`, `FINNHUB_API_KEY`, `ALPACA_*`, `EDGAR_IDENTITY`, `ANTHROPIC_API_KEY`).
- **Client** `.env`: `NEXT_PUBLIC_API_URL=http://localhost:3001/api/v1`,
  `NEXT_PUBLIC_WS_URL=http://localhost:3001`.

### Every day: start 2 containers + 4 programs

```bash
# 1. databases (from ggomruk_api_server): MongoDB on 27018, Redis on 6380
docker compose up -d
```

Then one terminal each:

```bash
cd ggomruk_api_server && npm run start:dev        # 3001, auto-reloads
```

```bash
cd ggomruk_analytics && .venv/bin/python -u app.py  # no auto-reload: restart after code changes
```

```bash
cd ggomruk_stock_server && uv run uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

```bash
cd client && npm run dev                           # 3000, open http://localhost:3000
```

Quick checks:

```bash
curl http://localhost:3001/api/v1/health   # API
curl http://localhost:8000/healthz         # stock service (only open path)
```

If the stock service is down, everything else still works; only
`/api/v1/stocks/*` returns 502 `stock_service_unavailable`.

### Tests

```bash
cd ggomruk_api_server && npx jest             # unit tests
cd ggomruk_stock_server && uv run pytest -q
cd client && npx tsc --noEmit -p .
```

## 4. Deploying to Lightsail

**Where things run in production:**

- **Lightsail (2 GB RAM, Ubuntu):** Redis, API, analytics, stock and Caddy, all
  in Docker from one compose file. Only Caddy is reachable from the internet
  (ports 80/443); it gets a Let's Encrypt certificate automatically.
- **MongoDB Atlas:** the database. API, analytics and stock all use the same
  `MONGO_URI`.
- **Vercel:** the client.

Memory is the constraint: the container caps add up to about 1.3 GB (1324 MiB) on a 2048 MiB
box (MongoDB runs on Atlas, not on the box), plus a 2 GB swapfile. Read the budget in [`deploy/README.md`](deploy/README.md)
before changing any `mem_limit`.

### First deploy

1. **Connect to the box**: `ssh -i <your-lightsail-key>.pem ubuntu@<box-ip>`.
2. **Install Docker** (if missing): `curl -fsSL https://get.docker.com | sh`,
   then `sudo usermod -aG docker ubuntu` and log in again.
3. **Clone the repos side by side** (section 2 layout), e.g. into `~/stratyix`,
   and check out the branch you deploy (`feat/stock-integration` until it is
   merged, then `main`).
4. **Swap, once**: `cd ~/stratyix/ggomruk_api_server && sudo ./deploy/setup-swap.sh`, check `free -m`.
5. **DNS + firewall**: add an `A` record for your API domain (e.g.
   `api.stratyix.com`) pointing at the box's static IP. In the Lightsail
   console → Networking, open **80** and **443**; close **3001, 27018, 6379**
   if they were open.
6. **MongoDB Atlas**:
   - Lightsail console → Networking: attach a **static IP** to the instance
     (otherwise the IP changes on reboot and Atlas blocks it).
   - Atlas → Network Access → Add IP Address: the static IP.
   - Atlas → Database Access: a database user with `readWrite` on `stratyix`
     (not an Atlas admin).
   - Atlas → your cluster → Connect → Drivers: copy the `mongodb+srv://...`
     string and put your user's password in it (URL-encode characters like
     `@ : / ? # %`).
7. **Production env**: `cp deploy/.env.prod.example deploy/.env.prod` and fill
   every value:
   - `MONGO_URI` = the Atlas string, `MONGO_DATABASE=stratyix`. The database
     name comes from `MONGO_DATABASE`; the URI needs no `/stratyix` path.
   - `REDIS_PASSWORD`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_API_SECRET`:
     each from `openssl rand -hex 32`. `INTERNAL_API_SECRET` is one variable;
     compose gives the same value to API and stock.
   - `API_DOMAIN`, and `CLIENT_URL` / `CORS_ORIGIN` = your Vercel domain.
   - Wrap any value containing `$` in single quotes.
8. **Start**:

   ```bash
   docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml up -d --build
   ```

9. **Verify**:

   ```bash
   docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml ps
   curl https://<API_DOMAIN>/api/v1/health
   docker stats --no-stream && free -m
   ```

10. **Vercel**: set `NEXT_PUBLIC_API_URL=https://<API_DOMAIN>/api/v1` and
   `NEXT_PUBLIC_WS_URL=https://<API_DOMAIN>`, then redeploy. Update the Google
   OAuth redirect URI to match `GOOGLE_CALLBACK_URL`.

Moving from the old deployment (old API + data server)? Follow **Cutover from
the old deployment** in [`deploy/README.md`](deploy/README.md) first: stop the
old writers so nothing ingests twice, and rotate any exposed secrets. If the
old deployment already used the same Atlas database, there is no data to
migrate.

### Updating after a code change

```bash
cd ~/stratyix
for r in ggomruk_api_server ggomruk_analytics ggomruk_stock_server; do git -C $r pull; done
cd ggomruk_api_server
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml up -d --build
```

Rebuild one service only: append its name (`... up -d --build analytics`).
Logs: `docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml logs -f api`.
Every compose command needs both `--env-file` and `-f`, or it fails on missing variables.

## 5. Connecting to the databases

### Locally

- **MongoDB**: `mongodb://<user>:<pass>@localhost:27018/?authSource=admin`
  (user/password from the API `.env`: `DB_USERNAME` / `DB_PASSWORD`, default user `admin`).
  Works in MongoDB Compass or `mongosh`.
- **Redis**: `redis-cli -p 6380` (add `-a <password>` if your local Redis has one).

### In production (MongoDB Atlas)

- **Atlas web UI:** Atlas → your cluster → **Browse Collections** (Data
  Explorer). Quickest way to look at data; nothing to install.
- **MongoDB Compass / mongosh from your laptop:** use the same
  `mongodb+srv://...` string as `MONGO_URI`, but first add **your own IP** in
  Atlas → Network Access (remove it again afterwards). Prefer a read-only
  database user for browsing.

  ```bash
  mongosh "mongodb+srv://<cluster>.mongodb.net/stratyix" --username <user>
  ```

- **From the Lightsail box:** the services already connect; to check by hand,
  run `mongosh` with the same string from the box (its static IP is already
  allowlisted).

The database is `stratyix` (from `MONGO_DATABASE`). If you ever find
collections in a database called `test`, something connected without a
database name.

### Redis in production

Redis has **no public port** on purpose. Open a shell inside its container on
the box:

```bash
cd ~/stratyix/ggomruk_api_server
docker compose --env-file deploy/.env.prod -f deploy/docker-compose.prod.yml exec redis \
  sh -c 'redis-cli --no-auth-warning -a "$REDIS_PASSWORD"'
```

Never add a `ports:` entry for Redis in the production compose: that exposes it
to the internet.

## 6. "Where is Postgres?"

**Stratyix does not use Postgres anywhere**, locally or in production. The
only databases are MongoDB and Redis.

Postgres came from Cherry Picker, which stored two things in it: Telegram
digest settings and strategy-run history. When Cherry Picker was merged in,
those tables were redesigned as MongoDB collections scoped per user, and the
Postgres code (`asyncpg`, DDL) was deleted. v1 starts fresh: **no data is
migrated from Cherry Picker's Postgres**. MongoDB (Atlas) holds everything Cherry
Picker kept in Postgres.

If you see Postgres containers on your laptop (`pg`, `supabase_*`), they belong
to other projects, not Stratyix. Cherry Picker itself
(`/projects/cherry_picker`, standalone) still uses Postgres via its own
`DATABASE_URL`; that is separate from Stratyix.

## 7. Troubleshooting

| Symptom | Likely cause |
|---|---|
| Backtest stays "running" forever | Analytics worker not running, or it points at a different Redis than the API |
| Backtest metrics look stale after a code change | Analytics has no auto-reload; restart it |
| `/api/v1/stocks/*` returns 502 | Stock service down, or `STOCK_API_URL` wrong |
| `/api/v1/stocks/*` returns 401/403 from the stock service | `INTERNAL_API_SECRET` differs between API and stock |
| Stock service exits on start in prod | Secret empty/short/placeholder, or Mongo/Redis unreachable (it retries via the restart policy) |
| Duplicate candles / double ingest | The old data server is still running; stop it |
| Caddy cannot get a certificate | DNS `A` record not pointing at the box yet, or port 80 closed |
| Box becomes unresponsive | Memory: check `free -m` and `docker stats`; swap must be on |
| API/analytics/stock log `MongoServerSelectionError` or time out on start | The box's IP is not in Atlas → Network Access (or the instance has no static IP), or the password in `MONGO_URI` is wrong / not URL-encoded |
| Data lands in a database called `test` | `MONGO_DATABASE` missing; set it to `stratyix` |

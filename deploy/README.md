# Production deploy (2 GB Lightsail box)

Stack: `mongodb`, `redis`, `api`, `analytics` on one Docker network
(`stratyix_internal`). Only `api` publishes a port (3001). Container memory
caps total about 1.36 GB (450 + 160 + 300 + 450 MB); a 2 GB swapfile covers spikes.

Layout assumption: `ggomruk_api_server/` and `ggomruk_analytics/` are sibling
directories (the analytics image is built from `../../ggomruk_analytics`).

## Order of operations

1. **Swap** (once per box, as root):
   `sudo ./deploy/setup-swap.sh` (idempotent; creates `/swapfile` 2G, adds it to
   `/etc/fstab`, sets `vm.swappiness=10`). Verify with `free -m`.
2. **Env file**: `cp deploy/.env.prod.example deploy/.env.prod`, fill in every
   empty value. `.env.prod` is gitignored; secrets are read at runtime via
   `env_file` and never baked into images. Keep the Mongo password identical in
   `MONGO_INITDB_ROOT_PASSWORD`, `DB_PASSWORD`, `DB_URI` and `MONGO_URI`.
3. **Compose up**:
   `docker compose -f deploy/docker-compose.prod.yml up -d --build`
4. Check: `docker compose -f deploy/docker-compose.prod.yml ps`,
   `docker stats --no-stream`, `free -m`; record in `deploy/MEMORY.md`.

Note: MongoDB creates its root user only on the first start of an empty volume.

## Client on Vercel

- Client at `https://stratyix.com`, API at `https://api.stratyix.com`
  (point DNS and your TLS/reverse proxy at port 3001).
- In `.env.prod` set `CORS_ORIGIN=https://stratyix.com` and
  `CLIENT_URL=https://stratyix.com`. For multiple origins, comma-separate
  `CORS_ORIGIN`.
- `stratyix.com` and `api.stratyix.com` are same-site, so the `auth_token`
  cookie (`sameSite: 'lax'`) still flows on the `credentials: 'include'`
  exchange call in `client/app/auth/callback/page.tsx`.
- Vercel project env vars:
  - `NEXT_PUBLIC_API_URL=https://api.stratyix.com/api/v1`
  - `NEXT_PUBLIC_WS_URL=https://api.stratyix.com`
- Update the Google OAuth redirect URI to match `GOOGLE_CALLBACK_URL`.

# Multi-stage build: compile in the builder, ship only prod deps + dist.
# Secrets are never baked in; pass them at runtime via env_file / environment.
FROM node:24.11.1-alpine AS builder

WORKDIR /usr/src/app

# Full install (devDependencies needed for `nest build`)
COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# Production stage
FROM node:24.11.1-alpine

# wget for healthcheck
RUN apk add --no-cache wget

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /usr/src/app/dist ./dist

# Non-root user
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001 && \
    chown -R nodejs:nodejs /usr/src/app

USER nodejs

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3001/api/v1/health || exit 1

CMD ["node", "dist/main"]

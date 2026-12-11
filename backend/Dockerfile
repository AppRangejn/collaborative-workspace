# syntax=docker/dockerfile:1
# REST API image. The collab gateway has its own image: Dockerfile.collab

# ---- deps: full dependency tree (incl. dev) for building and migrations ----
FROM node:22-bookworm-slim AS deps
WORKDIR /app
ENV SCARF_ANALYTICS=false
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci

# ---- build: compile TypeScript, drop dev dependencies ----
FROM deps AS build
COPY . .
RUN npx prisma generate && npm run build && npm prune --omit=dev --ignore-scripts

# ---- runtime ----
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
USER node
EXPOSE 4000
CMD ["node", "dist/main.js"]

FROM node:22-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS dependencies
COPY package.json package-lock.json ./
# 此时尚未 COPY prisma/；跳过 postinstall 的 prisma generate，改由 builder 构建时生成。
RUN npm ci --ignore-scripts

FROM dependencies AS builder
COPY tsconfig.json tsconfig.build.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY apps ./apps
COPY src ./src
RUN npm run build

FROM dependencies AS migration
COPY prisma ./prisma
COPY prisma.config.ts ./

FROM base AS production-dependencies
COPY package.json package-lock.json ./
# prisma CLI 在 devDependencies；omit=dev 时 postinstall 的 prisma generate 会失败。
# 生成产物由 builder 拷入 runner（node_modules/.prisma），此处跳过 scripts。
RUN npm ci --omit=dev --omit=optional --legacy-peer-deps --ignore-scripts

FROM production-dependencies AS runner
ENV NODE_ENV=production
RUN groupadd --system easyhe && useradd --system --gid easyhe easyhe
RUN mkdir -p /app/storage && chown easyhe:easyhe /app/storage
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY package.json ./
COPY prisma ./prisma
COPY scripts/worker-healthcheck.cjs ./scripts/worker-healthcheck.cjs
USER easyhe
CMD ["node", "dist/apps/api/main.js"]

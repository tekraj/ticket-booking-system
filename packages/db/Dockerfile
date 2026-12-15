FROM node:24-alpine AS base
RUN npm install -g pnpm@10.28.2 turbo@2.11.14
WORKDIR /app

FROM base AS pruner
COPY . .
RUN turbo prune @dhoomdhaam/db --docker

FROM base AS builder
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /app/out/full/ .

FROM base AS runner
ENV NODE_ENV=production
COPY --from=builder /app .
# Applies migrations, then the seeds; each seed runs once per database (see seed/run-once.ts).
CMD ["sh", "-c", "pnpm --filter @dhoomdhaam/db migrate && pnpm --filter @dhoomdhaam/db seed"]

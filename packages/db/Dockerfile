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
CMD ["pnpm", "--filter", "@dhoomdhaam/db", "migrate"]

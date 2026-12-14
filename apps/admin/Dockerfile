FROM node:24-alpine AS base
RUN npm install -g pnpm@10.28.2 turbo@2.11.14
WORKDIR /app

FROM base AS pruner
COPY . .
RUN turbo prune @dhoomdhaam/admin --docker

FROM base AS builder
COPY --from=pruner /app/out/json/ .
RUN pnpm install --frozen-lockfile
COPY --from=pruner /app/out/full/ .
RUN turbo run build --filter=@dhoomdhaam/admin

# Build output only. The nginx service serves it: on start, this container
# replaces the contents of the volume mounted at /out with the fresh build.
FROM busybox:1.37
COPY --from=builder /app/apps/admin/dist /dist
CMD ["sh", "-c", "rm -rf /out/* && cp -r /dist/. /out/"]

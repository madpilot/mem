# syntax=docker/dockerfile:1

# node:26.15.1-alpine3.25, pinned by digest so a rebuild can't pick up a different base. Renovate
# updates the digest.
ARG NODE_IMAGE=node:26.15.1-alpine3.25@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

FROM ${NODE_IMAGE} AS build
RUN npm install --global pnpm@11.28.8
WORKDIR /src

# Manifests first, so the dependency layer is reused until they change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/api-spec/package.json packages/api-spec/
COPY packages/parser/package.json packages/parser/
COPY packages/server/package.json packages/server/
RUN pnpm install --frozen-lockfile --filter @mem/server...

COPY tsconfig.base.json ./
COPY packages/api-spec packages/api-spec
COPY packages/parser packages/parser
COPY packages/server packages/server
RUN pnpm --filter @mem/server... run build \
  && pnpm --filter @mem/server deploy --prod --legacy /out

FROM ${NODE_IMAGE}
# The server never installs packages, so the package managers go. Less to exploit if it's broken
# into.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
ENV NODE_ENV=production
WORKDIR /app
# Owned by root, so the node user running the server can't change its own code.
COPY --from=build /out .
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# migrate and bootstrap-owner run from the same image: node dist/bin/migrate.js
CMD ["node", "dist/bin/serve.js"]

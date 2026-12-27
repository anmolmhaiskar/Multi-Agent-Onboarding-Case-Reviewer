# Build from the main folder, because the dashboard needs the lockfile and packages/contracts:
#   docker build -f apps/web/Dockerfile .

FROM node:24-alpine AS build
RUN corepack enable
WORKDIR /app
# Only the files that decide which packages are installed. A change in the source code does not repeat the install.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter "@onboarding/web..." --store-dir /pnpm/store
COPY tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY apps/web apps/web
RUN pnpm --filter @onboarding/web build

# The final image holds only nginx and the built files: no Node, no source code. It does not run as root.
FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080

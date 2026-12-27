# Build from the main folder, because the API needs the lockfile and packages/contracts:
#   docker build -f apps/api/Dockerfile .

FROM node:24-alpine AS deps
RUN corepack enable
WORKDIR /app
# Only the files that decide which packages are installed. A change in the source code does not repeat the install.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
# The cache keeps downloaded packages, so a changed lockfile downloads only what is new.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --frozen-lockfile --prod --filter "@onboarding/api..." --store-dir /pnpm/store

# Node 24 runs TypeScript directly, so there is no compile step. The folders stay as in the repository:
# Node does not run TypeScript inside node_modules, so packages/contracts must not be copied there.
FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001
WORKDIR /app
COPY --from=deps /app ./
COPY data data
COPY packages/contracts/src packages/contracts/src
COPY apps/api/drizzle apps/api/drizzle
COPY apps/api/src apps/api/src
WORKDIR /app/apps/api
USER node
EXPOSE 3001
CMD ["node", "src/server.ts"]

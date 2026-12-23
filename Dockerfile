# The digest fixes the exact image for every architecture. Dependabot updates it.
FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS source
WORKDIR /sent
COPY . .
# Leaves out what source-files.json doesn't list, such as private notes.
RUN node ci/listed.mjs /app

FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /app
COPY --from=source /app/package.json /app/package-lock.json ./
RUN npm ci
COPY --from=source /app ./
RUN npm test && npm run build && npm prune --omit=dev

FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data SEED_PATH=/import/project.zip
# SQLite needs files for large sorts, upgrades and to shrink the database, up to
# the size of the database. The system is read-only, and a folder in memory
# would count against the memory limit. These files have no name once open.
ENV SQLITE_TMPDIR=/data
RUN mkdir /data /backups && chown node:node /data /backups
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/release ./release
COPY --from=source /app/server ./server
COPY --from=source /app/shared ./shared
COPY --from=source /app/packaging/standalone/policy.json ./packaging/standalone/policy.json
COPY --from=source /app/package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=20s --timeout=5s --start-period=10s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1))"
CMD ["node", "server/main.ts"]

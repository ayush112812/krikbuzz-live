FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY shared/package.json shared/
COPY client/package.json client/
RUN node -e "if (process.versions.node.split('.')[0] !== '24') process.exit(1)" && npm -v | grep '^11\.'

FROM manifests AS build
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY shared shared
COPY server server
COPY client client
RUN npm run build

FROM manifests AS dependencies
RUN npm ci --omit=dev -w server -w shared --no-audit --no-fund

FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS server
WORKDIR /app
ENV NODE_ENV=production
COPY --from=dependencies /app/node_modules node_modules
COPY --from=dependencies /app/server server
COPY --from=dependencies /app/shared shared
COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/server/dist server/dist
COPY server/drizzle server/drizzle
USER node
RUN node --input-type=module -e "import '@krikbuzz/shared'; import 'argon2'; import './server/dist/app.js'" && \
    test -f server/dist/main.js && test -f server/drizzle/meta/_journal.json && test ! -e node_modules/vite
CMD ["node", "server/dist/main.js"]

FROM caddy:2.11.2-alpine@sha256:834468128c7696cec0ceea6172f7d692daf645ae51983ca76e39da54a97c570d AS proxy
RUN setcap -r /usr/bin/caddy && chown -R 1000:1000 /config /data
COPY ops/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/client/dist /srv
USER 1000:1000
RUN test -f /srv/index.html

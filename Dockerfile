# syntax=docker/dockerfile:1
# Four small images from one build: web, api, worker, and migrate (run once before a release).
#   docker build --target api -t mosque-api .
# Staging and production run the same image. Settings come from the environment, never from here.
FROM node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base

FROM base AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Behind a company proxy, pass its certificate with: --secret id=ca,src=/path/to/ca.crt
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    corepack enable && pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile \
 && pnpm build:packages \
 && pnpm --filter @mosque/web build
# Online, so that the rule about freshly published packages is checked here as well.
RUN --mount=type=secret,id=ca \
    if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; \
    set -e; for app in api worker db; do \
      pnpm --filter "@mosque/$app" deploy --legacy --prod "/out/$app"; \
    done

# Every image runs as an ordinary user and writes nothing to its own disk.
FROM base AS runtime
ENV NODE_ENV=production
# Amazon's public certificates for its London databases, so that a connection can prove who is
# answering. If Amazon changes the file, the build stops until a person has looked at the new one.
ADD --chmod=644 --checksum=sha256:17c557502061c4879b844fff983288a2fb07d520f4cf2a5de60f5cda800a4494 \
    https://truststore.pki.rds.amazonaws.com/eu-west-2/eu-west-2-bundle.pem /etc/ssl/database-ca.pem
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/database-ca.pem
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-*
WORKDIR /app
USER node

FROM runtime AS api
COPY --from=build /out/api ./
ENV API_HOST=0.0.0.0 API_PORT=4000
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.API_PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/main.js"]

FROM runtime AS worker
COPY --from=build /out/worker ./
ENV WORKER_HOST=0.0.0.0 WORKER_PORT=4001
EXPOSE 4001
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.WORKER_PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/main.js"]

# The only image that knows the owner's password. It ends when the migrations are done.
FROM runtime AS migrate
COPY --from=build /out/db ./
CMD ["node", "dist/cli.js", "migrate"]

# A public demonstration with invented data runs from this one. Never a real service. All mail stops
# in Mailpit, inside the container. See docs/runbooks/demonstration.md.
FROM runtime AS demonstration
COPY --from=axllent/mailpit:v1.35.1 /mailpit /usr/local/bin/mailpit
COPY --from=build /out/api /app/api
COPY --from=build /out/worker /app/worker
COPY --from=build /repo/apps/web/.next/standalone /app/web
COPY tests/demonstration/start.mjs /app/start.mjs
ENV API_HOST=127.0.0.1 API_PORT=4000 WORKER_HOST=0.0.0.0 WORKER_PORT=4001
ENV HOSTNAME=0.0.0.0 PORT=3000 KEEP_ALIVE_TIMEOUT=75000
CMD ["node", "/app/start.mjs", "site"]

FROM runtime AS web
COPY --from=build /repo/apps/web/.next/standalone ./
# Longer than the 60 seconds a load balancer keeps an idle connection. If this side closes first,
# a request already on its way is lost and the visitor sees an error.
ENV HOSTNAME=0.0.0.0 PORT=3000 KEEP_ALIVE_TIMEOUT=75000
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/manifest.webmanifest').then(()=>process.exit(0),()=>process.exit(1))"]
CMD ["node", "apps/web/server.js"]

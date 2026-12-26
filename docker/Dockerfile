ARG NODE_IMAGE=node:22-bookworm-slim
FROM ${NODE_IMAGE} AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev python3 curl ca-certificates tini \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN node docker/verify-upstream.mjs && npm run build && node scripts/build-native-helper.mjs \
    && node docker/install-cli.mjs && node docker/artifacts.mjs record

FROM build AS test
RUN chown -R 1000:1000 /app
USER 1000:1000
CMD ["npm", "test"]

FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
COPY . .
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist-fnos ./dist-fnos
COPY --from=build /app/bin ./bin
COPY --from=build /opt/pbs-client /opt/pbs-client
COPY --from=build /app/docker/build-artifacts.json ./docker/build-artifacts.json
COPY --from=build /etc/ssl /etc/ssl
COPY --from=build /usr/lib/ssl /usr/lib/ssl
COPY --from=build /usr/share/ca-certificates /usr/share/ca-certificates
COPY --from=build /usr/bin/tini /usr/bin/tini
COPY --from=build /usr/share/doc/tini /usr/share/doc/tini
COPY --from=build /usr/share/doc/ca-certificates /usr/share/doc/ca-certificates
RUN chmod 0755 /app/bin /app/bin/* \
    && ln -s /opt/pbs-client/usr/bin/proxmox-backup-client /usr/local/bin/proxmox-backup-client \
    && mkdir -p /data /shares && chown 1000:1000 /data && chmod 0700 /data \
    && node docker/artifacts.mjs verify \
    && proxmox-backup-client version
USER 1000:1000
EXPOSE 4173
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PB_PORT||4173)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "-s", "--", "node", "docker/entrypoint.mjs"]

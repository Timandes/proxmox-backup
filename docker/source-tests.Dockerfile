# Supplemental native-CPU source regression image. This is not the product
# image: tests use the original synthetic CLI fixtures, not a bundled PBS CLI.
ARG NODE_IMAGE=node:22-bookworm-slim
FROM ${NODE_IMAGE}
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev python3 \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN node docker/verify-upstream.mjs && npm run build && node scripts/build-native-helper.mjs \
    && node docker/artifacts.mjs record --no-cli && chown -R 1000:1000 /app
USER 1000:1000
CMD ["npm", "test", "--", "--test-concurrency=1"]

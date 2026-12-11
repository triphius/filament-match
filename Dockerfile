# The 3MF file is parsed in the browser. This server only serves the app,
# stores optional fetched catalogs in /data, and proxies Spoolman.
# The frontend is built on the runner's own architecture. The runtime stage
# is the image's architecture and only installs the small production set.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
RUN apk add --no-cache python3 poppler-utils wget \
 && addgroup -g 568 -S filament \
 && adduser -u 568 -S -G filament filament
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/data/filaments.json ./data/filaments.json
COPY --from=build /app/scripts/update-data ./scripts/update-data
COPY server ./server
RUN chown -R 568:568 /app
USER 568
ENV DATA_DIR=/data
ENV HOME=/tmp
ENV PORT=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "server/index.mjs"]

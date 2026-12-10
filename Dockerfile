# Static site only. The 3MF parser runs in the browser; this image has no app server.
# nginx listens on 8080 and drops to a non-root user. TrueNAS can override that
# with any UID, such as the apps user 568.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine

LABEL org.opencontainers.image.title="Filament Match" \
      org.opencontainers.image.description="Browser-side 3MF filament color matcher" \
      org.opencontainers.image.source="https://github.com/triphius/filament-match" \
      org.opencontainers.image.url="https://github.com/triphius/filament-match" \
      org.opencontainers.image.licenses="MIT"

COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/dist /usr/share/nginx/html
RUN rm -f /etc/nginx/conf.d/default.conf \
 && chmod -R a+rX /usr/share/nginx/html /etc/nginx \
 && chmod 1777 /tmp

USER 101
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1

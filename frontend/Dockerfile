FROM node:22-alpine AS build
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build
FROM caddy:2-alpine
COPY --from=build /src/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
# 以非 root 帳號執行；憑證與設定目錄交給該帳號
RUN adduser -S -u 10001 app && chown -R app /data /config
USER app
EXPOSE 80 443

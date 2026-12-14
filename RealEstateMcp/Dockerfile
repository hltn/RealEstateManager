# MCP server (Streamable HTTP) cho AI harness. Chỉ chạy `dist/http.js`; chế độ stdio dành cho Claude Code chạy cục bộ nên không nằm trong image.
# Dựng từ thư mục này:  docker build -t realestatemanager-mcp:current RealEstateMcp
# Không có phụ thuộc native (khác backend), nên không cần python/make/g++.
# (mỗi lệnh một dòng, không dùng "\" nối dòng: Dockerfile CRLF của repo làm BuildKit hiểu sai "\" + CR)

# ── Stage 1: chỉ phụ thuộc chạy thật ─────────────────────────────────────────
FROM node:24.18.1-slim AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# ── Stage 2: biên dịch TypeScript ─────────────────────────────────────────────
FROM node:24.18.1-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# ── Stage 3: runtime ──────────────────────────────────────────────────────────
FROM node:24.18.1-slim AS production
WORKDIR /app
COPY --from=deps    --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist         ./dist
COPY --chown=node:node package.json ./
# Truy vết image về commit (build truyền --build-arg GIT_COMMIT; không có thì 'unknown'). Chỉ là metadata.
ARG GIT_COMMIT=unknown
LABEL org.opencontainers.image.revision="${GIT_COMMIT}"
ENV NODE_ENV=production
# Trong container phải nghe mọi địa chỉ để nginx (service khác) gọi tới được; compose KHÔNG publish cổng ra host.
ENV MCP_HTTP_HOST=0.0.0.0
ENV MCP_HTTP_PORT=3200
USER node
EXPOSE 3200
CMD ["node", "dist/http.js"]

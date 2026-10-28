# ─────────────────────────────────────────────────────────────────────────────
# Admin web (React/Vite) -> nginx.
# BUILD CONTEXT = GỐC REPO (không phải thư mục này), vì Admin phụ thuộc workspace @stnd/crm-core (packages/)
# và dùng MỘT package-lock.json ở gốc (npm workspaces, từ M9.2):
#   docker compose build frontend                     # context `.` khai trong docker-compose.yml
#   docker build -f RealEstateAdminApp/Dockerfile .   # build tay từ gốc repo
# .dockerignore ở GỐC repo quyết định cái gì vào context (loại .env, .git, docs, backend, mã Expo...).
# ─────────────────────────────────────────────────────────────────────────────

# ── Stage 1: Build React/Vite app ─────────────────────────────────────────────
FROM node:20-alpine AS builder
WORKDIR /app

# (1) Chỉ manifest + lock gốc trước để lớp `npm ci` được cache; đổi mã nguồn không phải cài lại phụ thuộc.
# RealEstateApp (Expo/React Native) chỉ cần package.json để npm thấy đủ workspace khớp lock; phụ thuộc của nó
# KHÔNG được cài (xem cờ --workspace bên dưới), nên toolchain RN/Expo không vào ảnh build.
COPY package.json package-lock.json ./
COPY RealEstateAdminApp/package.json RealEstateAdminApp/
COPY RealEstateApp/package.json RealEstateApp/
COPY packages/crm-core/package.json packages/crm-core/
COPY packages/design-tokens/package.json packages/design-tokens/

# `npm ci` đọc lock GỐC (giữ đúng phiên bản đã kiểm ở M9.2: react 19.1.0, một bản react-query...).
# --workspace chỉ cài cây phụ thuộc của Admin + @stnd/crm-core (Admin import nó); --include-workspace-root cài cả
# gốc. Đã đo: không kéo Expo/React Native/nativewind; vẫn hoist tailwindcss 3.x lên gốc (peer của
# @tailwindcss/typography) nên CSS khớp bản build M9.2. @stnd/design-tokens KHÔNG cần cho build web.
RUN npm ci --no-audit --no-fund --workspace=RealEstateAdminApp --workspace=@stnd/crm-core --include-workspace-root

# (2) Mã nguồn: Admin + package dùng chung (.dockerignore đã loại e2e, node_modules, .env).
COPY RealEstateAdminApp/ RealEstateAdminApp/
COPY packages/ packages/

WORKDIR /app/RealEstateAdminApp

# VITE_API_URL phải truyền lúc build vì Vite bundle biến vào JS
ARG VITE_API_URL=/api/v1
ENV VITE_API_URL=$VITE_API_URL
# Cờ module CRM (Vite nhúng lúc build). Mặc định tắt; compose truyền giá trị cùng biến với backend.
ARG VITE_CRM_ENABLED=false
ARG VITE_FEATURE_CRM_ATTACHMENTS=false
ARG VITE_CRM_MOCK_REPORTS=false
ARG VITE_CRM_MOCK_IMPORT_EXPORT=false
ENV VITE_CRM_ENABLED=$VITE_CRM_ENABLED
ENV VITE_FEATURE_CRM_ATTACHMENTS=$VITE_FEATURE_CRM_ATTACHMENTS
ENV VITE_CRM_MOCK_REPORTS=$VITE_CRM_MOCK_REPORTS
ENV VITE_CRM_MOCK_IMPORT_EXPORT=$VITE_CRM_MOCK_IMPORT_EXPORT
RUN npm run build

# ── Stage 2: Nginx để serve static files ──────────────────────────────────────
# Ảnh runtime không đổi so với trước: chỉ dist + nginx.conf (không có node_modules, mã nguồn, RN/Expo).
FROM nginx:1.27-alpine AS production
COPY --from=builder /app/RealEstateAdminApp/dist /usr/share/nginx/html
COPY RealEstateAdminApp/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]

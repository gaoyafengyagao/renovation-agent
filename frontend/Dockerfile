FROM node:22-alpine AS builder

WORKDIR /app

ARG BACKEND_ORIGIN=http://backend:8000
ARG NEXT_PUBLIC_BASE_PATH=
ENV BACKEND_ORIGIN=${BACKEND_ORIGIN} \
    NEXT_PUBLIC_BASE_PATH=${NEXT_PUBLIC_BASE_PATH}

COPY package.json package-lock.json* ./
RUN npm ci || npm install

COPY . .
RUN npm run build

FROM node:22-alpine AS runner

WORKDIR /app
ARG BACKEND_ORIGIN=http://backend:8000
ARG NEXT_PUBLIC_BASE_PATH=
ENV NODE_ENV=production \
    TZ=Asia/Shanghai \
    BACKEND_ORIGIN=${BACKEND_ORIGIN} \
    NEXT_PUBLIC_BASE_PATH=${NEXT_PUBLIC_BASE_PATH}

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/next.config.ts ./next.config.ts

EXPOSE 3000

CMD ["npm", "run", "start", "--", "-H", "0.0.0.0", "-p", "3000"]

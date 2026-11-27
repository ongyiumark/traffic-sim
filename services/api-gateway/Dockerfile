FROM node:24-slim AS builder
WORKDIR /app

COPY services/api-gateway/package*.json ./
RUN npm ci 

COPY services/api-gateway/tsconfig.json .
COPY services/api-gateway/src ./src
RUN npm run build

FROM node:24-slim
WORKDIR /app

COPY services/api-gateway/package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
ENV NODE_ENV=production
ENV LOCAL_REPLAY_DIR=/tmp/replays

USER node
EXPOSE 3000

CMD ["node", "dist/index.js"]
# ReplayLens self-host image
# 빌드: docker build -t replaylens .
# 실행: docker run --rm -p 4173:4173 -e GEMINI_API_KEY=... replaylens
# GEMINI_API_KEY 를 생략하면 결정론적 폴백 진단으로 동작합니다.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/src ./src
COPY --from=build /app/functions ./functions
COPY --from=build /app/vite.config.ts ./vite.config.ts
EXPOSE 4173
# vite preview 가 정적 산출물과 /api/* 미들웨어(Pages Functions 와 같은 핸들러)를 함께 서빙합니다.
CMD ["npm", "run", "preview", "--", "--host", "0.0.0.0", "--port", "4173"]

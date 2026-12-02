FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
# шрифты нужны sharp для подписей на демо-картинках
RUN apt-get update && apt-get install -y --no-install-recommends fontconfig fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY migrations ./migrations
COPY scripts ./scripts
COPY public ./public
EXPOSE 8080
USER node
CMD ["node", "src/server.js"]

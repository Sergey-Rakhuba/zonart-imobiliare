import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  auth: false,
  aiGateway: true,
  // Сайт целиком — одна Neon Function рядом с базой: https://<ветка>-zonart<суффикс>.
  // Каталог dist/neon собирает `npm run build:neon` (src, public, migrations, зависимости под linux-arm64).
  // Выкладка: `npm run deploy:neon` (сборка + neon deploy --env .env).
  functions: {
    zonart: {
      name: "ZONART IMOBILIARE",
      source: "./dist/neon",
      bundler: "none",
      env: {
        // Секрет подписи CSRF-токенов. Если в .env его нет — остаётся уже выложенное значение.
        SESSION_SECRET: { value: process.env.ZONART_SESSION_SECRET, required: false, onUndefined: "skip" },
        GOOGLE_CLIENT_ID: { value: process.env.GOOGLE_CLIENT_ID, required: false, onUndefined: "skip" },
        GOOGLE_CLIENT_SECRET: { value: process.env.GOOGLE_CLIENT_SECRET, required: false, onUndefined: "skip" },
      },
    },
  },
  branch: (branch) => {
    if (branch.isDefault) return {};
    if (!branch.exists) return { ttl: "7d" };
    return {};
  },
});

#!/usr/bin/env node
// Сборка мобильного приложения (Capacitor): интерфейс собирается статикой
// (nuxt generate, NUXT_TARGET=capacitor) и копируется в android/.
// Работает одинаково на Windows и Linux/macOS (без bash-синтаксиса env).
//
//   node scripts/build-mobile.mjs --mode lan              тест по Wi-Fi: API этого компьютера
//   node scripts/build-mobile.mjs --mode lan --host 10.0.0.5
//   node scripts/build-mobile.mjs --mode prod             для Google Play / App Store
//   node scripts/build-mobile.mjs --mode prod --api https://example.com/api
//   node scripts/build-mobile.mjs --mode prod --api https://xxx.trycloudflare.com/api --ws-host yyy.trycloudflare.com
//                                                         (локальный бэкенд через туннель Cloudflare)
//
// Затем APK: cd android && gradlew assembleDebug (или bundleRelease для Play).
// Выпустить обновление для телефонов — scripts/release-mobile.mjs (он зовёт этот скрипт сам).
import { spawnSync } from "node:child_process";
import os from "node:os";
import { existsSync } from "node:fs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1]?.startsWith("--") ? "1" : all[i + 1] ?? "1"]);
    return acc;
  }, []),
);
const mode = args.mode === "prod" ? "prod" : "lan";

const lanIp = () => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) return a.address;
    }
  }
  return null;
};

let env;
if (mode === "lan") {
  const host = args.host || lanIp();
  if (!host) {
    console.error("Не удалось определить IP компьютера в сети — укажите --host 192.168.x.x");
    process.exit(1);
  }
  env = {
    NUXT_PUBLIC_API_BASE: `http://${host}:${args.port || 8000}/api`,
    NUXT_PUBLIC_WS_HOST: host,
    NUXT_PUBLIC_WS_PORT: "6001",
    NUXT_PUBLIC_WS_KEY: "local-app-key",
    NUXT_PUBLIC_WS_TLS: "false",
  };
} else {
  const api = args.api || "https://kurulush-store.fly.dev/api";
  if (!api.startsWith("https://")) {
    console.error("Для магазинов приложений API должен быть по HTTPS: --api https://…/api");
    process.exit(1);
  }
  env = { NUXT_PUBLIC_API_BASE: api };
  // Свой websocket-сервер (например, второй туннель на порт 6001):
  //   --ws-host xxx.trycloudflare.com [--ws-key local-app-key]
  if (args["ws-host"]) {
    env.NUXT_PUBLIC_WS_HOST = args["ws-host"];
    env.NUXT_PUBLIC_WS_PORT = args["ws-port"] || "443";
    env.NUXT_PUBLIC_WS_KEY = args["ws-key"] || "local-app-key";
    env.NUXT_PUBLIC_WS_TLS = args["ws-tls"] || "true";
  }
}

const run = (cmd, cmdArgs, extraEnv) => {
  console.log(`\n> ${cmd} ${cmdArgs.join(" ")}`);
  const r = spawnSync(cmd, cmdArgs, {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, ...extraEnv },
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

if (args["app-version"]) env.NUXT_PUBLIC_APP_VERSION = args["app-version"];

// Push включаем, только если подключён Firebase: без google-services.json
// регистрация push на Android роняет приложение
const hasFirebase = existsSync("android/app/google-services.json");
env.NUXT_PUBLIC_PUSH_ENABLED = hasFirebase ? "true" : "false";
if (!hasFirebase) {
  console.warn("Push выключен: нет android/app/google-services.json (скачайте в консоли Firebase).");
}

console.log(`Мобильная сборка: режим ${mode}, API ${env.NUXT_PUBLIC_API_BASE}, push ${hasFirebase ? "вкл" : "выкл"}`);
run("node", ["node_modules/nuxt/bin/nuxt.mjs", "generate"], {
  ...env,
  NUXT_TARGET: "capacitor",
  NUXT_BUILD_DIR: ".nuxt-capacitor",
});
run("node", ["node_modules/@capacitor/cli/bin/capacitor", "sync", "android"], {
  CAP_MODE: mode,
  CAP_API_BASE: env.NUXT_PUBLIC_API_BASE,
});
console.log(
  `\nГотово. APK: cd android && gradlew assembleDebug  →  android/app/build/outputs/apk/debug/app-debug.apk` +
    (mode === "lan"
      ? `\nТелефон должен быть в той же Wi-Fi сети, бэкенд запущен с --host=0.0.0.0, порт 8000 открыт в брандмауэре.`
      : ""),
);

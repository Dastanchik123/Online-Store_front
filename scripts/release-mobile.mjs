#!/usr/bin/env node
// Выпуск новой версии мобильного приложения: телефоны обновятся сами.
//
//   node scripts/release-mobile.mjs                собрать и выложить на сервер
//   node scripts/release-mobile.mjs --no-publish   только собрать (release/mobile)
//   node scripts/release-mobile.mjs --publish-only выложить уже собранное
//   node scripts/release-mobile.mjs --apk          новый APK, даже если хватило бы интерфейса
//
// Что выпускать, решает сам:
//  - изменился только интерфейс → архив интерфейса; телефоны ставят его без
//    вопросов при следующем запуске (app/plugins/app-update.client.ts);
//  - изменилась Android-часть (плагин, разрешение, настройки) → новый APK;
//    приложение предложит его установить (components/native/ApkUpdatePrompt.vue).
//
// Версии: APK — 1.<versionCode>.0, интерфейс к нему — 1.<versionCode>.1, .2…
// Интерфейс получают только телефоны с тем APK, под который он собран.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);

const flags = new Set(process.argv.slice(2));
const API = process.env.MOBILE_API || "https://home-pc.tail544636.ts.net/api";
const WS_HOST = process.env.MOBILE_WS_HOST || new URL(API).hostname;
const JAVA_HOME = process.env.JAVA_HOME || "D:\\android-dev\\jdk";
const GRADLE_USER_HOME = process.env.GRADLE_USER_HOME || "D:\\android-dev\\gradle-home";
const SDK = process.env.ANDROID_HOME || "D:\\android-dev\\sdk";
// Ключ, которым подписаны уже установленные приложения. APK с другой подписью
// Android поверх них не поставит — такой выпускать нельзя
const SIGNING_CERT = "7f6a87d60b849b6789525e364dba9b74a234407771c7ac65f6d033be3a914307";

const VERSION_FILE = "android/app-version.json";
const STAGE = "release/mobile";
const PUBLIC = "../Online-Store_back/public/app-updates";
const BUILDS = "../Готовые сборки";
const WEB_DIR = "android/app/src/main/assets/public";

const fail = (text) => {
  console.error(`\nОШИБКА: ${text}`);
  process.exit(1);
};
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", stdio: opts.capture ? "pipe" : "inherit", ...opts });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)}: ${r.error?.message || r.stderr || `код ${r.status}`}`);
  return r.stdout;
};
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);
const writeJson = (file, data) => {
  writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2) + "\n");
  renameSync(`${file}.tmp`, file);
};

// ─── Отпечаток Android-части: всё, что меняется только вместе с APK ───
const nativeHash = () => {
  const files = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      // assets и config.xml пересоздаёт `cap sync`
      if (p === "android/app/src/main/assets" || p === "android/app/src/main/res/xml/config.xml") continue;
      if (e.isDirectory()) walk(p);
      else files.push(p);
    }
  };
  walk("android/app/src/main");
  walk("android/app/src/debug");
  files.push("android/app/build.gradle", "android/build.gradle", "android/variables.gradle", "capacitor.config.ts");
  if (existsSync("android/app/google-services.json")) files.push("android/app/google-services.json");

  const hash = createHash("sha256");
  for (const f of files.sort()) {
    let data = readFileSync(f);
    // git меняет концы строк — это не изменение
    if (!/\.(png|webp|jpg|ttf|jar)$/.test(f)) data = data.toString("utf8").replaceAll("\r\n", "\n");
    hash.update(`${f}\n`).update(data);
  }
  // Плагины с Android-частью и их версии
  for (const name of Object.keys(readJson("package.json").dependencies).sort()) {
    const pkg = readJson(`node_modules/${name}/package.json`);
    if (pkg?.capacitor || name.startsWith("@capacitor/")) hash.update(`${name}@${pkg?.version}\n`);
  }
  // Адрес сервера обновлений зашит в APK
  return hash.update(API).digest("hex");
};

const entry = (version, versionCode, file) => {
  const data = readFileSync(`${STAGE}/${file}`);
  return { version, version_code: versionCode, file, sha256: sha256(data), size: data.length, released_at: new Date().toISOString() };
};

const buildApk = (version, versionCode) => {
  run(".\\gradlew.bat", ["assembleDebug"], {
    cwd: "android",
    shell: true,
    env: { ...process.env, JAVA_HOME, GRADLE_USER_HOME },
  });
  const apk = "android/app/build/outputs/apk/debug/app-debug.apk";
  const tools = path.join(SDK, "build-tools", readdirSync(path.join(SDK, "build-tools")).sort().at(-1));

  const certs = run(path.join(JAVA_HOME, "bin/java.exe"), ["-jar", path.join(tools, "lib/apksigner.jar"), "verify", "--print-certs", apk], { capture: true });
  if (!certs.includes(SIGNING_CERT)) {
    throw new Error("APK подписан другим ключом — на телефоны поверх старого он не встанет. Верните прежний debug.keystore (см. MOBILE.md)");
  }
  const badging = run(path.join(tools, "aapt2.exe"), ["dump", "badging", apk], { capture: true });
  if (!badging.includes(`versionCode='${versionCode}' versionName='${version}'`)) throw new Error("в APK не та версия");

  const file = `kurulush-${version}.apk`;
  copyFileSync(apk, `${STAGE}/${file}`);
  if (existsSync(BUILDS)) copyFileSync(apk, `${BUILDS}/Kurulush-${version}.apk`);
  return file;
};

const buildBundle = (version) => {
  const file = `bundle-${version}.zip`;
  const target = path.resolve(STAGE, file);
  rmSync(target, { force: true });
  const jar = path.join(JAVA_HOME, "bin/jar.exe");
  run(jar, ["--create", "--no-manifest", "--file", path.relative(WEB_DIR, target), "."], { cwd: WEB_DIR });
  if (!run(jar, ["--list", "--file", path.join(STAGE, file)], { capture: true }).split(/\r?\n/).includes("index.html")) {
    throw new Error("в архиве нет index.html");
  }
  return file;
};

const build = () => {
  mkdirSync(STAGE, { recursive: true });
  const before = readJson(VERSION_FILE);
  const hash = nativeHash();
  const needApk = flags.has("--apk") || hash !== before.nativeHash;
  const versionCode = before.versionCode + (needApk ? 1 : 0);
  const bundle = needApk ? 0 : before.bundle + 1;
  const version = `1.${versionCode}.${bundle}`;
  console.log(needApk ? `Выпуск ${version}: новый APK (изменилась Android-часть)` : `Выпуск ${version}: только интерфейс`);

  // Версию пишем до сборки — её читает build.gradle; не собралось — возвращаем
  writeJson(VERSION_FILE, { versionCode, versionName: `1.${versionCode}.0`, bundle, nativeHash: hash });
  try {
    run("node", ["scripts/build-mobile.mjs", "--mode", "prod", "--api", API, "--ws-host", WS_HOST, "--app-version", version]);
    // .output/public общая с другими сборками — убеждаемся, что внутри наша
    const html = readFileSync(`${WEB_DIR}/index.html`, "utf8");
    if (!html.includes(API) || !html.includes(version)) throw new Error("собран не тот интерфейс (одновременно шла другая сборка?) — запустите ещё раз");

    const latest = readJson(`${STAGE}/latest.json`) || readJson(`${PUBLIC}/latest.json`) || {};
    if (needApk) latest.apk = entry(version, versionCode, buildApk(version, versionCode));
    else latest.bundle = entry(version, versionCode, buildBundle(version));
    writeJson(`${STAGE}/latest.json`, latest);
  } catch (e) {
    writeJson(VERSION_FILE, before);
    fail(e.message);
  }
  return version;
};

// Старые выпуски не копим: оставляем последние, их ещё могут докачивать
const cleanup = (dir, latest) => {
  const keep = new Set([latest.apk?.file, latest.bundle?.file]);
  for (const [pattern, count] of [[/^bundle-[\d.]+\.zip$/, 3], [/^kurulush-[\d.]+\.apk$/, 2]]) {
    readdirSync(dir)
      .filter((f) => pattern.test(f))
      .sort((a, b) => statSync(`${dir}/${b}`).mtimeMs - statSync(`${dir}/${a}`).mtimeMs)
      .slice(count)
      .filter((f) => !keep.has(f))
      .forEach((f) => rmSync(`${dir}/${f}`));
  }
};

const publish = async () => {
  const latest = readJson(`${STAGE}/latest.json`);
  if (!latest) fail("нечего выкладывать — сначала соберите");
  mkdirSync(PUBLIC, { recursive: true });
  // Сначала файлы, потом latest.json: телефон не должен узнать о версии,
  // которой ещё нет
  for (const { file } of Object.values(latest)) {
    if (existsSync(`${PUBLIC}/${file}`) || !existsSync(`${STAGE}/${file}`)) continue;
    copyFileSync(`${STAGE}/${file}`, `${PUBLIC}/${file}.tmp`);
    renameSync(`${PUBLIC}/${file}.tmp`, `${PUBLIC}/${file}`);
  }
  writeJson(`${PUBLIC}/latest.json`, latest);
  cleanup(PUBLIC, latest);
  cleanup(STAGE, latest);

  // Спрашиваем сервер так же, как телефон с предыдущей версией
  const verify = async (title, offer, expected, checksum) => {
    if (offer?.version !== expected.version) fail(`${title}: сервер не предлагает ${expected.version}`);
    // То же правило, что в телефоне (capacitor.config.ts → allowedPrefix): с
    // другой ссылкой он молча не обновится
    const prefix = `${API.replace(/\/api$/, "")}/app-updates/`;
    if (!offer.url.startsWith(prefix)) fail(`${title}: сервер дал ссылку ${offer.url}, а телефоны примут только ${prefix}…`);
    const data = Buffer.from(await (await fetch(offer.url)).arrayBuffer());
    if (sha256(data) !== checksum) fail(`${title}: файл с сервера не совпал с собранным`);
    console.log(`Проверено: ${title} ${expected.version} скачивается (${(data.length / 1048576).toFixed(1)} МБ)`);
  };
  if (latest.bundle) {
    const { version_code } = latest.bundle;
    const res = await fetch(`${API}/mobile/update`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version_code: String(version_code), version_name: "builtin", version_build: `1.${version_code}.0` }),
    });
    const offer = await res.json();
    await verify("интерфейс", offer, latest.bundle, offer.checksum);
  }
  if (latest.apk) {
    const { apk } = await (await fetch(`${API}/mobile/apk?version_code=${latest.apk.version_code - 1}`)).json();
    await verify("APK", apk, latest.apk, apk?.sha256);
  }
  console.log("\nВыложено. Телефоны обновятся при следующих запусках приложения.");
};

if (!flags.has("--publish-only")) console.log(`\nСобрано: ${build()}  →  ${STAGE}`);
if (!flags.has("--no-publish")) await publish();

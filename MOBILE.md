# Мобильное приложение (Android / iOS, Capacitor)

Интерфейс сайта упакован внутрь приложения (`capacitor.config.ts`, без `server.url`).
По сети приложение ходит только в API. Один код для сайта, Electron-кассы и телефона.

## Инструменты (Windows, уже установлены)

| Что | Где |
|---|---|
| JDK 21 (Temurin) | `D:\android-dev\jdk` |
| Android SDK | `D:\android-dev\sdk` |
| Кэш Gradle | `D:\android-dev\gradle-home` (путь без кириллицы — иначе AAPT2 падает) |

## Выпуск обновления (телефоны обновляются сами)

```powershell
node scripts/release-mobile.mjs                 # собрать и выложить на сервер
node scripts/release-mobile.mjs --no-publish    # только собрать → release/mobile
node scripts/release-mobile.mjs --publish-only  # выложить собранное
```

Скрипт сам решает, что выпускать:

| Что изменилось | Что получают телефоны |
|---|---|
| Только интерфейс (почти всегда) | Скачивают в фоне (~5 МБ) и включают при следующем запуске, без вопросов |
| Android-часть: плагин, разрешение, `capacitor.config.ts`, адрес сервера | Плашку «Новая версия» → «Обновить» → подтверждение Android. Первый раз Android ещё попросит разрешить установку из этого приложения |

- **Первый раз** APK 1.3.0 или новее нужно поставить на каждый телефон вручную (поверх старого, данные
  сохранятся): в прежних версиях обновления нет.
- Версия видна внизу главной страницы приложения. APK — `1.<versionCode>.0`, интерфейс к нему —
  `1.<versionCode>.1`, `.2`… Номера ведёт `android/app-version.json`, руками не менять.
- Приложение, которое долго висит в памяти, обновится при возвращении после перерыва: 30 минут на витрине,
  6 часов на кассе, в админке и при оформлении заказа. При коротком сворачивании (оплата в банке, камера) — нет.
- Новый интерфейс не запустился за 30 секунд — телефон сам вернёт прежний. Исправление — новый выпуск.
- Телефонам отдавать только APK, собранный этим скриптом: он же копируется в `Готовые сборки`.

Как устроено: файлы лежат в `Online-Store_back/public/app-updates` (не в git), что предложить телефону, решает
`MobileUpdateController`; в приложении — плагин `@capgo/capacitor-updater` (работает только с нашим сервером,
статистика его разработчику выключена), `app/plugins/app-update.client.ts` и `ApkUpdaterPlugin.java`.

**Ключ подписи.** Обновление встаёт поверх старого приложения, только если подписано тем же ключом:
`C:\Users\<пользователь>\.android\debug.keystore`, копия — `D:\android-dev\signing-key-backup`. Потеряется ключ —
приложение придётся удалять и ставить заново на каждом телефоне. Чужой подписью скрипт выпускать откажется.

**Смена адреса сервера.** Адрес зашит в APK. Сначала выпустить APK с новым адресом (`$env:MOBILE_API='https://…/api'`),
оставив старый сервер работать, пока телефоны не обновятся.

**Google Play.** Обновлять APK в обход магазина там запрещено, поэтому разрешение на установку есть только в
`assembleDebug` (`android/app/src/debug`), в `bundleRelease` его нет. Обновление интерфейса магазин допускает.

## Сборка

```powershell
# 1. Интерфейс + синхронизация в android/
node scripts/build-mobile.mjs --mode lan     # тест по Wi-Fi: API этого компьютера (http://<IP>:8000/api)
node scripts/build-mobile.mjs --mode prod    # для магазинов: https://kurulush-store.fly.dev/api
node scripts/build-mobile.mjs --mode prod --api https://ваш-домен/api

# 2. APK / AAB
$env:JAVA_HOME='D:\android-dev\jdk'; $env:GRADLE_USER_HOME='D:\android-dev\gradle-home'
cd android
.\gradlew.bat assembleDebug     # android\app\build\outputs\apk\debug\app-debug.apk
.\gradlew.bat bundleRelease     # для Google Play (нужен ключ подписи, см. ниже)
```

### Тест на телефоне по Wi-Fi (`--mode lan`)
- Телефон и компьютер в одной Wi-Fi сети.
- Бэкенд слушает сеть: `php artisan serve --host=0.0.0.0 --port=8000`, websocket — порт 6001.
- Порты 8000 и 6001 открыты в брандмауэре Windows (сеть «Общественная» по умолчанию их блокирует).
- IP компьютера (DHCP) может смениться — тогда пересобрать с `--mode lan`.
- lan-сборка разрешает незашифрованный http — **в магазины её не загружать**.

### Временно: локальный бэкенд через туннель Cloudflare
Работает из любой сети (в т.ч. мобильный интернет) по HTTPS, без брандмауэра. Нужен и для
QR-оплаты: GoPay присылает подтверждение оплаты на публичный `APP_URL`.

```powershell
D:\android-dev\cloudflared\cloudflared.exe tunnel --url http://127.0.0.1:8000   # API → https://AAA.trycloudflare.com
D:\android-dev\cloudflared\cloudflared.exe tunnel --url http://127.0.0.1:6001   # websocket → https://BBB.trycloudflare.com
```
1. В `Online-Store_back/.env`: `APP_URL=https://AAA.trycloudflare.com`, затем `php artisan config:clear`.
2. `node scripts/build-mobile.mjs --mode prod --api https://AAA.trycloudflare.com/api --ws-host BBB.trycloudflare.com`
3. `gradlew assembleDebug`.

Адреса quick-туннеля меняются при каждом перезапуске — тогда повторить шаги 1–3.
Пока туннель запущен, локальный бэкенд доступен из интернета.

## Что сделано для прохождения проверки

| Требование | Где |
|---|---|
| Не «обёртка сайта» (Apple 4.2) | интерфейс в APK, экран «Нет подключения», кнопка «Назад», splash, статус-бар — `app/plugins/native.client.ts`, `app/components/native/OfflineScreen.vue` |
| Политика конфиденциальности | `/privacy` (ссылки в подвале и профиле) |
| Вход для проверяющих без SMS | `REVIEW_DEMO_PHONE` / `REVIEW_DEMO_CODE` в `.env` бэкенда |

**Удаления аккаунта в приложении нет** (убрано 01.12.2026 по решению владельца). Apple (5.1.1(v)) и
Google Play требуют удаление аккаунта внутри приложения, а Google — ещё и веб-страницу для этого, если
в приложении можно создать аккаунт. Без этого публикацию в обоих магазинах могут отклонить.

## Перед публикацией (делаете вы)

1. **Прод-бэкенд**: задеплоить изменения бэкенда (CORS для `https://localhost` и `capacitor://localhost`, демо-вход) и задать на проде `REVIEW_DEMO_PHONE` / `REVIEW_DEMO_CODE`.
2. **Ключ подписи** (один раз, хранить в надёжном месте — без него нельзя обновлять приложение):
   `keytool -genkey -v -keystore kurulush-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias kurulush`
   и настроить `signingConfigs` в `android/app/build.gradle`.
3. **Google Play Console**: аккаунт разработчика; для нового личного аккаунта — закрытое тестирование
   (~12 тестировщиков, 14 дней) перед продом. Заполнить Data safety (телефон, имя, адреса, заказы,
   фото для поиска → Google Gemini), указать ссылку на `/privacy`.
4. **Данные для входа проверяющим**: номер `REVIEW_DEMO_PHONE` и код `REVIEW_DEMO_CODE`; для админки/кассы —
   отдельный тестовый сотрудник с email и паролем (вход: `/auth/staff`).
5. **iOS**: нужен Mac с Xcode (или облачная сборка Codemagic / Ionic Appflow): `npx cap add ios`, затем
   `node scripts/build-mobile.mjs --mode prod` и `npx cap sync ios`. Аккаунт Apple Developer — $99/год.
6. **Push-уведомления** — код готов, нужно подключить ваш проект Firebase (см. ниже).

## Push-уведомления (статус заказа и «Уведомления» персоналу)

Покупатель получает уведомление, когда статус его **онлайн-заказа** меняется: принят, в пути,
доставлен, отменён, возврат. Нажатие открывает заказ. Продажи на кассе и самообслуживании не
уведомляются. Выход из аккаунта отвязывает устройство.

**Персонал** получает каждое новое уведомление страницы «Уведомления» (`/admin/alerts`):
администраторы и роли с правом `alerts.manage` (кроме роли покупателя). Нажатие открывает эту
страницу. Телефон привязывается, когда сотрудник вошёл в приложении («Вход для сотрудников») и
разрешил уведомления; выход или смена пароля отвязывают. Сбой отправки не мешает оплате и продаже —
только запись в `storage/logs/laravel.log` (строки `Push:`).

Код: бэкенд — `app/Services/Push/*`, `PushTokenController`, `app/Support/Alerts.php`, событие в
`Order::boot()`; приложение — `app/plugins/push.client.ts`.

### Подключение Firebase (один раз)
1. https://console.firebase.google.com → «Создать проект».
2. «Добавить приложение» → Android, имя пакета **`kg.kurulush.store`** → скачать
   `google-services.json` → положить в `Online-Store_front/android/app/`.
3. Настройки проекта → «Сервисные аккаунты» → «Создать закрытый ключ» → сохранить как
   `Online-Store_back/storage/app/firebase/credentials.json`, в `.env` бэкенда:
   `FIREBASE_CREDENTIALS=storage/app/firebase/credentials.json`, затем `php artisan config:clear`.
4. Пересобрать приложение (`build-mobile.mjs` сам включит push, увидев `google-services.json`) и APK.

Оба файла секретные — в git не попадают (`.gitignore`). Без них push просто выключен.

Проверка: войти в приложение покупателем, разрешить уведомления, затем на сервере
`php artisan push:test 0700000001` (номер покупателя).

Персонал: `php artisan push:test --staff --dry-run` — кто получает и сколько у кого телефонов
(ничего не отправляет); без `--dry-run` — отправить всем получателям пробное уведомление.

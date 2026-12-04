<script setup>
// Выбор адреса на карте: карта двигается, метка стоит в центре. Монтируется
// только на время выбора (<LazyMapAddressPicker v-if="…">), поэтому Leaflet
// грузится при первом открытии.
//
// Окно само, а не UiBaseModal: тот рендерит <form> (поиск внутри формы заказа
// отправлял бы заказ) и ограничивает высоту. Классы .modal.d-block и
// .btn-close нужны аппаратной кнопке «Назад» (plugins/native.client.ts).
import "leaflet/dist/leaflet.css";

const props = defineProps({
  // Ранее выбранная точка { lat, lng } или null
  point: { type: Object, default: null },
});
const emit = defineEmits(["close", "confirm"]);

const DEFAULT_CENTER = [42.8746, 74.5698]; // Бишкек
const DEFAULT_ZOOM = 13;
const POINT_ZOOM = 17;
const GEOCODE_DELAY_MS = 700;

const { reverseGeocode, searchAddress } = useGeocoding();
const config = useRuntimeConfig();

const dialogEl = ref(null);
const mapEl = ref(null);
const mapReady = ref(false);
const mapError = ref("");
const tilesFailed = ref(false);
const moving = ref(false);

const center = ref(null); // { lat, lng } под меткой
// loading — ждём адрес, ready — найден, notfound — у точки нет адреса,
// error — сервис не ответил
const status = ref("loading");
const result = ref(null);

const query = ref("");
const searching = ref(false);
const results = ref(null); // null — список скрыт
const searchError = ref("");

const locating = ref(false);
const geoMessage = ref("");

let map = null;
let leaflet = null;
let myLocation = null; // слой «вы здесь»: точка и круг точности
let locateSeq = 0;
let debounceTimer = null;
let requestSeq = 0;
let searchSeq = 0;
let resolved = null; // последний полученный ответ: { key, status, result }
let tilesLoaded = false;
let disposed = false;
let previousFocus = null;
let previousOverflow = "";

const pointKey = (p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;

const readCenter = () => {
  const c = map.getCenter().wrap();
  return { lat: Number(c.lat.toFixed(7)), lng: Number(c.lng.toFixed(7)) };
};

const resolveAddress = async () => {
  clearTimeout(debounceTimer);
  const target = center.value;
  const seq = ++requestSeq;
  status.value = "loading";

  try {
    const data = await reverseGeocode(target.lat, target.lng);
    if (disposed || seq !== requestSeq) return; // карту уже сдвинули
    result.value = data;
    status.value = data.found ? "ready" : "notfound";
    resolved = { key: pointKey(target), status: status.value, result: data };
  } catch {
    if (disposed || seq !== requestSeq) return;
    result.value = null;
    status.value = "error";
  }
};

const onMoveStart = () => {
  moving.value = true;
  clearTimeout(debounceTimer);
  requestSeq++; // ответ для прежней точки больше не нужен
  status.value = "loading";
};

const onMoveEnd = () => {
  moving.value = false;
  clearTimeout(debounceTimer);
  center.value = readCenter();

  // Масштабирование и изменение размера окна точку не меняют
  if (resolved?.key === pointKey(center.value)) {
    result.value = resolved.result;
    status.value = resolved.status;
    return;
  }

  status.value = "loading";
  debounceTimer = setTimeout(resolveAddress, GEOCODE_DELAY_MS);
};

const initMap = async () => {
  try {
    const module = await import("leaflet");
    const L = module.default || module;
    if (disposed) return;
    leaflet = L;

    const start = props.point
      ? [props.point.lat, props.point.lng]
      : DEFAULT_CENTER;

    map = L.map(mapEl.value, {
      zoomControl: false,
      // Масштаб вокруг центра: приближение не уводит выбранную точку
      scrollWheelZoom: "center",
      doubleClickZoom: "center",
      touchZoom: "center",
      minZoom: 3,
    }).setView(start, props.point ? POINT_ZOOM : DEFAULT_ZOOM);

    L.control
      .zoom({
        position: "bottomright",
        zoomInTitle: "Приблизить",
        zoomOutTitle: "Отдалить",
      })
      .addTo(map);

    L.tileLayer(config.public.mapTileUrl, {
      maxZoom: 19,
      // Тайл-серверы OSM отклоняют запросы без Referer
      referrerPolicy: "strict-origin-when-cross-origin",
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    })
      .on("tileload", () => {
        tilesLoaded = true;
        tilesFailed.value = false;
      })
      .on("tileerror", () => {
        if (!tilesLoaded) tilesFailed.value = true;
      })
      .addTo(map);

    map.on("movestart", onMoveStart);
    map.on("moveend", onMoveEnd);
    map.on("click", () => (results.value = null));
    // Покупатель двигает карту сам — запоздавшее «Найти меня» её не уведёт
    map.on("dragstart", () => {
      cancelLocate();
      geoMessage.value = "";
    });

    // Сначала подгоняем размер контейнера, и только потом читаем центр:
    // иначе адрес определяется для точки, которой уже нет под меткой
    await nextTick();
    if (disposed || !map) return;
    map.invalidateSize();

    mapReady.value = true;
    center.value = readCenter();
    resolveAddress();
  } catch (e) {
    console.error("Map init failed", e);
    mapError.value =
      "Не удалось загрузить карту. Проверьте интернет и попробуйте ещё раз.";
  }
};

const runSearch = async () => {
  const text = query.value.trim();
  if (text.length < 2 || !map) return;

  const seq = ++searchSeq;
  searching.value = true;
  searchError.value = "";
  results.value = null;

  try {
    const found = await searchAddress(text, center.value);
    if (disposed || seq !== searchSeq) return;
    results.value = found;
  } catch (e) {
    if (disposed || seq !== searchSeq) return;
    searchError.value =
      e?.status === 429
        ? "Слишком много запросов. Подождите минуту."
        : "Поиск не ответил. Попробуйте ещё раз.";
  } finally {
    if (seq === searchSeq) searching.value = false;
  }
};

const onQueryInput = () => {
  results.value = null;
  searchError.value = "";
};

// ─── «Найти меня» ───────────────────────────────────────────────────
const getPosition = (enableHighAccuracy) =>
  new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy,
      timeout: 10000,
      maximumAge: 30000,
    }),
  );

const cancelLocate = () => {
  locateSeq++;
  locating.value = false;
};

const showMyLocation = ({ latitude, longitude, accuracy }) => {
  const L = leaflet;
  const here = L.latLng(latitude, longitude);

  myLocation?.remove();
  myLocation = L.layerGroup([
    L.circle(here, {
      radius: accuracy,
      weight: 1,
      opacity: 0.4,
      fillOpacity: 0.1,
      interactive: false,
    }),
    L.circleMarker(here, {
      radius: 7,
      color: "#fff",
      weight: 2,
      fillColor: "#2563eb",
      fillOpacity: 1,
      interactive: false,
    }),
  ]).addTo(map);

  // На компьютере точность бывает в километры — показываем весь круг
  const rough = accuracy > 100;
  const zoom = rough
    ? Math.max(
        11,
        Math.min(POINT_ZOOM, map.getBoundsZoom(here.toBounds(accuracy * 2))),
      )
    : POINT_ZOOM;
  map.setView(here, zoom);

  if (rough) {
    const distance =
      accuracy >= 1000
        ? `${(accuracy / 1000).toFixed(1)} км`
        : `${Math.round(accuracy)} м`;
    geoMessage.value = `Местоположение определено примерно (±${distance}). Подвиньте карту, чтобы метка стояла точно.`;
  }
};

const locateMe = async () => {
  if (!map || locating.value) return;
  geoMessage.value = "";
  results.value = null;

  // Браузер отдаёт координаты только по https (и на localhost)
  if (!window.isSecureContext || !navigator.geolocation) {
    geoMessage.value =
      "Здесь определить местоположение нельзя. Найдите место поиском или на карте.";
    return;
  }

  locating.value = true;
  const seq = ++locateSeq;

  try {
    // Нет GPS-сигнала (в помещении) — пробуем по Wi-Fi и сотовой сети
    const position = await getPosition(true).catch((e) => {
      if (e.code === 1 || disposed || seq !== locateSeq) throw e;
      return getPosition(false);
    });
    if (disposed || seq !== locateSeq) return;
    showMyLocation(position.coords);
  } catch (e) {
    if (disposed || seq !== locateSeq) return;
    geoMessage.value =
      e?.code === 1
        ? "Доступ к местоположению запрещён. Разрешите его в настройках браузера или телефона."
        : "Не удалось определить местоположение. Проверьте, что геолокация включена, или найдите место поиском.";
  } finally {
    if (seq === locateSeq) locating.value = false;
  }
};

const pickResult = (item) => {
  cancelLocate();
  results.value = null;
  // Масштаб по размеру найденного: город целиком, дом — вплотную
  const zoom = item.bounds
    ? Math.min(map.getBoundsZoom(item.bounds), 18)
    : POINT_ZOOM;
  document.activeElement?.blur(); // убрать клавиатуру телефона
  map.setView([item.lat, item.lng], zoom);
};

const canConfirm = computed(
  () => mapReady.value && !moving.value && status.value !== "loading",
);

const confirm = () => {
  if (!canConfirm.value) return;
  const found = status.value === "ready";
  emit("confirm", {
    lat: center.value.lat,
    lng: center.value.lng,
    address: found ? result.value.address : null,
    precise: found && result.value.precise,
  });
};

const details = computed(() => {
  const parts = status.value === "ready" ? result.value?.parts : null;
  if (!parts) return [];
  return [
    ["Страна", parts.country],
    ["Область", parts.region],
    ["Район", parts.district],
    ["Город/село", parts.settlement],
    ["Улица", parts.street],
    ["Дом", parts.house],
  ].filter(([, value]) => value);
});

const onKeydown = (e) => {
  if (e.key === "Escape") {
    e.stopPropagation();
    if (results.value) results.value = null;
    else emit("close");
    return;
  }
  // Tab не уходит из окна в форму под ним
  if (e.key === "Tab" && dialogEl.value) {
    const items = [
      ...dialogEl.value.querySelectorAll(
        'button:not([disabled]), input, a[href], [tabindex="0"]',
      ),
    ];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const inside = dialogEl.value.contains(document.activeElement);
    if (e.shiftKey && (!inside || document.activeElement === first)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (!inside || document.activeElement === last)) {
      e.preventDefault();
      first.focus();
    }
  }
};

onMounted(() => {
  previousFocus = document.activeElement;
  previousOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  window.addEventListener("keydown", onKeydown);
  // Не поле поиска: на телефоне сразу выехала бы клавиатура и закрыла карту
  nextTick(() => {
    dialogEl.value?.focus();
    initMap();
  });
});

onBeforeUnmount(() => {
  disposed = true;
  clearTimeout(debounceTimer);
  window.removeEventListener("keydown", onKeydown);
  document.body.style.overflow = previousOverflow;
  map?.remove();
  map = null;
  previousFocus?.focus?.();
});
</script>

<template>
  <Teleport to="body">
    <div class="modal d-block address-map-modal" @click.self="emit('close')">
      <div
        ref="dialogEl"
        class="amp-window shadow-lg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="amp-title"
        tabindex="-1"
      >
        <div class="amp-header">
          <h5 id="amp-title" class="m-0 fw-bold">Выберите адрес на карте</h5>
          <button
            type="button"
            class="btn-close"
            aria-label="Закрыть карту"
            @click="emit('close')"
          ></button>
        </div>

        <form class="amp-search" role="search" @submit.prevent="runSearch">
          <div class="input-group">
            <input
              v-model="query"
              type="search"
              enterkeyhint="search"
              class="form-control"
              maxlength="200"
              placeholder="Город, улица, дом или название места"
              aria-label="Поиск адреса"
              @input="onQueryInput"
            />
            <button
              type="submit"
              class="btn btn-primary px-3"
              :disabled="searching || !mapReady || query.trim().length < 2"
            >
              <span
                v-if="searching"
                class="spinner-border spinner-border-sm"
              ></span>
              <i v-else class="bi bi-search"></i>
              <span class="d-none d-sm-inline ms-2">Найти</span>
            </button>
          </div>

          <div v-if="searchError" class="amp-results p-3 small text-danger">
            {{ searchError }}
          </div>
          <div v-else-if="results" class="amp-results list-group">
            <div v-if="!results.length" class="p-3 small text-muted">
              Ничего не найдено. Уточните запрос или найдите место на карте.
            </div>
            <button
              v-for="(item, i) in results"
              :key="i"
              type="button"
              class="list-group-item list-group-item-action"
              @click="pickResult(item)"
            >
              <div class="fw-semibold">{{ item.title }}</div>
              <div class="small text-muted">{{ item.subtitle }}</div>
            </button>
          </div>
        </form>

        <div class="amp-map-wrap">
          <div ref="mapEl" class="amp-map"></div>

          <template v-if="mapReady">
            <div class="amp-dot"></div>
            <div class="amp-pin" :class="{ 'is-moving': moving }">
              <!-- Остриё — нижняя точка SVG (x=18, y=48), без зависимости от метрик шрифта -->
              <svg
                viewBox="0 0 36 48"
                width="36"
                height="48"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  d="M18 0C8.06 0 0 8.06 0 18c0 13.5 18 30 18 30s18-16.5 18-30C36 8.06 27.94 0 18 0z"
                  fill="#dc2626"
                />
                <circle cx="18" cy="18" r="6.5" fill="#fff" />
              </svg>
            </div>
            <button
              type="button"
              class="btn btn-light amp-locate shadow"
              :disabled="locating"
              title="Показать моё местоположение"
              @click="locateMe"
            >
              <span
                v-if="locating"
                class="spinner-border spinner-border-sm text-primary"
              ></span>
              <i v-else class="bi bi-crosshair text-primary"></i>
              <span>{{ locating ? "Ищем…" : "Найти меня" }}</span>
            </button>
          </template>

          <div
            v-if="geoMessage"
            class="amp-geo-message alert alert-warning shadow-sm"
            role="status"
          >
            <span>{{ geoMessage }}</span>
            <button
              type="button"
              class="btn-close flex-shrink-0"
              aria-label="Скрыть сообщение"
              @click="geoMessage = ''"
            ></button>
          </div>

          <div v-if="!mapReady" class="amp-cover">
            <div v-if="mapError" class="text-danger text-center px-4">
              {{ mapError }}
            </div>
            <div v-else class="spinner-border text-primary"></div>
          </div>
          <div v-if="tilesFailed" class="amp-tiles-error alert alert-warning">
            Карта не загружается. Проверьте интернет.
          </div>
        </div>

        <div class="amp-footer">
          <div class="amp-info" aria-live="polite">
            <div v-if="status === 'loading'" class="text-muted">
              <span class="spinner-border spinner-border-sm me-2"></span>
              Определяем адрес…
            </div>
            <template v-else-if="status === 'ready'">
              <div class="amp-address fw-bold">{{ result.address }}</div>
              <div class="amp-details small text-muted">
                <span v-for="[label, value] in details" :key="label">
                  {{ label }}: <span class="text-body">{{ value }}</span>
                </span>
              </div>
            </template>
            <div v-else class="text-warning-emphasis">
              <i class="bi bi-exclamation-triangle-fill me-1"></i>
              {{
                status === "notfound"
                  ? "У этой точки нет адреса."
                  : "Не удалось определить адрес."
              }}
              Точку можно подтвердить, а адрес вписать вручную.
              <button
                v-if="status === 'error'"
                type="button"
                class="btn btn-link btn-sm p-0 align-baseline"
                @click="resolveAddress"
              >
                Повторить
              </button>
            </div>
            <div v-if="center" class="amp-coords small text-muted">
              {{ center.lat.toFixed(6) }}, {{ center.lng.toFixed(6) }}
            </div>
          </div>

          <button
            type="button"
            class="btn btn-primary btn-lg w-100 rounded-pill amp-confirm"
            :disabled="!canConfirm"
            @click="confirm"
          >
            Подтвердить адрес
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* Выше шапки и офф-канваса (до 2100), ниже тостов (9999) */
.address-map-modal.modal {
  z-index: 9995;
  display: flex !important;
  align-items: center;
  justify-content: center;
  background: rgba(15, 23, 42, 0.55);
}

.amp-window {
  display: flex;
  flex-direction: column;
  width: min(1100px, 94vw);
  height: 92vh;
  height: 92dvh;
  background: #fff;
  border-radius: 16px;
  overflow: hidden;
  outline: none;
}

.amp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.75rem 1rem;
}

.amp-search {
  position: relative;
  padding: 0 1rem 0.75rem;
}

.amp-results {
  position: absolute;
  top: calc(100% - 0.5rem);
  left: 1rem;
  right: 1rem;
  z-index: 5;
  max-height: 45vh;
  overflow-y: auto;
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18);
}

/* isolation — внутренние z-index Leaflet (до 1000) не выходят за карту и
   не перекрывают список результатов поиска */
.amp-map-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  isolation: isolate;
}

.amp-map {
  position: absolute;
  inset: 0;
  background: #e8eef3;
}

/* Метка поверх карты: кончик — точно в центре, касания проходят сквозь неё */
.amp-pin,
.amp-dot {
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: 1001;
  pointer-events: none;
}

.amp-pin {
  transform: translate(-50%, -100%);
  filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.35));
  transition: transform 0.15s ease;
}

/* Блок 36×48: низ блока (y=48) = остриё = центр карты */
.amp-pin svg {
  display: block;
  width: 36px;
  height: 48px;
}

.amp-pin.is-moving {
  transform: translate(-50%, calc(-100% - 10px));
}

.amp-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: rgba(15, 23, 42, 0.6);
  transform: translate(-50%, -50%);
}

/* Слева снизу: справа — кнопки масштаба и подпись карты */
.amp-locate {
  position: absolute;
  left: 12px;
  bottom: 20px;
  z-index: 1001;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 44px;
  padding-inline: 1rem;
  border-radius: 999px;
  font-weight: 600;
}

.amp-locate:disabled {
  opacity: 1;
}

.amp-locate i {
  font-size: 1.25rem;
  line-height: 1;
}

.amp-geo-message {
  position: absolute;
  top: 0.75rem;
  left: 50%;
  z-index: 1002;
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  width: max-content;
  max-width: min(92%, 480px);
  margin: 0;
  transform: translateX(-50%);
  font-size: 0.9rem;
}

.amp-cover {
  position: absolute;
  inset: 0;
  z-index: 1002;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f1f5f9;
}

.amp-tiles-error {
  position: absolute;
  top: 0.75rem;
  left: 50%;
  z-index: 1002;
  width: max-content;
  max-width: 90%;
  margin: 0;
  transform: translateX(-50%);
}

.amp-footer {
  padding: 0.75rem 1rem calc(0.75rem + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid #e2e8f0;
}

/* Высота постоянная: иначе карта меняла бы размер на каждом новом адресе */
.amp-info {
  height: 6.75rem;
  overflow-y: auto;
  margin-bottom: 0.5rem;
}

.amp-address {
  font-size: 1.05rem;
}

.amp-details {
  display: flex;
  flex-wrap: wrap;
  column-gap: 0.9rem;
}

@media (max-width: 767.98px) {
  .amp-window {
    width: 100%;
    height: 100vh;
    height: 100dvh;
    border-radius: 0;
  }

  .amp-header {
    padding-top: calc(0.75rem + env(safe-area-inset-top, 0px));
  }

  .amp-info {
    height: 7.5rem;
  }
}

/* Телефон горизонтально: больше места карте */
@media (max-height: 500px) {
  .amp-window {
    height: 100vh;
    height: 100dvh;
  }

  .amp-header {
    padding-block: 0.35rem;
  }

  .amp-search {
    padding-bottom: 0.35rem;
  }

  .amp-info {
    height: 3rem;
  }

  .amp-confirm {
    padding-block: 0.25rem;
    font-size: 1rem;
  }
}
</style>

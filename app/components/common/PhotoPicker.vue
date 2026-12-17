<script setup>
// Фото человека (должника, клиента): снять камерой прямо сейчас или загрузить
// файл. Снимок уменьшается до ~1024 px (JPEG) — телефонное фото на 5–8 МБ
// не упирается в лимиты загрузки. Результат — File в v-model.
const props = defineProps({
  modelValue: { type: Object, default: null },
  // Уже сохранённое фото (адрес картинки) — показываем, пока не выбрано новое
  currentUrl: { type: String, default: "" },
  size: { type: Number, default: 72 },
  compact: { type: Boolean, default: false },
});
const emit = defineEmits(["update:modelValue"]);

const MAX_SIDE = 1024;
const QUALITY = 0.85;

const fileEl = ref(null);
const captureEl = ref(null);
const videoEl = ref(null);
const cameraOpen = ref(false);
const sheetOpen = ref(false);
const cameraError = ref("");
const busy = ref(false);
let stream = null;

const previewUrl = ref("");
watch(
  () => props.modelValue,
  (file) => {
    if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
    previewUrl.value = file ? URL.createObjectURL(file) : "";
  },
  { immediate: true },
);

const shownUrl = computed(() => previewUrl.value || props.currentUrl);
const hasPhoto = computed(() => !!shownUrl.value);

// Уменьшаем изображение (File или <video>) до JPEG с длинной стороной MAX_SIDE
const toJpeg = (source, w, h) =>
  new Promise((resolve, reject) => {
    const k = Math.min(1, MAX_SIDE / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) =>
        blob
          ? resolve(new File([blob], `photo-${Date.now()}.jpg`, { type: "image/jpeg" }))
          : reject(new Error("toBlob")),
      "image/jpeg",
      QUALITY,
    );
  });

const fromFile = async (file) => {
  if (!file) return;
  busy.value = true;
  try {
    const bitmap = await createImageBitmap(file);
    const jpeg = await toJpeg(bitmap, bitmap.width, bitmap.height);
    bitmap.close?.();
    emit("update:modelValue", jpeg);
  } catch {
    // Формат браузер не прочитал — отправляем как есть, сервер проверит сам
    emit("update:modelValue", file);
  } finally {
    busy.value = false;
  }
};

const onFile = (e) => {
  fromFile(e.target.files?.[0]);
  e.target.value = "";
};

const stopStream = () => {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
};

const pickGallery = () => {
  sheetOpen.value = false;
  fileEl.value?.click();
};

// Камеры устройства: на телефоне — фронтальная и основная, на ноутбуке обычно одна
// (тогда кнопка «Сменить камеру» не показывается)
const cameras = ref([]);
const cameraIndex = ref(0);
const mirrored = ref(true);
const switching = ref(false);
const canSwitch = computed(() => cameras.value.length > 1);

const attachStream = async (constraints) => {
  stopStream();
  stream = await navigator.mediaDevices.getUserMedia({ video: constraints, audio: false });
  await nextTick();
  if (videoEl.value) {
    videoEl.value.srcObject = stream;
    await videoEl.value.play();
  }
  // Подписи и список камер доступны только после разрешения доступа
  const track = stream.getVideoTracks()[0];
  const settings = track?.getSettings?.() || {};
  const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
  cameras.value = list;
  const at = list.findIndex((d) => d.deviceId && d.deviceId === settings.deviceId);
  cameraIndex.value = at >= 0 ? at : 0;
  // Зеркалим только фронтальную камеру: основная снимает «как есть»
  const rear = settings.facingMode === "environment" || /back|rear|environment|задн|основн/i.test(track?.label || "");
  mirrored.value = !rear;
};

const cameraFail = (e) => {
  cameraError.value =
    e?.name === "NotAllowedError"
      ? "Доступ к камере запрещён. Разрешите его в браузере или загрузите файл."
      : "Камера не найдена. Загрузите фото файлом.";
};

const openCamera = async () => {
  sheetOpen.value = false;
  cameraError.value = "";
  // Нет камеры в браузере (http не на localhost) — системная камера телефона
  if (!navigator.mediaDevices?.getUserMedia) {
    captureEl.value?.click();
    return;
  }
  cameras.value = [];
  mirrored.value = true;
  cameraOpen.value = true;
  try {
    await attachStream({ facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } });
  } catch (e) {
    cameraFail(e);
  }
};

// Следующая камера по кругу: фронтальная → основная → …
const switchCamera = async () => {
  if (!canSwitch.value || switching.value) return;
  switching.value = true;
  const next = (cameraIndex.value + 1) % cameras.value.length;
  try {
    await attachStream({
      deviceId: { exact: cameras.value[next].deviceId },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    });
  } catch (e) {
    cameraFail(e);
  } finally {
    switching.value = false;
  }
};

const closeCamera = () => {
  stopStream();
  cameraOpen.value = false;
};

const snap = async () => {
  const v = videoEl.value;
  if (!v?.videoWidth) return;
  busy.value = true;
  try {
    const jpeg = await toJpeg(v, v.videoWidth, v.videoHeight);
    emit("update:modelValue", jpeg);
    closeCamera();
  } finally {
    busy.value = false;
  }
};

const clear = () => {
  sheetOpen.value = false;
  emit("update:modelValue", null);
};

// Esc закрывает только камеру: в capture-фазе, чтобы не закрылось и окно под ней
const onCameraKey = (e) => {
  if (e.key === "Escape") {
    e.stopPropagation();
    e.preventDefault();
    if (cameraOpen.value) closeCamera();
    else sheetOpen.value = false;
  }
};
watch(
  () => cameraOpen.value || sheetOpen.value,
  (open) => {
    if (open) window.addEventListener("keydown", onCameraKey, true);
    else window.removeEventListener("keydown", onCameraKey, true);
  },
);

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onCameraKey, true);
  stopStream();
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
});
</script>

<template>
  <div class="pp" :class="{ 'pp--compact': compact }">
    <div class="pp-thumb" :style="{ width: size + 'px', height: size + 'px' }">
      <img v-if="hasPhoto" :src="shownUrl" alt="Фото" />
      <i v-else class="bi bi-person-bounding-box"></i>
    </div>
    <div class="pp-actions">
      <button type="button" class="btn btn-sm btn-primary rounded-pill px-3" :disabled="busy" @click="sheetOpen = true">
        <i class="bi bi-camera-fill me-1"></i>{{ hasPhoto ? "Изменить фото" : "Добавить фото" }}
      </button>
    </div>
    <input ref="fileEl" type="file" accept="image/*" class="d-none" @change="onFile" />
    <input ref="captureEl" type="file" accept="image/*" capture="user" class="d-none" @change="onFile" />

    <Teleport to="body">
      <!-- Выбор источника: одна кнопка открывает «Камера» и «Из галереи» -->
      <Transition name="pp-sheet">
        <div v-if="sheetOpen" class="pp-sheet-back" @click.self="sheetOpen = false">
          <div class="pp-sheet" role="dialog" aria-modal="true" aria-label="Добавить фото">
            <div class="pp-sheet-grab" aria-hidden="true"></div>
            <div class="pp-sheet-title">Фото</div>
            <div class="pp-tiles">
              <button type="button" class="pp-tile pp-tile--gallery" @click="pickGallery">
                <span class="pp-tile-icon"><i class="bi bi-images"></i></span>
                <span class="pp-tile-text">
                  <span class="pp-tile-label">Из галереи</span>
                  <span class="pp-tile-hint">Выбрать готовое фото</span>
                </span>
              </button>
              <button type="button" class="pp-tile pp-tile--camera" @click="openCamera">
                <span class="pp-tile-icon"><i class="bi bi-camera-fill"></i></span>
                <span class="pp-tile-text">
                  <span class="pp-tile-label">Камера</span>
                  <span class="pp-tile-hint">Снять сейчас</span>
                </span>
              </button>
            </div>
            <div class="pp-sheet-foot">
              <button v-if="hasPhoto && modelValue" type="button" class="btn btn-link text-danger" @click="clear">
                Убрать фото
              </button>
              <button type="button" class="btn btn-light rounded-pill px-4 ms-auto" @click="sheetOpen = false">
                Отмена
              </button>
            </div>
          </div>
        </div>
      </Transition>

      <div v-if="cameraOpen" class="pp-overlay" role="dialog" aria-modal="true" aria-label="Фото">
        <div class="pp-cam">
          <div v-if="cameraError" class="pp-err">
            <i class="bi bi-camera-video-off"></i>
            <div>{{ cameraError }}</div>
          </div>
          <video v-else ref="videoEl" playsinline muted :class="{ 'pp-mirror': mirrored }"></video>
          <div class="pp-cam-actions">
            <button type="button" class="btn btn-light rounded-pill px-4" @click="closeCamera">Отмена</button>
            <button
              v-if="canSwitch && !cameraError"
              type="button"
              class="btn btn-outline-light rounded-pill px-3"
              :disabled="switching || busy"
              aria-label="Сменить камеру"
              @click="switchCamera"
            >
              <i class="bi bi-camera-reverse me-1"></i>Сменить камеру
            </button>
            <button v-if="!cameraError" type="button" class="btn btn-primary rounded-pill px-4 fw-bold" :disabled="busy" @click="snap">
              <i class="bi bi-camera-fill me-1"></i>Сделать снимок
            </button>
            <button v-else type="button" class="btn btn-primary rounded-pill px-4" @click="closeCamera(); fileEl.click()">
              Загрузить файл
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.pp { display: flex; align-items: center; gap: 12px; }
.pp-thumb {
  flex: none; border-radius: 50%; overflow: hidden; background: #eef1f6;
  display: flex; align-items: center; justify-content: center; color: #9aa3b2; font-size: 1.6rem;
  border: 2px solid #fff; box-shadow: 0 1px 4px rgba(0,0,0,.15);
}
.pp-thumb img { width: 100%; height: 100%; object-fit: cover; }
.pp-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.pp-overlay {
  position: fixed; inset: 0; z-index: 3000; background: rgba(0,0,0,.75);
  display: flex; align-items: center; justify-content: center; padding: 16px;
}
.pp-cam { background: #111; border-radius: 16px; padding: 12px; max-width: 640px; width: 100%; }
.pp-cam video { width: 100%; max-height: 60vh; border-radius: 10px; background: #000; }
.pp-cam video.pp-mirror { transform: scaleX(-1); }
.pp-cam-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; margin-top: 12px; }
.pp-err { color: #fff; text-align: center; padding: 32px 12px; }
.pp-err i { font-size: 2rem; display: block; margin-bottom: 8px; }

/* Окно выбора: на телефоне — шторка снизу, на широком экране — карточка по центру */
.pp-sheet-back {
  position: fixed; inset: 0; z-index: 2900; background: rgba(15,23,42,.5);
  display: flex; align-items: flex-end; justify-content: center;
}
.pp-sheet {
  width: 100%; background: #fff; border-radius: 22px 22px 0 0;
  padding: 10px 16px calc(16px + env(safe-area-inset-bottom));
  box-shadow: 0 -8px 32px rgba(0,0,0,.2);
}
.pp-sheet-grab { width: 40px; height: 4px; border-radius: 4px; background: #d5dbe5; margin: 0 auto 10px; }
.pp-sheet-title { text-align: center; font-weight: 700; margin-bottom: 12px; }
.pp-tiles { display: grid; grid-template-columns: 1fr; gap: 10px; }
/* телефон: сверху камера, снизу галерея */
.pp-tile--camera { order: 1; }
.pp-tile--gallery { order: 2; }
.pp-tile {
  display: flex; flex-direction: row; align-items: center; gap: 14px; text-align: left;
  border: 1px solid #e3e8f0; background: #f7f9fc; border-radius: 16px; padding: 14px 16px;
  min-height: 72px; cursor: pointer; transition: background .15s, transform .1s, border-color .15s;
}
.pp-tile:hover { background: #eef3fb; border-color: #c9d6ee; }
.pp-tile:active { transform: scale(.98); }
.pp-tile-icon {
  flex: none; width: 48px; height: 48px; border-radius: 14px; display: grid; place-items: center;
  font-size: 1.4rem; color: #fff; background: var(--bs-primary, #0d6efd);
}
.pp-tile--gallery .pp-tile-icon { background: #6f42c1; }
.pp-tile-label { font-weight: 700; display: block; }
.pp-tile-hint { display: block; font-size: .8rem; color: #6b7585; }
.pp-tile-text { display: block; }
.pp-sheet-foot { display: flex; align-items: center; margin-top: 12px; }
@media (min-width: 576px) {
  .pp-sheet-back { align-items: center; padding: 16px; }
  .pp-sheet { max-width: 460px; border-radius: 22px; padding: 20px; }
  .pp-sheet-grab { display: none; }
  .pp-tiles { grid-template-columns: 1fr 1fr; }
  /* широкий экран: слева галерея, справа камера */
  .pp-tile--gallery { order: 1; }
  .pp-tile--camera { order: 2; }
  .pp-tile { flex-direction: column; justify-content: center; text-align: center; padding: 20px 12px; min-height: 140px; }
}
.pp-sheet-enter-active, .pp-sheet-leave-active { transition: opacity .18s ease; }
.pp-sheet-enter-active .pp-sheet, .pp-sheet-leave-active .pp-sheet { transition: transform .22s ease; }
.pp-sheet-enter-from, .pp-sheet-leave-to { opacity: 0; }
.pp-sheet-enter-from .pp-sheet, .pp-sheet-leave-to .pp-sheet { transform: translateY(24px); }
@media (prefers-reduced-motion: reduce) {
  .pp-sheet-enter-active, .pp-sheet-leave-active, .pp-sheet-enter-active .pp-sheet, .pp-sheet-leave-active .pp-sheet { transition: none; }
}
</style>

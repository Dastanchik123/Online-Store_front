<script setup>
// Кнопка «сканировать камерой телефона». Логика камеры та же, что на /tsd.
// continuous=false — после первого кода камера закрывается; true — сканируем
// подряд, и один и тот же код повторно не засчитывается, пока его не убрали из
// кадра (иначе коробка перед камерой набивала бы +1 каждую секунду).
const props = defineProps({
  continuous: { type: Boolean, default: false },
  status: { type: String, default: "" },
  label: { type: String, default: "" },
});
const emit = defineEmits(["scan"]);

const SAME_CODE_GAP_MS = 2000;
const NEXT_CODE_GAP_MS = 1000;

const supported = ref(false);
const open = ref(false);
const error = ref("");
const videoEl = ref(null);
const torchSupported = ref(false);
const torchOn = ref(false);
const scannedCount = ref(0);

let stream = null;
let controls = null;
// Номер сеанса: если камеру закрыли, пока она ещё запускалась, поток гасим
let session = 0;
let lastCode = "";
let lastSeenAt = 0;
let lastEmitAt = 0;

const stop = () => {
  session++;
  controls?.stop();
  controls = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  torchSupported.value = false;
  torchOn.value = false;
};

const close = () => {
  stop();
  open.value = false;
  error.value = "";
};

const beep = () => {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
    osc.onended = () => ctx.close();
  } catch {
    // звука нет — не критично
  }
};

const detected = (raw) => {
  const code = String(raw || "").trim();
  if (!code || !open.value) return;

  const now = performance.now();
  const stillInFrame = code === lastCode && now - lastSeenAt < SAME_CODE_GAP_MS;
  if (stillInFrame) {
    lastSeenAt = now;
    return;
  }
  if (now - lastEmitAt < NEXT_CODE_GAP_MS) return;

  lastCode = code;
  lastSeenAt = now;
  lastEmitAt = now;
  scannedCount.value++;
  beep();
  if (!props.continuous) close();
  emit("scan", code);
};

const setTorch = async (on) => {
  const track = stream?.getVideoTracks()[0];
  if (!track) return;
  try {
    await track.applyConstraints({ advanced: [{ torch: on }] });
    torchOn.value = on;
  } catch (e) {
    console.warn("Фонарик недоступен:", e);
  }
};

const tune = async () => {
  const track = stream?.getVideoTracks()[0];
  const caps = track?.getCapabilities?.() || {};
  const advanced = ["focusMode", "exposureMode", "whiteBalanceMode"]
    .filter((k) => caps[k]?.includes("continuous"))
    .map((k) => ({ [k]: "continuous" }));
  if (advanced.length) await track.applyConstraints({ advanced }).catch(() => {});
  torchSupported.value = !!caps.torch;
};

const start = async () => {
  stop();
  const mine = session;
  open.value = true;
  error.value = "";
  scannedCount.value = 0;
  lastCode = "";
  lastEmitAt = 0;
  await nextTick();

  try {
    const s = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    if (mine !== session) return s.getTracks().forEach((t) => t.stop());
    stream = s;
    videoEl.value.srcObject = s;
    await videoEl.value.play();
    await tune();
    if (mine !== session) return;

    if ("BarcodeDetector" in window) {
      const detector = new window.BarcodeDetector();
      const tick = async () => {
        if (mine !== session) return;
        try {
          const found = await detector.detect(videoEl.value);
          if (found.length && mine === session) detected(found[0].rawValue);
        } catch {
          // кадр ещё не готов
        }
        if (mine === session) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } else {
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      const { DecodeHintType } = await import("@zxing/library");
      const reader = new BrowserMultiFormatReader(new Map([[DecodeHintType.TRY_HARDER, true]]));
      const c = await reader.decodeFromStream(s, videoEl.value, (result) => {
        if (result && mine === session) detected(result.getText());
      });
      if (mine !== session) c.stop();
      else controls = c;
    }
  } catch (e) {
    if (mine !== session) return;
    console.error(e);
    error.value =
      e?.name === "NotAllowedError"
        ? "Доступ к камере запрещён. Разрешите его в настройках телефона или браузера."
        : "Не удалось запустить камеру";
  }
};

onMounted(() => {
  // На http (кроме localhost) браузер камеру не отдаёт — кнопку не показываем
  supported.value = !!navigator.mediaDevices?.getUserMedia;
});
onBeforeUnmount(stop);

defineExpose({ close });
</script>

<template>
  <button
    v-if="supported"
    type="button"
    v-bind="$attrs"
    aria-label="Сканировать камерой"
    title="Сканировать штрихкод камерой"
    @click="start"
  >
    <i class="bi bi-camera"></i><span v-if="label" class="ms-1">{{ label }}</span>
  </button>

  <Teleport to="body">
    <div v-if="open" class="bcam">
      <div class="bcam-head">
        <span class="bcam-title">{{ error ? "Камера" : "Наведите на штрихкод" }}</span>
        <button v-if="torchSupported" type="button" class="bcam-btn" :class="{ active: torchOn }" aria-label="Фонарик" @click="setTorch(!torchOn)">
          <i class="bi bi-lightbulb"></i>
        </button>
        <button type="button" class="bcam-btn" aria-label="Закрыть камеру" @click="close">
          <i class="bi bi-x-lg"></i>
        </button>
      </div>
      <div v-if="error" class="bcam-error">{{ error }}</div>
      <video v-show="!error" ref="videoEl" class="bcam-video" muted playsinline></video>
      <div v-if="continuous && !error" class="bcam-status">
        Отсканировано: {{ scannedCount }}<span v-if="status"> · {{ status }}</span>
      </div>
    </div>
  </Teleport>
</template>

<script>
export default { inheritAttrs: false };
</script>

<style scoped>
.bcam {
  position: fixed;
  left: 50%;
  bottom: calc(8px + env(safe-area-inset-bottom, 0px));
  transform: translateX(-50%);
  width: min(420px, calc(100vw - 16px));
  z-index: 9995;
  background: #0f172a;
  color: #fff;
  border-radius: 16px;
  overflow: hidden;
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.4);
}
.bcam-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
}
.bcam-title {
  flex: 1;
  font-weight: 600;
  font-size: 0.9rem;
}
.bcam-btn {
  width: 40px;
  height: 40px;
  border: 0;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}
.bcam-btn.active {
  background: #facc15;
  color: #0f172a;
}
.bcam-video {
  display: block;
  width: 100%;
  height: 30vh;
  object-fit: cover;
}
.bcam-error {
  padding: 12px;
  font-size: 0.875rem;
}
.bcam-status {
  padding: 8px 12px;
  font-size: 0.8125rem;
}
</style>

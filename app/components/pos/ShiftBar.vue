<script setup lang="ts">
// Смена веб-кассы: статус, X-отчёт, закрытие (Z), внесение и изъятие.
// Смену отдельно открывать не нужно: pos.vue вызывает ensureOpen() перед
// первой оплатой — кассир только называет сумму в ящике.
const props = defineProps<{ cartCount: number }>();

const ui = useUiStore();
const { printHtml } = usePrinter();
const posShift = usePosShift();
const { shift, suggestedOpeningCash, modalOpen } = posShift;

type AmountMode = "open" | "close" | "deposit" | "withdrawal";
const amountModal = ref<{
  mode: AmountMode;
  title: string;
  prompt: string;
  allowZero: boolean;
  withComment: boolean;
} | null>(null);
const amountText = ref("");
const commentText = ref("");
const amountError = ref("");
const busy = ref(false);
const amountInput = ref<HTMLInputElement | null>(null);
let amountResolve: ((value: number | null) => void) | null = null;

const report = ref<{ title: string; html: string } | null>(null);
const printing = ref(false);

watch([amountModal, report], ([a, r]) => {
  modalOpen.value = !!a || !!r;
});

const money = (value: any) =>
  `${(Number(value) || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 })} сом`;

const statusText = computed(() => {
  if (!shift.value) return "Смена закрыта";
  const time = new Date(shift.value.opened_at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `Смена №${shift.value.number} с ${time}`;
});

const errorText = (e: any, fallback: string) => e?.data?.message || e?.message || fallback;

const handleError = (e: any, fallback: string) => {
  if (posShift.isShiftClosedError(e)) posShift.forget();
  ui.addToast(errorText(e, fallback), "warning");
};

// ---------- окно суммы ----------
const askAmount = (opts: {
  mode: AmountMode;
  title: string;
  prompt: string;
  allowZero: boolean;
  withComment?: boolean;
  initial?: number | null;
}): Promise<number | null> => {
  amountText.value = opts.initial != null ? String(opts.initial) : "";
  commentText.value = "";
  amountError.value = "";
  amountModal.value = {
    mode: opts.mode,
    title: opts.title,
    prompt: opts.prompt,
    allowZero: opts.allowZero,
    withComment: !!opts.withComment,
  };
  nextTick(() => {
    amountInput.value?.focus();
    amountInput.value?.select();
  });
  return new Promise((resolve) => {
    amountResolve = resolve;
  });
};

const finishAmount = (value: number | null) => {
  amountModal.value = null;
  const resolve = amountResolve;
  amountResolve = null;
  resolve?.(value);
};

const confirmAmount = () => {
  const raw = amountText.value.replace(/\s/g, "").replace(",", ".");
  const value = raw === "" && amountModal.value?.allowZero ? 0 : Number(raw);
  if (!Number.isFinite(value) || raw === "" && !amountModal.value?.allowZero) {
    amountError.value = "Введите сумму";
    return;
  }
  if (value < 0 || (!amountModal.value?.allowZero && value === 0)) {
    amountError.value = "Сумма должна быть больше 0";
    return;
  }
  if (value > 99_999_999) {
    amountError.value = "Слишком большая сумма";
    return;
  }
  finishAmount(Math.round(value * 100) / 100);
};

// ---------- операции ----------
/** Открыть смену, если её нет. false — кассир передумал или ошибка. */
const ensureOpen = async (): Promise<boolean> => {
  if (shift.value) return true;
  const amount = await askAmount({
    mode: "open",
    title: "Открытие смены",
    prompt: "Смена не открыта. Сколько наличных в ящике сейчас?",
    allowZero: true,
    initial: suggestedOpeningCash.value,
  });
  if (amount === null) return false;
  busy.value = true;
  try {
    const opened = await posShift.open(amount);
    ui.addToast(`Смена №${opened.number} открыта`, "success");
    return true;
  } catch (e) {
    handleError(e, "Не удалось открыть смену");
    return false;
  } finally {
    busy.value = false;
  }
};

const showReport = async (shiftId: number, title: string) => {
  try {
    report.value = { title, html: await posShift.reportHtml(shiftId) };
  } catch (e) {
    console.error(e);
    ui.addToast("Не удалось получить отчёт с сервера", "error");
  }
};

const xReport = async () => {
  busy.value = true;
  try {
    const current = await posShift.refresh();
    if (!current) {
      ui.addToast("Смена закрыта на сервере. Откройте новую смену", "warning");
      return;
    }
    await showReport(current.id, `X-отчёт — смена №${current.number}`);
  } catch (e) {
    handleError(e, "Не удалось получить X-отчёт");
  } finally {
    busy.value = false;
  }
};

const closeShift = async () => {
  if (props.cartCount > 0) {
    ui.addToast("Сначала завершите или очистите текущий чек", "warning");
    return;
  }
  busy.value = true;
  try {
    const expected = await posShift.expectedCash();
    busy.value = false;
    const counted = await askAmount({
      mode: "close",
      title: "Закрытие смены (Z-отчёт)",
      prompt: `Пересчитайте наличные в ящике и введите сумму. По учёту должно быть: ${money(expected)}`,
      allowZero: true,
    });
    if (counted === null) return;
    busy.value = true;
    const closed = await posShift.close(counted);
    const diff = Number(closed.cash_difference) || 0;
    ui.addToast(
      diff < 0
        ? `Смена №${closed.number} закрыта. Недостача: ${money(-diff)}`
        : diff > 0
          ? `Смена №${closed.number} закрыта. Излишек: ${money(diff)}`
          : `Смена №${closed.number} закрыта. Расхождений нет`,
      diff === 0 ? "success" : "warning",
      8000,
    );
    await showReport(closed.id, `Z-отчёт — смена №${closed.number}`);
  } catch (e) {
    handleError(e, "Не удалось закрыть смену");
  } finally {
    busy.value = false;
  }
};

const cashOperation = async (type: "deposit" | "withdrawal") => {
  busy.value = true;
  try {
    const inDrawer = type === "withdrawal" ? await posShift.expectedCash() : 0;
    busy.value = false;
    const amount = await askAmount({
      mode: type,
      title: type === "deposit" ? "Внесение наличных" : "Изъятие наличных",
      prompt: type === "deposit" ? "Сумма внесения" : `Сумма изъятия (в ящике: ${money(inDrawer)})`,
      allowZero: false,
      withComment: true,
    });
    if (amount === null) return;
    busy.value = true;
    await posShift.cashOperation(type, amount, commentText.value.trim());
    ui.addToast(`${type === "deposit" ? "Внесено" : "Изъято"}: ${money(amount)}`, "success");
  } catch (e) {
    handleError(e, "Операция не выполнена");
  } finally {
    busy.value = false;
  }
};

const printReport = async () => {
  if (!report.value) return;
  printing.value = true;
  try {
    await printHtml(report.value.html, { kind: "receipt" });
  } catch (e: any) {
    ui.addToast("Ошибка печати: " + (e?.message || e), "error");
  } finally {
    printing.value = false;
  }
};

const onKeydown = (e: KeyboardEvent) => {
  if (!amountModal.value && !report.value) return;
  // Под окном смены клавиши кассы (F-клавиши, сканер, Enter) не работают
  e.stopPropagation();
  if (e.key !== "Escape" && e.key !== "Enter") return;
  e.preventDefault();
  if (amountModal.value) {
    if (e.key === "Escape") finishAmount(null);
    else confirmAmount();
  } else if (e.key === "Escape") {
    report.value = null;
  } else {
    printReport();
  }
};

onMounted(async () => {
  // Перехватываем раньше обработчика кассы (capture), пока открыто окно смены
  window.addEventListener("keydown", onKeydown, true);
  try {
    await posShift.refresh();
  } catch (e) {
    console.error("Смена не загружена", e);
  }
});
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown, true);
  modalOpen.value = false;
});

defineExpose({ ensureOpen });
</script>

<template>
  <div class="d-flex align-items-center gap-2 flex-wrap">
    <span
      class="badge rounded-pill px-3 py-2 d-flex align-items-center gap-2"
      :class="shift ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'"
      role="status"
    >
      <i class="bi" :class="shift ? 'bi-circle-fill' : 'bi-circle'" style="font-size: 0.6rem"></i>
      {{ statusText }}
    </span>
    <template v-if="shift">
      <button class="btn btn-sm btn-light border rounded-3" :disabled="busy" @click="xReport">X-отчёт</button>
      <button class="btn btn-sm btn-light border rounded-3" :disabled="busy" @click="cashOperation('deposit')">Внесение</button>
      <button class="btn btn-sm btn-light border rounded-3" :disabled="busy" @click="cashOperation('withdrawal')">Изъятие</button>
      <button class="btn btn-sm btn-outline-danger rounded-3" :disabled="busy" @click="closeShift">Закрыть смену</button>
    </template>
    <button v-else class="btn btn-sm btn-primary rounded-3" :disabled="busy" @click="ensureOpen">Открыть смену</button>

    <Teleport to="body">
      <!-- Сумма: открытие, закрытие, внесение, изъятие -->
      <div v-if="amountModal" class="modal d-block" tabindex="-1" style="background: rgba(0, 0, 0, 0.5); z-index: 2000">
        <div class="modal-dialog modal-dialog-centered" style="max-width: 440px">
          <div class="modal-content rounded-4 border-0" role="dialog" aria-modal="true" :aria-label="amountModal.title">
            <div class="modal-header">
              <h5 class="modal-title fw-bold">{{ amountModal.title }}</h5>
              <button type="button" class="btn-close" aria-label="Отмена" @click="finishAmount(null)"></button>
            </div>
            <div class="modal-body">
              <label for="shift-amount" class="form-label">{{ amountModal.prompt }}</label>
              <input
                id="shift-amount"
                ref="amountInput"
                v-model="amountText"
                type="text"
                inputmode="decimal"
                autocomplete="off"
                class="form-control form-control-lg fw-bold"
                @input="amountError = ''"
              />
              <template v-if="amountModal.withComment">
                <label for="shift-comment" class="form-label small text-muted mt-3">Комментарий (необязательно)</label>
                <input id="shift-comment" v-model="commentText" type="text" maxlength="255" class="form-control" />
              </template>
              <div v-if="amountError" class="text-danger small mt-2" role="alert">{{ amountError }}</div>
            </div>
            <div class="modal-footer">
              <button class="btn btn-light border" @click="finishAmount(null)">Отмена (Esc)</button>
              <button class="btn btn-primary" @click="confirmAmount">Готово (Enter)</button>
            </div>
          </div>
        </div>
      </div>

      <!-- X/Z-отчёт -->
      <div v-if="report" class="modal d-block" tabindex="-1" style="background: rgba(0, 0, 0, 0.5); z-index: 2000" @click.self="report = null">
        <div class="modal-dialog modal-dialog-scrollable" style="max-width: 420px">
          <div class="modal-content rounded-4 border-0" role="dialog" aria-modal="true" :aria-label="report.title">
            <div class="modal-header">
              <h5 class="modal-title fw-bold">{{ report.title }}</h5>
              <button type="button" class="btn-close" aria-label="Закрыть" @click="report = null"></button>
            </div>
            <div class="modal-body p-2 bg-light">
              <iframe :srcdoc="report.html" title="Отчёт смены" class="w-100 border bg-white" style="height: 65vh" sandbox=""></iframe>
            </div>
            <div class="modal-footer">
              <button class="btn btn-light border" @click="report = null">Закрыть (Esc)</button>
              <button class="btn btn-primary" :disabled="printing" @click="printReport">
                <i class="bi bi-printer me-1"></i> Печать (Enter)
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

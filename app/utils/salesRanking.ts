// Общие хелперы страницы «Рейтинг продаж» (форматирование, подписи каналов и корзин).

export const SR_CHANNELS = [
  { value: "all", label: "Все" },
  { value: "cashier", label: "Обычная касса" },
  { value: "self_checkout", label: "Касса самообслуживания" },
] as const;

export const srChannelLabel = (v?: string) =>
  SR_CHANNELS.find((c) => c.value === v)?.label ?? "Все";

export const SR_PRESETS = [
  { value: "today", label: "Сегодня" },
  { value: "yesterday", label: "Вчера" },
  { value: "7d", label: "7 дней" },
  { value: "30d", label: "30 дней" },
  { value: "month", label: "Текущий месяц" },
  { value: "last_month", label: "Прошлый месяц" },
  { value: "quarter", label: "Квартал" },
  { value: "year", label: "Год" },
  { value: "custom", label: "Свой период" },
] as const;

const NB = " ";

const num = (n: any) => (n === null || n === undefined || n === "" || Number.isNaN(Number(n)) ? 0 : Number(n));

/** 1 234 */
export const fmtInt = (n: any) => num(n).toLocaleString("ru-RU", { maximumFractionDigits: 0 });

/** Количество: целые без дробной части, весовые — до 3 знаков. */
export const fmtQty = (n: any) => num(n).toLocaleString("ru-RU", { maximumFractionDigits: 2 });

/** Скорость, ед./день */
export const fmtVelocity = (n: any) => num(n).toLocaleString("ru-RU", { maximumFractionDigits: 2 });

export const fmtMoney = (n: any, currency = "сом") =>
  `${num(n).toLocaleString("ru-RU", { maximumFractionDigits: 2 })}${NB}${currency}`;

export const fmtPct = (n: any, digits = 1) =>
  n === null || n === undefined ? "—" : `${num(n).toLocaleString("ru-RU", { maximumFractionDigits: digits })}${NB}%`;

/** +12,5 % / −3 % ; null → «—» */
export const fmtSignedPct = (n: any, digits = 1) => {
  if (n === null || n === undefined) return "—";
  const v = num(n);
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${sign}${Math.abs(v).toLocaleString("ru-RU", { maximumFractionDigits: digits })}${NB}%`;
};

/** Изменение в процентных пунктах: +1,2 п.п. */
export const fmtPp = (n: any) => {
  const v = num(n);
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${sign}${Math.abs(v).toLocaleString("ru-RU", { maximumFractionDigits: 1 })}${NB}п.п.`;
};

/** 2026-12-02 → 02.12.2026 */
export const fmtDate = (iso?: string | null) => {
  if (!iso) return "";
  const [y, m, d] = String(iso).slice(0, 10).split("-");
  return `${d}.${m}.${y}`;
};

/** Ключ корзины (из бэкенда) → короткая подпись оси. */
export const bucketLabel = (key: string, bucket: string) => {
  if (bucket === "hour") return key.slice(11, 16);
  if (bucket === "month") {
    const [y, m] = key.split("-");
    return `${m}.${y}`;
  }
  const [, m, d] = key.slice(0, 10).split("-");
  return `${d}.${m}`;
};

/** Полная подпись для тултипа. */
export const bucketTitle = (key: string, bucket: string) => {
  if (bucket === "hour") return `${fmtDate(key.slice(0, 10))}, ${key.slice(11, 16)}`;
  if (bucket === "month") {
    const [y, m] = key.split("-");
    const names = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
    return `${names[Number(m) - 1]} ${y}`;
  }
  if (bucket === "week") {
    const start = new Date(`${key}T00:00:00`);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    const f = (d: Date) => `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
    return `Неделя ${f(start)} – ${f(end)}.${end.getFullYear()}`;
  }
  return fmtDate(key);
};

/** «Красивый» максимум и шаг оси. */
export const niceScale = (max: number, ticks = 4) => {
  if (!max || max <= 0) return { max: 1, step: 0.25 };
  const raw = max / ticks;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const frac = raw / pow;
  const step = (frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10) * pow;
  return { max: step * Math.ceil(max / step), step };
};

/** Компактная подпись оси: 12 500 → 12,5 тыс. */
export const fmtAxis = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${(n / 1_000_000).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} млн`;
  if (a >= 10_000) return `${(n / 1000).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} тыс.`;
  return n.toLocaleString("ru-RU", { maximumFractionDigits: 2 });
};

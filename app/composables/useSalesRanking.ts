// Состояние страницы «Рейтинг продаж»: фильтры живут в query string URL
// (ссылку можно отправить), каждый блок грузится своим запросом — со своим
// скелетоном, ошибкой и кнопкой «Повторить».

export interface SrFilters {
  preset: string;
  date_from: string;
  date_to: string;
  channel: "all" | "cashier" | "self_checkout";
  compare: boolean;
  categories: number[];
  search: string;
  terminal: string;
  only_sold: boolean;
  sort: string;
  dir: "asc" | "desc";
  page: number;
  /** Категория, выбранная кликом в блоке g: фильтрует только таблицу товаров */
  tcat: number | null;
}

export const SR_DEFAULTS: SrFilters = {
  preset: "30d",
  date_from: "",
  date_to: "",
  channel: "all",
  compare: true,
  categories: [],
  search: "",
  terminal: "",
  only_sold: true,
  sort: "units",
  dir: "desc",
  page: 1,
  tcat: null,
};

const SORTS = ["units", "revenue", "velocity", "change", "stock", "ss_share", "profit", "name"];
const PRESETS = ["today", "yesterday", "7d", "30d", "month", "last_month", "quarter", "year", "custom"];

const bool = (v: any, def: boolean) => (v === undefined || v === null ? def : v === "1" || v === "true" || v === true);

const parseQuery = (q: Record<string, any>): SrFilters => {
  const one = (k: string) => (Array.isArray(q[k]) ? q[k][0] : q[k]);
  const preset = PRESETS.includes(one("preset")) ? one("preset") : SR_DEFAULTS.preset;
  const channel = ["all", "cashier", "self_checkout"].includes(one("channel")) ? one("channel") : "all";
  return {
    preset,
    date_from: /^\d{4}-\d{2}-\d{2}$/.test(one("date_from") || "") ? one("date_from") : "",
    date_to: /^\d{4}-\d{2}-\d{2}$/.test(one("date_to") || "") ? one("date_to") : "",
    channel,
    compare: bool(one("compare"), true),
    categories: String(one("categories") || "")
      .split(",")
      .map((v) => parseInt(v, 10))
      .filter((v) => v > 0),
    search: String(one("search") || "").slice(0, 100),
    terminal: String(one("terminal") || ""),
    only_sold: bool(one("only_sold"), true),
    sort: SORTS.includes(one("sort")) ? one("sort") : "units",
    dir: one("dir") === "asc" ? "asc" : "desc",
    page: Math.max(1, parseInt(one("page") || "1", 10) || 1),
    tcat: parseInt(one("tcat") || "", 10) > 0 ? parseInt(one("tcat"), 10) : null,
  } as SrFilters;
};

/** Только отличия от значений по умолчанию — короткая ссылка. */
const toQuery = (f: SrFilters) => {
  const q: Record<string, string> = {};
  if (f.preset !== SR_DEFAULTS.preset) q.preset = f.preset;
  if (f.preset === "custom") {
    if (f.date_from) q.date_from = f.date_from;
    if (f.date_to) q.date_to = f.date_to;
  }
  if (f.channel !== "all") q.channel = f.channel;
  if (!f.compare) q.compare = "0";
  if (f.categories.length) q.categories = f.categories.join(",");
  if (f.search) q.search = f.search;
  if (f.terminal) q.terminal = f.terminal;
  if (!f.only_sold) q.only_sold = "0";
  if (f.sort !== "units") q.sort = f.sort;
  if (f.dir !== "desc") q.dir = f.dir;
  if (f.page > 1) q.page = String(f.page);
  if (f.tcat) q.tcat = String(f.tcat);
  return q;
};

/** Параметры API, общие для всех блоков. */
export const srApiParams = (f: SrFilters): Record<string, any> => {
  const p: Record<string, any> = { preset: f.preset, channel: f.channel, compare: f.compare ? 1 : 0, only_sold: f.only_sold ? 1 : 0 };
  if (f.preset === "custom") {
    p.date_from = f.date_from;
    p.date_to = f.date_to;
  }
  if (f.categories.length) p.categories = f.categories.join(",");
  if (f.search) p.search = f.search;
  if (f.terminal) p.terminal = f.terminal;
  return p;
};

/** Параметры таблицы товаров (и экспорта — он обязан совпадать с экраном). */
export const srProductParams = (f: SrFilters, base: Record<string, any>): Record<string, any> => {
  const p: Record<string, any> = { ...base, sort: f.sort, dir: f.dir };
  // Клик по категории в блоке g сужает только таблицу товаров
  if (f.tcat) p.categories = String(f.tcat);
  return p;
};

export const useSalesRankingFilters = () => {
  const route = useRoute();
  const router = useRouter();
  const filters = reactive<SrFilters>(parseQuery(route.query));

  let syncing = false;
  watch(
    filters,
    () => {
      syncing = true;
      router.replace({ query: toQuery(filters) }).finally(() => (syncing = false));
    },
    { deep: true },
  );

  // Кнопки «назад/вперёд» и вставленная ссылка
  watch(
    () => route.fullPath,
    () => {
      if (syncing) return;
      Object.assign(filters, parseQuery(route.query));
    },
  );

  /** Любое изменение фильтров, кроме страницы, возвращает таблицу на 1-ю страницу. */
  const resetPageOnChange = () => {
    watch(
      () => JSON.stringify(srApiParams(filters)) + filters.tcat + filters.sort + filters.dir,
      () => {
        filters.page = 1;
      },
    );
  };
  resetPageOnChange();

  const reset = () => Object.assign(filters, { ...SR_DEFAULTS, categories: [] });

  const isDefault = computed(() => JSON.stringify(toQuery(filters)) === "{}");
  const apiParams = computed(() => srApiParams(filters));

  return { filters, apiParams, reset, isDefault };
};

/**
 * Загрузка одного блока. params() === null — не грузить (пока нет данных
 * для запроса). Устаревшие ответы отбрасываются, старые данные остаются на
 * экране, пока идёт обновление.
 */
export const useSrBlock = <T = any>(path: string, params: () => Record<string, any> | null, debounce = 250) => {
  const api = useApi();
  const data = ref<T | null>(null) as Ref<T | null>;
  const pending = ref(true);
  const error = ref<string | null>(null);
  let seq = 0;
  let timer: any;

  const load = async () => {
    const p = params();
    if (!p) return;
    const id = ++seq;
    pending.value = true;
    error.value = null;
    try {
      const res = await api.apiFetch(`/reports/sales-ranking/${path}`, { params: p, noCache: true });
      if (id === seq) data.value = res as T;
    } catch (e: any) {
      if (id === seq) {
        const first = e?.data?.errors ? (Object.values(e.data.errors)[0] as any)?.[0] : null;
        error.value = first || e?.data?.message || e?.message || "Не удалось загрузить данные";
      }
    } finally {
      if (id === seq) pending.value = false;
    }
  };

  watch(
    () => JSON.stringify(params()),
    () => {
      clearTimeout(timer);
      timer = setTimeout(load, debounce);
    },
  );
  onMounted(load);
  onBeforeUnmount(() => clearTimeout(timer));

  return { data, pending, error, reload: load };
};

// Тип шаблона этикетки — жёстко закреплён за шаблоном в редакторе
// (public/label-editor.html, поле kind). Шаблон-ценник нельзя напечатать
// как этикетку со штрихкодом и наоборот: печать (usePrinter.ts) сверяет
// тип шаблона с тем, ЧТО печатают, и отказывает при несовпадении.
//
// role ("price_tag" | "barcode" | "weighted" | "none") — отдельная отметка «основной
// шаблон своего типа» (его берут касса и кнопки печати без выбора шаблона).
// Она всегда равна kind или "none".
//
// Та же логика определения типа продублирована в label-editor.html
// (normalizeTemplateKind) — он грузится отдельно, без сборки Nuxt.
// weighted — этикетка весового товара (штрихкод с весом): свои шаблоны и
// свой «основной» шаблон, отдельно от обычных этикеток со штрихкодом.
export type LabelKind = "price_tag" | "barcode" | "weighted";

export const LABEL_KINDS: LabelKind[] = ["price_tag", "barcode", "weighted"];

const isLabelKind = (v: unknown): v is LabelKind => v === "price_tag" || v === "barcode" || v === "weighted";

// Старые шаблоны (до появления kind): тип берём из роли, а если её нет —
// по названию ("…Ценник…" — ценник, остальные — этикетки со штрихкодом).
export const getLabelTemplateKind = (tpl: { kind?: unknown; role?: unknown; name?: unknown } | null | undefined): LabelKind => {
  if (!tpl) return "barcode";
  if (isLabelKind(tpl.kind)) return tpl.kind;
  if (isLabelKind(tpl.role)) return tpl.role;
  return /ценник/i.test(String(tpl.name || "")) ? "price_tag" : "barcode";
};

export const labelKindTitle = (kind: LabelKind): string =>
  kind === "price_tag" ? "Ценник" : kind === "weighted" ? "Весовая этикетка" : "Этикетка со штрихкодом";

// "…предназначен для ценников — печатать его как этикетку нельзя"
const kindPlural = (kind: LabelKind) =>
  kind === "price_tag" ? "ценников" : kind === "weighted" ? "весовых этикеток" : "этикеток со штрихкодом";
const kindAccusative = (kind: LabelKind) =>
  kind === "price_tag" ? "ценник" : kind === "weighted" ? "весовую этикетку" : "этикетку со штрихкодом";

export class LabelKindMismatchError extends Error {
  constructor(templateName: string | undefined, actual: LabelKind, expected: LabelKind) {
    super(
      `Шаблон «${templateName || "без названия"}» предназначен для ${kindPlural(actual)} — ` +
        `печатать его как ${kindAccusative(expected)} нельзя. Выберите шаблон нужного типа ` +
        `или смените тип в редакторе этикеток.`,
    );
    this.name = "LabelKindMismatchError";
  }
}

// Бросает LabelKindMismatchError, если шаблон другого типа.
export const assertLabelTemplateKind = (
  tpl: { kind?: unknown; role?: unknown; name?: string } | null | undefined,
  expected: LabelKind,
): void => {
  if (!tpl) return;
  const actual = getLabelTemplateKind(tpl);
  if (actual !== expected) throw new LabelKindMismatchError(tpl.name, actual, expected);
};

// Поиск товара с опечаткой по списку в браузере (касса, киоск) — та же
// логика, что на сервере в App\Support\TextSearch: каждое слово запроса
// должно совпасть со словом названия с точностью до 1–2 букв или быть его
// началом. Регистр не важен, ё = е.

export const normalizeSearchText = (text: string): string =>
  String(text || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\s+/g, " ")
    .trim();

const splitWords = (text: string): string[] =>
  normalizeSearchText(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const allowedDistance = (word: string) => {
  const len = [...word].length;
  return len <= 3 ? 0 : len <= 6 ? 1 : 2;
};

export const letterDistance = (a: string, b: string): number => {
  const x = [...a];
  const y = [...b];
  if (!x.length) return y.length;
  if (!y.length) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 0; i < x.length; i++) {
    const cur = [i + 1];
    for (let j = 0; j < y.length; j++) {
      cur[j + 1] = Math.min(prev[j + 1] + 1, cur[j] + 1, prev[j] + (x[i] === y[j] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[y.length];
};

const bestWordDistance = (q: string, nameWords: string[]): number => {
  const qLen = [...q].length;
  let best = Infinity;
  for (const w of nameWords) {
    if (w.startsWith(q)) return 0;
    best = Math.min(best, letterDistance(q, w));
    // Набрано начало слова с опечаткой: «грунтвк» → «грунтовка»
    if (qLen >= 5 && [...w].length > qLen) {
      best = Math.min(best, letterDistance(q, [...w].slice(0, qLen).join("")));
    }
    if (best === 0) break;
  }
  return best;
};

/** Товары, похожие на запрос с опечаткой; лучшие первыми. */
export const fuzzyFilter = <T extends { name?: string | null }>(items: T[], query: string, limit = 50): T[] => {
  const qWords = splitWords(query);
  if (!qWords.length) return [];

  const scored: { item: T; score: number; len: number }[] = [];
  for (const item of items) {
    const nameWords = splitWords(item.name || "");
    if (!nameWords.length) continue;
    let total = 0;
    let ok = true;
    for (const q of qWords) {
      const d = bestWordDistance(q, nameWords);
      if (d > allowedDistance(q)) {
        ok = false;
        break;
      }
      total += d;
    }
    if (ok) scored.push({ item, score: total, len: (item.name || "").length });
  }

  return scored
    .sort((a, b) => a.score - b.score || a.len - b.len)
    .slice(0, limit)
    .map((x) => x.item);
};

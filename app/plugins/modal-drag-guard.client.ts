// Модалка закрывается только настоящим кликом по фону.
// Если выделять текст в поле и отпустить мышь за пределами окна, браузер шлёт
// click на фон (общий предок), и все обработчики `@click.self` закрывали окно.
// Здесь такой «клик» отсекается до того, как до него дойдёт Vue: клик по фону
// считается, только если мышь и нажали, и отпустили на самом фоне.
const OVERLAY = '[class*="backdrop"], [class*="overlay"], .modal';

export default defineNuxtPlugin(() => {
  let downTarget: EventTarget | null = null;

  window.addEventListener(
    "mousedown",
    (e) => {
      downTarget = e.target;
    },
    true,
  );
  window.addEventListener(
    "touchstart",
    (e) => {
      downTarget = e.target;
    },
    { capture: true, passive: true },
  );

  window.addEventListener(
    "click",
    (e) => {
      const target = e.target as Element | null;
      // Нажатие началось не на этом элементе, а клик пришёл на фон — это перетаскивание
      if (downTarget && target !== downTarget && target?.matches?.(OVERLAY)) {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
      downTarget = null;
    },
    true,
  );
});

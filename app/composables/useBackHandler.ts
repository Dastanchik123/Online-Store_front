// Свой обработчик «Назад» для страницы с шагами (например, вход: номер → код).
// Системная кнопка «Назад» в приложении (plugins/native.client.ts) сначала
// спрашивает последний зарегистрированный обработчик: если он вернул true,
// шаг обработан и со страницы не уходим.
type BackHandler = () => boolean;

const handlers: BackHandler[] = [];

/** Вызвать последний обработчик; true — «Назад» уже обработан */
export const runBackHandler = (): boolean => {
  const handler = handlers[handlers.length - 1];
  return handler ? handler() : false;
};

export const useBackHandler = (handler: BackHandler) => {
  onMounted(() => handlers.push(handler));
  onBeforeUnmount(() => {
    const index = handlers.lastIndexOf(handler);
    if (index !== -1) handlers.splice(index, 1);
  });
};

/**
 * Уйти назад со страницы: на предыдущую страницу приложения, а если её нет
 * (открыли по ссылке) или сюда перебросило с закрытой страницы
 * (?redirect=…, «назад» вернул бы туда же и снова сюда) — на fallback.
 */
export const useLeavePage = () => {
  const route = useRoute();
  const router = useRouter();
  return (fallback = "/") => {
    const cameFromApp = import.meta.client && !!window.history.state?.back;
    if (cameFromApp && !route.query.redirect) router.back();
    else navigateTo(fallback);
  };
};

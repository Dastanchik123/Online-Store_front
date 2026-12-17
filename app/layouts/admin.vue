<script setup lang="ts">
import { computed, ref, watch } from "vue";
const route = useRoute();
const authStore = useAuthStore();
const config = useRuntimeConfig();
const { settings, fetchPublicSettings } = useSettings();
const isSidebarOpen = ref(false);
const uiStore = useUiStore();
const { $echo } = useNuxtApp();

const toggleSidebar = () => {
  isSidebarOpen.value = !isSidebarOpen.value;
};
const closeSidebar = () => {
  isSidebarOpen.value = false;
};

let adminOrdersSubscribed = false;

type MenuItem = { to: string; icon: string; label: string; show: boolean };
type MenuGroup = {
  id: string;
  title: string;
  short: string; // подпись под значком в узкой полосе
  icon: string;
  items: MenuItem[];
};

const can = (permission: string) => authStore.hasPermission(permission);

// Всегда на виду: самое частое + уведомления со счётчиком
const pinnedItems = computed<MenuItem[]>(() =>
  [
    { to: "/admin", icon: "bi-speedometer2", label: "Главная", show: authStore.isAdmin },
    { to: "/cashier", icon: "bi-wallet2", label: "Касса", show: can("cashier.access") },
    { to: "/admin/alerts", icon: "bi-bell", label: "Уведомления", show: can("alerts.manage") },
  ].filter((item) => item.show),
);

// Разделы: значки слева, страницы выбранного раздела — в панели рядом
const menuGroups = computed<MenuGroup[]>(() =>
  [
    {
      id: "sales",
      title: "Продажи",
      short: "Продажи",
      icon: "bi-cart3",
      items: [
        { to: "/admin/orders", icon: "bi-cart-check", label: "Заказы", show: can("orders.view") },
        { to: "/admin/order-queue", icon: "bi-list-check", label: "Очередь заказов", show: can("orders.edit") },
        { to: "/admin/pos-sales", icon: "bi-shop", label: "Продажи кассы", show: can("pos.access") },
        { to: "/admin/shifts", icon: "bi-clock-history", label: "Кассовые смены", show: can("shifts.view") },
        { to: "/admin/pos-events", icon: "bi-journal-text", label: "Журнал кассы", show: authStore.isAdmin },
        { to: "/admin/self-service-sales", icon: "bi-qr-code", label: "Касса самообслуживания", show: can("orders.view") },
      ],
    },
    {
      id: "catalog",
      title: "Товары",
      short: "Товары",
      icon: "bi-box-seam",
      items: [
        { to: "/admin/products", icon: "bi-box", label: "Товары", show: can("products.view") },
        { to: "/admin/categories", icon: "bi-grid", label: "Категории", show: can("categories.manage") },
        { to: "/admin/print-labels", icon: "bi-tag", label: "Печать этикеток", show: can("products.view") || can("labels.print_weighted") },
      ],
    },
    {
      id: "stock",
      title: "Склад",
      short: "Склад",
      icon: "bi-layers",
      items: [
        { to: "/purchaser", icon: "bi-briefcase", label: "Панель Закупщика", show: can("purchaser.access") },
        { to: "/admin/stock", icon: "bi-layers", label: "Остатки товаров", show: can("inventory.manage") },
        { to: "/admin/purchases", icon: "bi-truck", label: "Закупки (Приём)", show: can("purchases.manage") },
        { to: "/admin/supplier-returns", icon: "bi-arrow-return-left", label: "Возврат поставщику", show: can("supplier_returns.manage") },
        { to: "/admin/inventory", icon: "bi-arrow-left-right", label: "Инвентаризация", show: can("inventory.manage") },
        { to: "/admin/opening-balance", icon: "bi-box-arrow-in-down", label: "Начальные остатки", show: can("inventory.manage") },
        { to: "/admin/stock-documents", icon: "bi-file-earmark-text", label: "Оприходования и списания", show: can("inventory.manage") },
        { to: "/admin/suppliers", icon: "bi-people", label: "Поставщики", show: can("suppliers.manage") },
      ],
    },
    {
      id: "marketing",
      title: "Маркетинг",
      short: "Маркетинг",
      icon: "bi-megaphone",
      items: [
        { to: "/admin/coupons", icon: "bi-tag", label: "Купоны / Акции", show: can("marketing.manage") },
        { to: "/admin/banners", icon: "bi-images", label: "Баннеры", show: can("marketing.manage") },
        { to: "/admin/hot-products", icon: "bi-fire", label: settings.value.pos_hot_products_title || "Горячие товары", show: can("products.edit") },
        { to: "/admin/blog", icon: "bi-journal-text", label: "Блог / Новости", show: can("blog.manage") },
      ],
    },
    {
      id: "finance",
      title: "Финансы и аналитика",
      short: "Финансы",
      icon: "bi-bar-chart-line",
      items: [
        { to: "/admin/analytics", icon: "bi-bar-chart-line", label: "Отчеты", show: authStore.isAdmin },
        { to: "/admin/sales-ranking", icon: "bi-trophy", label: "Рейтинг продаж", show: can("reports.view") },
        { to: "/admin/finances", icon: "bi-cash", label: "Расходы / Финансы", show: can("finances.view") },
        { to: "/admin/debts", icon: "bi-person-exclamation", label: "Долги клиентов", show: can("debts.view") },
      ],
    },
    {
      id: "system",
      title: "Система",
      short: "Система",
      icon: "bi-gear",
      items: [
        { to: "/admin/settings", icon: "bi-sliders", label: "Настройки", show: authStore.isAdmin },
        { to: "/admin/self-service-terminals", icon: "bi-tablet", label: "Кассы самообслуживания", show: authStore.isAdmin },
        { to: "/admin/permissions", icon: "bi-shield-lock", label: "Права доступа", show: authStore.isAdmin },
        { to: "/admin/users", icon: "bi-person-gear", label: "Пользователи", show: authStore.isAdmin },
      ],
    },
  ]
    .map((group) => ({ ...group, items: group.items.filter((item) => item.show) }))
    .filter((group) => group.items.length > 0),
);

// Раздел, в котором находится текущая страница
const activeGroupId = computed(
  () =>
    menuGroups.value.find((group) =>
      group.items.some(
        (item) => route.path === item.to || route.path.startsWith(`${item.to}/`),
      ),
    )?.id ?? null,
);

// Открытые разделы аккордеона
const openGroupIds = ref<string[]>([]);

const isGroupOpen = (id: string) => openGroupIds.value.includes(id);

// Открыт только один раздел: нажатие на другой закрывает текущий
const toggleGroup = (id: string) => {
  openGroupIds.value = isGroupOpen(id) ? [] : [id];
};

// Переход на другую страницу раскрывает её раздел
watch(
  activeGroupId,
  (id) => {
    if (id) openGroupIds.value = [id];
  },
  { immediate: true },
);

// Счётчик открытых алертов (возврат лишней оплаты, минус по остатку...)
const openAlerts = useState<number>("openAlerts", () => 0);
let alertsTimer: ReturnType<typeof setInterval> | null = null;
const ALERTS_REFRESH_MS = 60_000;

const refreshAlertsCount = async () => {
  if (!authStore.hasPermission("alerts.manage")) return;
  try {
    const res: any = await useApi().apiFetch("/alerts/count");
    openAlerts.value = res?.open_count ?? 0;
  } catch {
    // счётчик не критичен — тихо пропускаем
  }
};

onMounted(() => {
  fetchPublicSettings();
  refreshAlertsCount();
  alertsTimer = setInterval(refreshAlertsCount, ALERTS_REFRESH_MS);

  if (import.meta.client && $echo) {
    ($echo as any)
      .private("admin.orders")
      .listen(".NewOrderPlaced", (e: any) => {
        uiStore.info(`Новый заказ #${e.order_number} на сумму ${e.total} сом`);
      });
    adminOrdersSubscribed = true;
  }
});

onUnmounted(() => {
  if (alertsTimer) clearInterval(alertsTimer);
  if (import.meta.client && $echo && adminOrdersSubscribed) {
    ($echo as any).leave("admin.orders");
    adminOrdersSubscribed = false;
  }
});
</script>

<template>
  <ClientOnly>
    <div
      v-if="authStore.user && authStore.user.role !== 'user'"
      class="admin-layout"
    >
      <div
        class="mobile-header d-lg-none d-flex align-items-center justify-content-between px-4 py-3 bg-white shadow-sm"
      >
        <div class="d-flex align-items-center">
          <button aria-label="Открыть меню"
            class="btn btn-link text-dark p-0 me-3"
            @click="toggleSidebar"
          >
            <i class="bi bi-list fs-1"></i>
          </button>
          <h4 class="fw-bold mb-0 text-dark">MyShop</h4>
        </div>
        <div
          class="avatar-circle bg-light border rounded-circle overflow-hidden"
          style="width: 36px; height: 36px"
        >
          <img
            v-if="authStore.user?.avatar_url"
            :src="authStore.user.avatar_url"
            class="w-100 h-100 object-fit-cover"
            alt="Avatar"
          />
          <div
            v-else
            class="w-100 h-100 d-flex align-items-center justify-content-center text-primary fw-bold"
          >
            {{ authStore.user?.name?.[0]?.toUpperCase() || "A" }}
          </div>
        </div>
      </div>

      <div
        class="sidebar-overlay d-lg-none"
        :class="{ show: isSidebarOpen }"
        @click="closeSidebar"
      ></div>

      <div class="admin-body">
        <aside class="sidebar" :class="{ open: isSidebarOpen }">
          <div
            class="sidebar-header d-flex justify-content-between align-items-start"
          >
            <div>
              <h3 class="fw-bold mb-0">
                <span class="text-primary">My</span>Shop
              </h3>
              <small class="opacity-50 text-white">Панель управления</small>
            </div>
            <button aria-label="Закрыть"
              class="btn btn-link text-white d-lg-none p-0 opacity-50"
              @click="closeSidebar"
            >
              <i class="bi bi-x-lg fs-4"></i>
            </button>
          </div>

          <nav class="panel-nav">
            <NuxtLink
              v-for="item in pinnedItems"
              :key="item.to"
              :to="item.to"
              class="panel-link"
              @click="closeSidebar"
              ><i class="bi me-2" :class="item.icon"></i>{{ item.label }}
              <span
                v-if="item.to === '/admin/alerts' && openAlerts > 0"
                class="badge bg-danger rounded-pill ms-1"
                >{{ openAlerts }}</span
              ></NuxtLink
            >

            <div
              v-for="group in menuGroups"
              :key="group.id"
              class="accordion-group"
            >
              <button
                type="button"
                class="accordion-head"
                :class="{
                  open: isGroupOpen(group.id),
                  current: activeGroupId === group.id,
                }"
                :aria-expanded="isGroupOpen(group.id)"
                @click="toggleGroup(group.id)"
              >
                <i class="bi" :class="group.icon"></i>
                <span class="accordion-title">{{ group.title }}</span>
                <i
                  class="bi bi-chevron-down accordion-chevron"
                  aria-hidden="true"
                ></i>
              </button>

              <div v-if="isGroupOpen(group.id)" class="accordion-items">
                <NuxtLink
                  v-for="item in group.items"
                  :key="item.to"
                  :to="item.to"
                  class="panel-link"
                  @click="closeSidebar"
                  ><i class="bi me-2" :class="item.icon"></i
                  >{{ item.label }}</NuxtLink
                >
              </div>
            </div>

            <NuxtLink to="/" class="panel-link site-link" @click="closeSidebar">
              <i class="bi me-2 bi-shop"></i>На сайт
            </NuxtLink>
          </nav>
        </aside>

        <main class="content">
          <slot />
        </main>
      </div>
      <UiToastContainer />
      <UiConfirmModal />
    </div>
    <div v-else class="vh-100 d-flex align-items-center justify-content-center">
      <div class="text-center">
        <h1 class="display-1 fw-bold text-muted">403</h1>
        <p class="lead">Доступ запрещен</p>
        <NuxtLink to="/" class="btn btn-primary">Вернуться в магазин</NuxtLink>
      </div>
    </div>
    <template #fallback>
      <div class="vh-100 d-flex align-items-center justify-content-center">
        <div class="spinner-border text-primary" role="status">
          <span class="visually-hidden">Загрузка...</span>
        </div>
      </div>
    </template>
  </ClientOnly>
</template>

<style scoped>
.admin-layout {
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  background-color: #f8fafc;
}

.admin-body {
  flex: 1;
  min-height: 0;
  display: flex;
}

/* Аккордеон разделов */
.accordion-group {
  margin-bottom: 4px;
}
.accordion-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 2px 0;
  padding: 0.55rem 0.75rem;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: rgba(255, 255, 255, 0.6);
  font-size: 1rem;
  font-weight: 600;
  text-align: left;
  transition: color 0.2s, background-color 0.2s;
}
.accordion-head > i:first-child {
  font-size: 1.125rem;
}
.accordion-head:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.06);
}
.accordion-head.current {
  color: #60a5fa;
}
.accordion-head.open {
  color: #fff;
  background: rgba(255, 255, 255, 0.08);
}
.accordion-title {
  flex: 1;
  min-width: 0;
}
.accordion-chevron {
  font-size: 0.875rem;
  opacity: 0.6;
  transition: transform 0.25s ease;
}
.accordion-head.open .accordion-chevron {
  transform: rotate(180deg);
}
.accordion-items {
  padding: 2px 0 6px 14px;
}
.site-link {
  margin-top: 12px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  padding-top: 0.75rem;
  border-radius: 14px 0 0 14px;
}

.mobile-header {
  flex-shrink: 0;
  z-index: 1000;
  /* py-3 + статус-бар установленного PWA на iOS (см. Header.vue) */
  padding-top: calc(1rem + env(safe-area-inset-top, 0px)) !important;
}

/* Левая колонка: пункты выбранного раздела */
.sidebar {
  width: 260px;
  height: 100%;
  display: flex;
  flex-direction: column;
  color: #fff;
  background: linear-gradient(180deg, #0f172a 0%, #1e293b 100%);
  box-shadow: 10px 0 30px rgba(0, 0, 0, 0.05);
  flex-shrink: 0;
  z-index: 1200;
  padding: 20px 0 12px;
  transition: transform 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}
/* Прокрутка появится только на очень низком экране */
.panel-nav {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-left: 12px;
  scrollbar-width: none;
}
.panel-nav::-webkit-scrollbar {
  display: none;
}

.sidebar-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  z-index: 1100;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.3s ease;
  backdrop-filter: blur(2px);
}
.sidebar-overlay.show {
  opacity: 1;
  pointer-events: auto;
}

.sidebar-header {
  flex-shrink: 0;
  padding: 0 14px 0 24px;
  margin-bottom: 1rem;
}

.sidebar-header h3 {
  letter-spacing: -0.5px;
  font-size: 1.5rem;
}

.section-title {
  text-transform: uppercase;
  font-size: 0.75rem;
  font-weight: 800;
  color: rgba(255, 255, 255, 0.4);
  letter-spacing: 1.2px;
  margin: 12px 12px 6px 0;
  padding: 14px 12px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

.panel-link {
  display: flex;
  align-items: center;
  margin: 2px 0;
  color: rgba(255, 255, 255, 0.6);
  text-decoration: none;
  border-radius: 14px 0 0 14px;
  padding: 0.5rem 0.75rem;
  font-size: 0.875rem;
  font-weight: 500;
  line-height: 1.3;
  transition: 0.3s cubic-bezier(0.4, 0, 0.2, 1); transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}

.panel-link i {
  font-size: 1rem;
  opacity: 0.7;
  transition: transform 0.3s;
}

.panel-link:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.03);
}

.panel-link:hover i {
  transform: translateX(3px);
  opacity: 1;
}

.panel-link.router-link-active {
  color: #3b82f6;
  background-color: #f8fafc;
  font-weight: 700;
  box-shadow: -4px 0 0 #3b82f6;
}

.panel-link.router-link-active i {
  color: #3b82f6;
  opacity: 1;
}

.content {
  flex: 1;
  padding: 0;
  overflow-y: auto;
  height: 100%;
}

.page-enter-active,
.page-leave-active {
  transition: opacity 0.3s, transform 0.3s;
}
.page-enter-from,
.page-leave-to {
  opacity: 0;
  transform: translateY(10px);
}

@media (max-width: 991px) {
  /* Выезжающее меню — на всю высоту экрана, поверх шапки (раньше начиналось
     под шапкой и низ уходил под системные кнопки Android) */
  .sidebar {
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    height: auto;
    width: min(300px, 85vw);
    padding-top: calc(20px + env(safe-area-inset-top, 0px));
    padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
    transform: translateX(-100%);
    box-shadow: none;
  }
  .panel-link,
  .accordion-head {
    min-height: 44px;
  }
  /* Последняя карточка не прячется под системными кнопками телефона */
  .content {
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
  .sidebar.open {
    transform: translateX(0);
    box-shadow: 10px 0 50px rgba(0, 0, 0, 0.5);
  }
}
</style>

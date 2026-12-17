<template>
  <header class="hdr" :class="{ 'is-scrolled': isScrolled }">
    <nav class="hdr-bar container" aria-label="Основная навигация">
      <NuxtLink to="/" class="hdr-logo" aria-label="На главную">
        <img v-if="settings.site_logo" :src="settings.site_logo" alt="" class="hdr-logo-img" />
        <span class="hdr-logo-text">{{ settings.site_name || "MyShop" }}</span>
      </NuxtLink>

      <!-- Десктопное меню -->
      <ul class="hdr-menu d-none d-lg-flex">
        <li v-for="item in mainLinks" :key="item.to">
          <NuxtLink :to="item.to" class="hdr-link" active-class="is-active" exact-active-class="is-active">
            {{ item.label }}
          </NuxtLink>
        </li>
      </ul>

      <div class="hdr-actions">
        <NuxtLink v-if="isAuth" to="/tsd" class="hdr-icon d-none d-lg-grid" title="Сканировать товар" aria-label="Сканировать товар">
          <i class="bi bi-upc-scan"></i>
        </NuxtLink>

        <NuxtLink to="/wishlist" class="hdr-icon" title="Избранное" aria-label="Избранное">
          <i class="bi bi-heart"></i>
          <span v-if="wishlistCount > 0" class="hdr-badge">{{ wishlistCount }}</span>
        </NuxtLink>

        <NuxtLink to="/cart" class="hdr-icon d-none d-lg-grid" title="Корзина" aria-label="Корзина">
          <i class="bi bi-cart3"></i>
          <span v-if="cartCount > 0" class="hdr-badge" :class="{ 'is-bounce': isBadgeAnimating }">{{ cartCount }}</span>
        </NuxtLink>

        <!-- Профиль (десктоп) -->
        <div v-if="isAuth" ref="menuRef" class="hdr-user d-none d-lg-block">
          <button
            type="button"
            class="hdr-user-btn"
            :aria-expanded="isUserMenuOpen"
            aria-haspopup="menu"
            @click="isUserMenuOpen = !isUserMenuOpen"
          >
            <span class="hdr-avatar">
              <img v-if="avatarSrc" :src="avatarSrc" alt="" />
              <template v-else>{{ initials }}</template>
            </span>
            <span class="hdr-user-name">{{ authStore.user?.name || "Профиль" }}</span>
            <i class="bi bi-chevron-down hdr-chevron" :class="{ 'is-open': isUserMenuOpen }"></i>
          </button>

          <transition name="hdr-pop">
            <div v-if="isUserMenuOpen" class="hdr-dropdown" role="menu">
              <div class="hdr-dropdown-head">
                <div class="fw-bold text-truncate">{{ authStore.user?.name }}</div>
                <div class="small text-muted text-truncate">{{ authStore.user?.phone || authStore.user?.email }}</div>
              </div>
              <NuxtLink
                v-for="item in userLinks"
                :key="item.to"
                :to="item.to"
                class="hdr-dropdown-item"
                :class="item.tone"
                role="menuitem"
                @click="isUserMenuOpen = false"
              >
                <i class="bi" :class="item.icon"></i>{{ item.label }}
              </NuxtLink>
              <button type="button" class="hdr-dropdown-item is-danger" role="menuitem" @click="handleLogout">
                <i class="bi bi-box-arrow-right"></i>Выйти
              </button>
            </div>
          </transition>
        </div>

        <NuxtLink v-else-if="mounted" to="/auth/login" class="hdr-login d-none d-lg-inline-flex">
          Войти<i class="bi bi-arrow-right-short"></i>
        </NuxtLink>
      </div>

      <!-- Боковое меню (телефон). Вынесено в #teleports: у шапки при прокрутке
           включается backdrop-filter, а он ломает position: fixed у потомков. -->
      <Teleport to="#teleports">
        <transition name="hdr-fade">
          <div v-if="isMobileMenuOpen" class="hdr-overlay" @click="isMobileMenuOpen = false"></div>
        </transition>

        <aside class="hdr-drawer" :class="{ open: isMobileMenuOpen }" aria-label="Меню">
          <div class="hdr-drawer-head">
            <NuxtLink to="/" class="hdr-logo" @click="isMobileMenuOpen = false">
              <img v-if="settings.site_logo" :src="settings.site_logo" alt="" class="hdr-logo-img" />
              <span class="hdr-logo-text">{{ settings.site_name || "MyShop" }}</span>
            </NuxtLink>
            <button type="button" class="hdr-close" aria-label="Закрыть меню" @click="isMobileMenuOpen = false">
              <i class="bi bi-x-lg"></i>
            </button>
          </div>

          <div class="hdr-drawer-body">
            <div v-if="isAuth" class="hdr-me">
              <span class="hdr-avatar hdr-avatar--lg">
                <img v-if="avatarSrc" :src="avatarSrc" alt="" />
                <template v-else>{{ initials }}</template>
              </span>
              <div class="min-w-0">
                <div class="fw-bold text-white text-truncate">{{ authStore.user?.name }}</div>
                <div class="small text-white-50 text-truncate">{{ authStore.user?.phone || authStore.user?.email }}</div>
              </div>
            </div>

            <ul class="hdr-list">
              <li v-for="item in drawerLinks" :key="item.to">
                <NuxtLink :to="item.to" class="hdr-list-link" @click="isMobileMenuOpen = false">
                  <i class="bi" :class="item.icon"></i>{{ item.label }}
                </NuxtLink>
              </li>
            </ul>

            <template v-if="isAuth">
              <div class="hdr-list-title">Аккаунт</div>
              <ul class="hdr-list">
                <li v-for="item in userLinks" :key="item.to">
                  <NuxtLink :to="item.to" class="hdr-list-link" :class="item.tone" @click="isMobileMenuOpen = false">
                    <i class="bi" :class="item.icon"></i>{{ item.label }}
                  </NuxtLink>
                </li>
                <li>
                  <button type="button" class="hdr-list-link is-danger" @click="handleLogoutMobile">
                    <i class="bi bi-box-arrow-right"></i>Выйти
                  </button>
                </li>
              </ul>
            </template>
          </div>

          <div v-if="!isAuth" class="hdr-drawer-foot">
            <NuxtLink to="/auth/login" class="hdr-login hdr-login--block" @click="isMobileMenuOpen = false">
              <i class="bi bi-box-arrow-in-right"></i>Войти / Регистрация
            </NuxtLink>
          </div>
        </aside>
      </Teleport>
    </nav>
  </header>
</template>

<script setup>
const authStore = useAuthStore();
const cartStore = useCartStore();
const { logout } = useAuth();
const { getCart } = useCart();
const wishlist = useWishlist();
const { fetchPublicSettings, settings: rawSettings } = useSettings();
const { isOpen: isMobileMenuOpen } = useMobileMenu();

// Сервер рендерит гостевую шапку, а вход и корзина лежат в localStorage:
// показываем их только после монтирования, иначе гидратация расходится
const mounted = ref(false);
const isAuth = computed(() => mounted.value && authStore.isAuthenticated);
const cartCount = computed(() => (mounted.value ? cartStore.itemsCount : 0));
const wishlistCount = computed(() => (mounted.value ? wishlist.items.value.length : 0));
// Настройки сайта (название, логотип) на клиенте идут из кеша localStorage
const settings = computed(() => (mounted.value ? rawSettings.value : {}));

const isScrolled = ref(false);
const isBadgeAnimating = ref(false);
const isUserMenuOpen = ref(false);
const menuRef = ref(null);

const mainLinks = [
  { to: "/", label: "Главная" },
  { to: "/catalog", label: "Каталог" },
  { to: "/blog", label: "Блог" },
  { to: "/about", label: "О нас" },
  { to: "/contacts", label: "Контакты" },
];

// Пункты бокового меню: основные страницы + корзина
const drawerLinks = [
  { to: "/", label: "Главная", icon: "bi-house" },
  { to: "/catalog", label: "Каталог", icon: "bi-grid" },
  { to: "/wishlist", label: "Избранное", icon: "bi-heart" },
  { to: "/cart", label: "Корзина", icon: "bi-cart3" },
  { to: "/blog", label: "Блог", icon: "bi-journal-text" },
  { to: "/about", label: "О нас", icon: "bi-info-circle" },
  { to: "/contacts", label: "Контакты", icon: "bi-telephone" },
];

// Меню аккаунта: общее для выпадающего списка и бокового меню, роли — по правам
const userLinks = computed(() => {
  const list = [
    { to: "/profile", label: "Профиль", icon: "bi-person" },
    { to: "/profile/orders", label: "Мои заказы", icon: "bi-bag-check" },
  ];
  if (authStore.isPurchaser || authStore.isAdmin) {
    list.push({ to: "/purchaser", label: "Панель закупщика", icon: "bi-briefcase", tone: "is-blue" });
  }
  if (authStore.isCashier || authStore.isAdmin) {
    list.push({ to: "/cashier", label: "Рабочее место кассира", icon: "bi-wallet2", tone: "is-sky" });
  }
  if (authStore.hasPermission("labels.print_weighted")) {
    list.push({ to: "/admin/print-labels", label: "Весовые этикетки", icon: "bi-upc-scan", tone: "is-green" });
  }
  if (authStore.isManager) {
    list.push({ to: "/admin/orders", label: "Панель менеджера", icon: "bi-person-badge", tone: "is-blue" });
  }
  if (authStore.isAdmin) {
    list.push({ to: "/admin", label: "Админ-панель", icon: "bi-shield-lock", tone: "is-blue is-bold" });
  }
  return list;
});

const initials = computed(() => {
  const name = (authStore.user?.name || "").trim();
  return name ? name.slice(0, 1).toUpperCase() : "?";
});
const avatarSrc = computed(() => authStore.user?.avatar_url || "");

const handleScroll = () => {
  isScrolled.value = window.scrollY > 20;
};
const closeOnOutside = (e) => {
  if (isUserMenuOpen.value && menuRef.value && !menuRef.value.contains(e.target)) {
    isUserMenuOpen.value = false;
  }
};
const closeOnEsc = (e) => {
  if (e.key === "Escape") {
    isUserMenuOpen.value = false;
    isMobileMenuOpen.value = false;
  }
};

const loadCart = async () => {
  try {
    await getCart();
  } catch (error) {
    console.error("Cart fetch error:", error);
  }
};

onMounted(() => {
  mounted.value = true;
  fetchPublicSettings();
  window.addEventListener("scroll", handleScroll, { passive: true });
  document.addEventListener("click", closeOnOutside);
  window.addEventListener("keydown", closeOnEsc);
  if (authStore.isAuthenticated) {
    loadCart();
    wishlist.fetchWishlist();
  }
});
onUnmounted(() => {
  window.removeEventListener("scroll", handleScroll);
  document.removeEventListener("click", closeOnOutside);
  window.removeEventListener("keydown", closeOnEsc);
});

watch(
  () => authStore.isAuthenticated,
  (value) => {
    if (value) loadCart();
    else cartStore.clearCart();
  },
);
watch(
  () => cartStore.itemsCount,
  (now, before) => {
    if (now !== before) {
      isBadgeAnimating.value = true;
      setTimeout(() => (isBadgeAnimating.value = false), 300);
    }
  },
);
// Переход на другую страницу закрывает выпадающее меню
const route = useRoute();
watch(() => route.fullPath, () => {
  isUserMenuOpen.value = false;
});

const handleLogout = async () => {
  isUserMenuOpen.value = false;
  await logout();
};
const handleLogoutMobile = async () => {
  isMobileMenuOpen.value = false;
  await logout();
};
</script>

<style scoped>
.hdr {
  position: fixed;
  inset: 0 0 auto 0;
  z-index: 1000;
  padding: calc(0.6rem + env(safe-area-inset-top, 0px)) env(safe-area-inset-right, 0px) 0.6rem
    env(safe-area-inset-left, 0px);
  background: #0f172a;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  transition: background-color 0.3s, box-shadow 0.3s;
}
@media (min-width: 992px) {
  .hdr {
    padding-top: calc(0.9rem + env(safe-area-inset-top, 0px));
    padding-bottom: 0.9rem;
  }
}
.hdr.is-scrolled {
  background: rgba(15, 23, 42, 0.88);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.18);
}

.hdr-bar {
  display: flex;
  align-items: center;
  gap: 1.5rem;
  padding-left: 1rem;
  padding-right: 1rem;
}
@media (min-width: 992px) {
  .hdr-bar {
    padding-left: 0;
    padding-right: 0;
  }
}

/* Логотип */
.hdr-logo {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 44px;
  color: #fff;
  text-decoration: none;
  font-size: 1.3rem;
  font-weight: 800;
  letter-spacing: -0.4px;
  white-space: nowrap;
}
.hdr-logo-img {
  height: 36px;
  width: auto;
  object-fit: contain;
}

/* Меню */
.hdr-menu {
  flex: 1;
  justify-content: center;
  align-items: center;
  gap: 0.25rem;
  list-style: none;
  margin: 0;
  padding: 0;
}
.hdr-link {
  position: relative;
  display: inline-block;
  padding: 0.55rem 0.9rem;
  border-radius: 999px;
  color: rgba(255, 255, 255, 0.72);
  text-decoration: none;
  font-weight: 500;
  font-size: 0.95rem;
  transition: color 0.2s, background-color 0.2s;
}
.hdr-link:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.07);
}
.hdr-link.is-active {
  color: #38bdf8;
  background: rgba(56, 189, 248, 0.12);
}

/* Правая часть */
.hdr-actions {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  margin-left: auto;
}
.hdr-icon {
  position: relative;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  color: rgba(255, 255, 255, 0.85);
  text-decoration: none;
  font-size: 1.2rem;
  transition: background-color 0.2s, color 0.2s;
}
.hdr-icon:hover,
.hdr-icon.router-link-active {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}
.hdr-badge {
  position: absolute;
  top: 2px;
  right: 0;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: #ef4444;
  color: #fff;
  font-size: 0.7rem;
  font-weight: 700;
  line-height: 18px;
  text-align: center;
  border: 2px solid #0f172a;
  box-sizing: content-box;
}
.hdr-badge.is-bounce {
  animation: hdr-bounce 0.3s ease;
}
@keyframes hdr-bounce {
  50% {
    transform: scale(1.35);
  }
}

/* Профиль */
.hdr-user {
  position: relative;
  margin-left: 0.35rem;
}
.hdr-user-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  min-height: 44px;
  padding: 0.25rem 0.8rem 0.25rem 0.3rem;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  color: #fff;
  font-size: 0.9rem;
  font-weight: 500;
  transition: background-color 0.2s;
}
.hdr-user-btn:hover {
  background: rgba(255, 255, 255, 0.13);
}
.hdr-user-name {
  max-width: 130px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hdr-chevron {
  font-size: 0.7rem;
  opacity: 0.7;
  transition: transform 0.2s;
}
.hdr-chevron.is-open {
  transform: rotate(180deg);
}
.hdr-avatar {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  overflow: hidden;
  background: linear-gradient(135deg, #38bdf8, #2563eb);
  color: #fff;
  font-weight: 700;
  flex-shrink: 0;
}
.hdr-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.hdr-avatar--lg {
  width: 48px;
  height: 48px;
  font-size: 1.2rem;
}

.hdr-dropdown {
  position: absolute;
  right: 0;
  top: calc(100% + 10px);
  min-width: 260px;
  padding: 6px;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 18px 50px rgba(2, 6, 23, 0.3);
  z-index: 1100;
}
.hdr-dropdown-head {
  padding: 10px 12px 12px;
  margin-bottom: 4px;
  border-bottom: 1px solid #e2e8f0;
  color: #0f172a;
}
.hdr-dropdown-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 42px;
  padding: 0 12px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #0f172a;
  font-size: 0.92rem;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.hdr-dropdown-item:hover {
  background: #f1f5f9;
}
.hdr-dropdown-item .bi {
  width: 18px;
  text-align: center;
  opacity: 0.85;
}
.hdr-dropdown-item.is-blue {
  color: #2563eb;
}
.hdr-dropdown-item.is-sky {
  color: #0369a1;
}
.hdr-dropdown-item.is-green {
  color: #15803d;
}
.hdr-dropdown-item.is-bold {
  font-weight: 700;
}
.hdr-dropdown-item.is-danger {
  color: #dc2626;
  margin-top: 4px;
  border-top: 1px solid #e2e8f0;
  border-radius: 0 0 10px 10px;
}

.hdr-pop-enter-active,
.hdr-pop-leave-active {
  transition: opacity 0.15s, transform 0.15s;
}
.hdr-pop-enter-from,
.hdr-pop-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

/* Кнопка входа */
.hdr-login {
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  padding: 0 1.4rem;
  border-radius: 999px;
  background: #38bdf8;
  color: #0f172a;
  font-weight: 700;
  text-decoration: none;
  box-shadow: 0 4px 15px rgba(56, 189, 248, 0.3);
  transition: transform 0.2s, background-color 0.2s;
}
.hdr-login:hover {
  background: #0ea5e9;
  color: #0f172a;
  transform: translateY(-1px);
}
.hdr-login--block {
  display: flex;
  width: 100%;
}

/* Боковое меню */
.hdr-overlay {
  position: fixed;
  inset: 0;
  background: rgba(2, 6, 23, 0.75);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  z-index: 1500;
}
.hdr-fade-enter-active,
.hdr-fade-leave-active {
  transition: opacity 0.3s;
}
.hdr-fade-enter-from,
.hdr-fade-leave-to {
  opacity: 0;
}
.hdr-drawer {
  position: fixed;
  top: 0;
  bottom: 0;
  right: -320px;
  width: 320px;
  max-width: 88vw;
  display: flex;
  flex-direction: column;
  background: #0f172a;
  z-index: 2000;
  box-shadow: -15px 0 35px rgba(0, 0, 0, 0.4);
  transition: transform 0.4s cubic-bezier(0.32, 0.72, 0, 1);
  padding-bottom: max(env(safe-area-inset-bottom, 0px), var(--safe-area-inset-bottom, 0px));
}
.hdr-drawer.open {
  transform: translateX(-100%);
}
.hdr-drawer-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: calc(1rem + env(safe-area-inset-top, 0px)) 1.25rem 1rem;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
}
.hdr-close {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
}
.hdr-drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 1rem 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
.hdr-me {
  display: flex;
  align-items: center;
  gap: 0.8rem;
  padding: 0.8rem;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.05);
}
.min-w-0 {
  min-width: 0;
}
.hdr-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}
.hdr-list-title {
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: rgba(255, 255, 255, 0.45);
  margin-top: 0.25rem;
}
.hdr-list-link {
  display: flex;
  align-items: center;
  gap: 0.9rem;
  width: 100%;
  min-height: 48px;
  padding: 0 1rem;
  border: 1px solid transparent;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.04);
  color: rgba(255, 255, 255, 0.92);
  font-size: 1rem;
  font-weight: 600;
  text-align: left;
  text-decoration: none;
  transition: background-color 0.2s, border-color 0.2s, color 0.2s;
}
.hdr-list-link .bi {
  font-size: 1.15rem;
  width: 22px;
  text-align: center;
}
.hdr-list-link:hover,
.hdr-list-link.router-link-exact-active {
  background: rgba(56, 189, 248, 0.14);
  border-color: rgba(56, 189, 248, 0.3);
  color: #38bdf8;
}
.hdr-list-link.is-blue {
  color: #7dd3fc;
}
.hdr-list-link.is-sky {
  color: #67e8f9;
}
.hdr-list-link.is-green {
  color: #86efac;
}
.hdr-list-link.is-danger {
  color: #f87171;
  background: rgba(239, 68, 68, 0.1);
}
.hdr-drawer-foot {
  flex-shrink: 0;
  padding: 1rem 1.25rem;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
}
</style>

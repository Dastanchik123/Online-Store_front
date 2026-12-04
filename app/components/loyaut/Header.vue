<template>
  <header
    class="header"
    :class="{
      'header-scrolled': isScrolled,
      'mobile-menu-open': isMobileMenuOpen,
    }"
  >
    <nav class="nav container">
      <NuxtLink to="/" class="logo d-flex align-items-center gap-2">
        <span class="logo-text">{{ settings.site_name || "MyShop" }}</span>
      </NuxtLink>

      
      <ul class="menu d-none d-lg-flex">
        <li>
          <NuxtLink to="/" active-class="active">Главная</NuxtLink>
        </li>
        <li>
          <NuxtLink to="/blog" active-class="active">Блог</NuxtLink>
        </li>
        <li>
          <NuxtLink to="/about" active-class="active">О нас</NuxtLink>
        </li>
        <li>
          <NuxtLink to="/contacts" active-class="active">Контакты</NuxtLink>
        </li>
        <li>
          <NuxtLink to="/order-tracking" active-class="active"
            >Где мой заказ?</NuxtLink
          >
        </li>
        <li v-if="isAuth">
          <NuxtLink to="/tsd" active-class="active" title="Сканировать товар">
            <i class="bi bi-upc-scan"></i>
          </NuxtLink>
        </li>
        <li>
          <NuxtLink
            to="/wishlist"
            active-class="active"
            class="position-relative"
          >
            <i class="bi bi-heart"></i>
            <span
              v-if="wishlist.items.value.length > 0"
              class="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger"
              style="font-size: 0.75rem"
              >{{ wishlist.items.value.length }}</span
            >
          </NuxtLink>
        </li>
        <li>
          <NuxtLink to="/cart" active-class="active" class="position-relative">
            <i class="bi bi-cart"></i>
            <div
              v-if="cartCount > 0"
              class="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger cart-badge"
              :class="{ 'badge-bounce': isBadgeAnimating }"
            >
              {{ cartCount }}
            </div>
          </NuxtLink>
        </li>

        <li v-if="isAuth">
          <div class="dropdown">
            <button
              class="btn-profile dropdown-toggle"
              type="button"
              data-bs-toggle="dropdown"
              aria-expanded="false"
            >
              <i class="bi bi-person-circle"></i>
              {{ authStore.user?.name || "Профиль" }}
            </button>
            <ul class="dropdown-menu dropdown-menu-end shadow-lg border-0">
              <li>
                <NuxtLink class="dropdown-item text-dark" to="/profile">
                  <i class="bi bi-person me-2"></i>Профиль
                </NuxtLink>
              </li>
              <li>
                <NuxtLink class="dropdown-item text-dark" to="/profile/orders">
                  <i class="bi bi-bag-check me-2"></i>Мои заказы
                </NuxtLink>
              </li>
              <li v-if="authStore.isPurchaser || authStore.isAdmin">
                <NuxtLink
                  class="dropdown-item text-primary py-2"
                  to="/purchaser"
                >
                  <i class="bi bi-briefcase-fill me-2"></i>Панель Закупщика
                </NuxtLink>
              </li>
              <li v-if="authStore.isCashier || authStore.isAdmin">
                <NuxtLink class="dropdown-item text-info py-2" to="/cashier">
                  <i class="bi bi-wallet2 me-2"></i>Рабочее место Кассира
                </NuxtLink>
              </li>
              <li v-if="authStore.hasPermission('labels.print_weighted')">
                <NuxtLink class="dropdown-item text-success py-2" to="/admin/print-labels">
                  <i class="bi bi-upc-scan me-2"></i>Весовые этикетки
                </NuxtLink>
              </li>
              <li v-if="authStore.isManager">
                <NuxtLink
                  class="dropdown-item text-primary py-2"
                  to="/admin/orders"
                >
                  <i class="bi bi-person-badge me-2"></i>Панель Менеджера
                </NuxtLink>
              </li>
              <li v-if="authStore.isAdmin">
                <NuxtLink
                  class="dropdown-item text-primary fw-bold py-2"
                  to="/admin"
                >
                  <i class="bi bi-shield-lock-fill me-2"></i>Админ-панель
                </NuxtLink>
              </li>
              <li><hr class="dropdown-divider" /></li>
              <li>
                <button class="dropdown-item text-danger" @click="handleLogout">
                  <i class="bi bi-box-arrow-right me-2"></i>Выйти
                </button>
              </li>
            </ul>
          </div>
        </li>

        <li v-else>
          <NuxtLink to="/auth/login" class="btn-login">
            Войти <i class="bi bi-arrow-right-short"></i>
          </NuxtLink>
        </li>
      </ul>

      
      <div class="d-flex align-items-center gap-2 d-lg-none">
        <!-- Корзина, скан ("+") и гамбургер переехали в BottomNav.vue (вкладка
             "Ещё" открывает этот же isMobileMenuOpen) — здесь оставлен только
             быстрый доступ к избранному, у которого нет своей вкладки внизу. -->
        <NuxtLink to="/wishlist" class="mobile-icon-btn position-relative">
          <i class="bi bi-heart fs-5"></i>
          <span v-if="wishlist.items.value.length > 0" class="mobile-badge">{{ wishlist.items.value.length }}</span>
        </NuxtLink>
      </div>

      <!-- Меню вынесено из <header>: у .header-scrolled есть backdrop-filter,
           а он делает шапку контейнером для position: fixed — меню
           обрезалось по высоте шапки после прокрутки страницы. -->
      <Teleport to="#teleports">
      <transition name="fade">
        <div
          v-if="isMobileMenuOpen"
          class="mobile-menu-overlay"
          @click="isMobileMenuOpen = false"
        ></div>
      </transition>

      
      <aside class="mobile-sidebar" :class="{ open: isMobileMenuOpen }">
        <div class="mobile-sidebar-header">
          <NuxtLink
            to="/"
            class="logo d-flex align-items-center gap-2"
            @click="isMobileMenuOpen = false"
          >
            <img
              v-if="settings.site_logo"
              :src="settings.site_logo"
              alt="Logo"
              class="logo-img"
            />
            <span class="logo-text">{{ settings.site_name || "MyShop" }}</span>
          </NuxtLink>
          <button
            class="btn-close btn-close-white"
            @click="isMobileMenuOpen = false"
          ></button>
        </div>

        <div class="mobile-sidebar-body">
          <ul class="mobile-nav-list">
            <li>
              <NuxtLink to="/" @click="isMobileMenuOpen = false">
                <i class="bi bi-house me-3"></i>Главная
              </NuxtLink>
            </li>
            <li>
              <NuxtLink to="/catalog" @click="isMobileMenuOpen = false">
                <i class="bi bi-grid me-3"></i>Каталог
              </NuxtLink>
            </li>
            <li>
              <NuxtLink to="/wishlist" @click="isMobileMenuOpen = false">
                <i class="bi bi-heart me-3"></i>Избранное
              </NuxtLink>
            </li>
            <li>
              <NuxtLink to="/cart" @click="isMobileMenuOpen = false">
                <i class="bi bi-cart me-3"></i>Корзина
              </NuxtLink>
            </li>
            <hr class="opacity-10" />
            <li>
              <NuxtLink to="/blog" @click="isMobileMenuOpen = false">
                <i class="bi bi-journal-text me-3"></i>Блог
              </NuxtLink>
            </li>
            <li>
              <NuxtLink to="/order-tracking" @click="isMobileMenuOpen = false">
                <i class="bi bi-truck me-3"></i>Отследить заказ
              </NuxtLink>
            </li>
            <li>
              <NuxtLink to="/about" @click="isMobileMenuOpen = false">
                <i class="bi bi-info-circle me-3"></i>О нас
              </NuxtLink>
            </li>
            <li>
              <NuxtLink to="/contacts" @click="isMobileMenuOpen = false">
                <i class="bi bi-telephone me-3"></i>Контакты
              </NuxtLink>
            </li>
          </ul>
          
          <ul
            v-if="isAuth"
            class="mobile-nav-list border-top pt-3 border-secondary border-opacity-25"
          >
              <li class="mb-3 px-2">
                <div class="d-flex align-items-center text-white-50 small">
                  <i class="bi bi-person-circle fs-4 me-2"></i>
                  <div>
                    <div class="text-white fw-bold">
                      {{ authStore.user?.name }}
                    </div>
                    <div>{{ authStore.user?.email }}</div>
                  </div>
                </div>
              </li>
              <li>
                <NuxtLink to="/profile" @click="isMobileMenuOpen = false">
                  <i class="bi bi-person-gear me-3"></i>Профиль
                </NuxtLink>
              </li>
              <li>
                <NuxtLink
                  to="/profile/orders"
                  @click="isMobileMenuOpen = false"
                >
                  <i class="bi bi-bag-check me-3"></i>Мои заказы
                </NuxtLink>
              </li>
              <li v-if="authStore.isPurchaser || authStore.isAdmin">
                <NuxtLink
                  to="/purchaser"
                  @click="isMobileMenuOpen = false"
                  class="text-primary"
                >
                  <i class="bi bi-briefcase me-3"></i>Панель Закупщика
                </NuxtLink>
              </li>
              <li v-if="authStore.isCashier || authStore.isAdmin">
                <NuxtLink
                  to="/cashier"
                  @click="isMobileMenuOpen = false"
                  class="text-info"
                >
                  <i class="bi bi-wallet2 me-3"></i>Рабочее место Кассира
                </NuxtLink>
              </li>
              <li v-if="authStore.hasPermission('labels.print_weighted')">
                <NuxtLink
                  to="/admin/print-labels"
                  @click="isMobileMenuOpen = false"
                  class="text-success"
                >
                  <i class="bi bi-upc-scan me-3"></i>Весовые этикетки
                </NuxtLink>
              </li>
              <li v-if="authStore.isManager">
                <NuxtLink
                  to="/admin/orders"
                  @click="isMobileMenuOpen = false"
                  class="text-primary"
                >
                  <i class="bi bi-person-badge me-3"></i>Панель Менеджера
                </NuxtLink>
              </li>
              <li v-if="authStore.isAdmin">
                <NuxtLink
                  to="/admin"
                  @click="isMobileMenuOpen = false"
                  class="text-info fw-bold"
                >
                  <i class="bi bi-speedometer2 me-3"></i>Админ-панель
                </NuxtLink>
              </li>
              <li>
                <button
                  class="btn btn-link w-100 text-start text-danger text-decoration-none p-3 rounded-3 d-flex align-items-center"
                  @click="handleLogoutMobil"
                  style="background: rgba(220, 53, 69, 0.1)"
                >
                  <i class="bi bi-box-arrow-right me-3"></i>Выйти
                </button>
              </li>
          </ul>
        </div>
        <!-- Вход вне прокручиваемого списка: всегда виден внизу экрана,
             даже когда пункты меню не помещаются -->
        <div v-if="!isAuth" class="mobile-sidebar-footer">
          <NuxtLink
            to="/auth/login"
            @click="isMobileMenuOpen = false"
            class="mobile-auth-btn"
          >
            <i class="bi bi-box-arrow-in-right me-2"></i>Войти / Регистрация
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
// Сервер рендерит гостевую шапку, а вход и корзина лежат в localStorage:
// показываем их только после монтирования, иначе гидратация расходится
const mounted = ref(false);
onMounted(() => { mounted.value = true; });
const isAuth = computed(() => mounted.value && authStore.isAuthenticated);
const cartCount = computed(() => (mounted.value ? cartStore.itemsCount : 0));
const { logout } = useAuth();
const { getCart } = useCart();
const wishlist = useWishlist();
const { fetchPublicSettings, settings: rawSettings } = useSettings();
// Настройки сайта (название, логотип) на клиенте идут из кеша localStorage — на сервере их нет
const settings = computed(() => (mounted.value ? rawSettings.value : {}));

const isBadgeAnimating = ref(false);
const isScrolled = ref(false);
const { isOpen: isMobileMenuOpen } = useMobileMenu();


const handleScroll = () => {
  isScrolled.value = window.scrollY > 20;
};

onMounted(() => {
  fetchPublicSettings();
  window.addEventListener("scroll", handleScroll);
  if (authStore.isAuthenticated) {
    loadCart();
    wishlist.fetchWishlist();
  }
});

onUnmounted(() => {
  window.removeEventListener("scroll", handleScroll);
});

const loadCart = async () => {
  try {
    await getCart();
  } catch (error) {
    console.error("Cart fetch error:", error);
  }
};

watch(
  () => authStore.isAuthenticated,
  (isAuth) => {
    if (isAuth) loadCart();
    else cartStore.clearCart();
  }
);

watch(
  () => cartStore.itemsCount,
  (newCount, oldCount) => {
    if (newCount !== oldCount) {
      isBadgeAnimating.value = true;
      setTimeout(() => (isBadgeAnimating.value = false), 300);
    }
  }
);

const handleLogout = async () => {
  await logout();
};

const handleLogoutMobil = async () => {
  isMobileMenuOpen.value = false;
  await logout();
};
</script>

<style scoped>
.header {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  z-index: 1000;
  /* env(safe-area-inset-*) — установленное PWA на iOS рисует страницу под
     статус-баром (black-translucent), в браузере inset = 0 */
  padding: calc(0.75rem + env(safe-area-inset-top, 0px)) env(safe-area-inset-right, 0px) 0.75rem env(safe-area-inset-left, 0px);
  transition: 0.4s cubic-bezier(0.165, 0.84, 0.44, 1); transition-property: background-color, border-color, box-shadow, color, opacity, transform;
  background: #0f172a;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
}

@media (min-width: 992px) {
  .header {
    padding-top: calc(1.25rem + env(safe-area-inset-top, 0px));
    padding-bottom: 1.25rem;
  }
}

.header-scrolled {
  padding-top: calc(0.75rem + env(safe-area-inset-top, 0px));
  padding-bottom: 0.75rem;
  background: rgba(15, 23, 42, 0.85);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.15);
  border-bottom-color: rgba(255, 255, 255, 0.1);
}

.nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-left: 1rem;
  padding-right: 1rem;
}
@media (min-width: 992px) {
  .nav {
    padding-left: 0;
    padding-right: 0;
  }
}

.logo {
  min-height: 44px;
  color: #ffffff;
  font-size: 1.25rem;
  font-weight: 800;
  text-decoration: none;
  letter-spacing: -0.5px;
  white-space: nowrap;
}
@media (min-width: 992px) {
  .logo { font-size: 1.5rem; }
}

.logo-accent {
  color: #38bdf8;
}

.menu {
  display: flex;
  align-items: center;
  gap: 2.5rem;
  list-style: none;
  margin: 0;
  padding: 0;
}

.menu a {
  color: rgba(255, 255, 255, 0.75);
  text-decoration: none;
  font-weight: 500;
  font-size: 1rem;
  transition: 0.3s ease; transition-property: background-color, border-color, box-shadow, color, opacity, transform;
}

.menu a:hover {
  color: #ffffff;
}

.active {
  color: #38bdf8 !important;
}


.btn-profile {
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.05);
  color: white;
  padding: 0.5rem 1rem;
  border-radius: 50px;
  font-size: 0.875rem;
  font-weight: 500;
  transition: 0.3s ease; transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.btn-profile:hover {
  background: rgba(255, 255, 255, 0.15);
}

.btn-login {
  background: #38bdf8;
  color: #0f172a !important;
  padding: 0.6rem 1.5rem;
  border-radius: 50px;
  font-weight: 600;
  box-shadow: 0 4px 15px rgba(56, 189, 248, 0.3);
}

.btn-login:hover {
  transform: translateY(-2px);
  box-shadow: 0 6px 20px rgba(56, 189, 248, 0.4);
}


.mobile-icon-btn {
  color: #ffffff;
  text-decoration: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
}
.mobile-badge {
  position: absolute;
  top: -2px;
  right: -4px;
  background: #ef4444;
  color: white;
  font-size: 0.75rem;
  font-weight: 700;
  min-width: 16px;
  height: 16px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 3px;
}


.mobile-sidebar {
  position: fixed;
  /* top+bottom вместо height: 100vh — на мобильных браузерах 100vh выше
     видимой области, и низ меню уходил под панель браузера */
  top: 0;
  bottom: 0;
  right: -300px;
  width: 300px;
  background: #0f172a;
  z-index: 2000;
  transition: transform 0.5s cubic-bezier(0.32, 0.72, 0, 1);
  display: flex;
  flex-direction: column;
  box-shadow: -15px 0 35px rgba(0, 0, 0, 0.4);
  /* Низ меню не должен уходить под системные кнопки: env() — браузер,
     --safe-area-inset-bottom подставляет Capacitor в Android WebView */
  padding-bottom: max(env(safe-area-inset-bottom, 0px), var(--safe-area-inset-bottom, 0px));
}

.mobile-sidebar.open {
  transform: translateX(-300px);
}

.mobile-sidebar-header {
  padding: calc(1.75rem + env(safe-area-inset-top, 0px)) 1.5rem 1.75rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: rgba(255, 255, 255, 0.02);
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
}

.mobile-sidebar-body {
  flex: 1;
  padding: 1.5rem;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  gap: 2rem;
  min-height: 0;
}

.mobile-nav-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.mobile-nav-list li a {
  color: rgba(255, 255, 255, 0.9);
  text-decoration: none;
  font-size: 1.125rem;
  font-weight: 600;
  display: flex;
  align-items: center;
  padding: 1rem 1.25rem;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.04);
  transition: 0.3s cubic-bezier(0.4, 0, 0.2, 1); transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
  border: 1px solid rgba(255, 255, 255, 0.05);
}

.mobile-nav-list li a:hover, .mobile-nav-list li a.router-link-active {
  background: linear-gradient(135deg, rgba(56, 189, 248, 0.2) 0%, rgba(14, 165, 233, 0.1) 100%);
  border-color: rgba(56, 189, 248, 0.3);
  color: #38bdf8;
  transform: translateX(5px);
}

.mobile-nav-list i {
  font-size: 1.25rem;
}

/* Свой стиль вместо btn-primary: общий стиль .mobile-nav-list li a перебивал
   его фон, и тёмный текст сливался с тёмным меню. */
.mobile-auth-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1rem 1.25rem;
  border-radius: 16px;
  background: #38bdf8;
  color: #0f172a;
  font-size: 1.125rem;
  font-weight: 700;
  text-decoration: none;
  white-space: nowrap;
}

.mobile-auth-btn:hover,
.mobile-auth-btn.router-link-active {
  background: #0ea5e9;
  color: #0f172a;
}

.mobile-auth-btn i {
  font-size: 1.25rem;
}

.mobile-sidebar-footer {
  flex-shrink: 0;
  margin-top: auto;
  padding: 1rem 1.5rem;
  border-top: 1px solid rgba(255, 255, 255, 0.05);
  background: #0f172a;
}

.mobile-menu-overlay {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100vh;
  height: 100dvh;
  background: rgba(2, 6, 23, 0.8);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  z-index: 1500;
}

.fade-enter-active,
.fade-leave-active {
  transition: all 0.4s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  backdrop-filter: blur(0);
}
.logo-img {
  height: 40px;
  width: auto;
  object-fit: contain;
}
</style>

<script setup>
const currentYear = new Date().getFullYear();
const { appVersion } = useRuntimeConfig().public;
const { settings: rawSettings } = useSettings();
// Настройки на клиенте подтягиваются из localStorage до гидратации, на сервере их нет —
// показываем после монтирования, иначе «Hydration node mismatch»
const mounted = ref(false);
onMounted(() => { mounted.value = true; });
const settings = computed(() => (mounted.value ? rawSettings.value : {}));

const siteName = computed(() => settings.value.site_name || "MyShop");
const address = computed(() => settings.value.contact_address || "Г. Бишкек, ул. Чуй 1");
const phone = computed(() => settings.value.contact_phone || "+996 555 123 456");
const email = computed(() => settings.value.contact_email || "info@myshop.kg");
const phoneHref = computed(() => `tel:${phone.value.replace(/[^\d+]/g, "")}`);
const emailHref = computed(() => `mailto:${email.value.trim()}`);

const socials = computed(() => [
  { key: "social_facebook", icon: "bi-facebook", label: "Facebook" },
  { key: "social_instagram", icon: "bi-instagram", label: "Instagram" },
  { key: "social_telegram", icon: "bi-telegram", label: "Telegram" },
  { key: "social_whatsapp", icon: "bi-whatsapp", label: "WhatsApp" },
].map((s) => ({ ...s, url: settings.value[s.key] })));

const shopLinks = [
  { to: "/catalog", label: "Каталог" },
  { to: "/about", label: "О нас" },
  { to: "/contacts", label: "Контакты" },
];
const buyerLinks = [
  { to: "/wishlist", label: "Избранное" },
  { to: "/profile", label: "Личный кабинет" },
  { to: "/blog", label: "Блог" },
];
const perks = [
  { icon: "bi-truck", label: "Быстрая доставка" },
  { icon: "bi-shield-check", label: "Гарантия качества" },
  { icon: "bi-gift", label: "Бонусная программа" },
  { icon: "bi-tools", label: "Сервисный центр" },
];
</script>

<template>
  <footer class="site-footer">
    <!-- 1. Контакты -->
    <div class="contact-strip">
      <div class="container">
        <h2 class="visually-hidden">Контактная информация</h2>
        <address class="contact-list">
          <div class="contact-item">
            <span class="contact-icon" aria-hidden="true"><i class="bi bi-geo-alt-fill"></i></span>
            <div class="contact-body">
              <span class="contact-label">Адрес</span>
              <span class="contact-value">{{ address }}</span>
            </div>
          </div>
          <div class="contact-item">
            <span class="contact-icon" aria-hidden="true"><i class="bi bi-telephone-fill"></i></span>
            <div class="contact-body">
              <span class="contact-label">Телефон</span>
              <a :href="phoneHref" class="contact-value contact-link">{{ phone }}</a>
            </div>
          </div>
          <div class="contact-item">
            <span class="contact-icon" aria-hidden="true"><i class="bi bi-envelope-fill"></i></span>
            <div class="contact-body">
              <span class="contact-label">Почта</span>
              <a :href="emailHref" class="contact-value contact-link">{{ email }}</a>
            </div>
          </div>
        </address>
      </div>
    </div>

    <!-- 2. Основной блок -->
    <div class="footer-main">
      <div class="container">
        <div class="footer-grid">
          <section class="col-about" aria-labelledby="footer-about">
            <NuxtLink to="/" class="brand" :aria-label="`${siteName} — на главную`">
              <span class="brand-mark" aria-hidden="true"><i class="bi bi-shop"></i></span>
              <span class="brand-name">{{ siteName }}</span>
            </NuxtLink>
            <h2 id="footer-about" class="visually-hidden">О магазине</h2>
            <p class="about-text">
              Качественные товары для дома, строительства и ремонта в Бишкеке.
              Честные цены и внимательный сервис.
            </p>
            <ul v-if="socials.some((s) => s.url)" class="social-list" aria-label="Мы в соцсетях">
              <template v-for="s in socials" :key="s.key">
                <li v-if="s.url">
                  <a
                    :href="s.url"
                    class="social-link"
                    target="_blank"
                    rel="noopener noreferrer"
                    :aria-label="s.label"
                  >
                    <i class="bi" :class="s.icon" aria-hidden="true"></i>
                  </a>
                </li>
              </template>
            </ul>
          </section>

          <nav class="col-nav" aria-labelledby="footer-shop">
            <h2 id="footer-shop" class="col-title">Магазин</h2>
            <ul class="link-list">
              <li v-for="l in shopLinks" :key="l.to">
                <NuxtLink :to="l.to" class="footer-link">{{ l.label }}</NuxtLink>
              </li>
            </ul>
          </nav>

          <nav class="col-nav" aria-labelledby="footer-buyers">
            <h2 id="footer-buyers" class="col-title">Покупателям</h2>
            <ul class="link-list">
              <li v-for="l in buyerLinks" :key="l.to">
                <NuxtLink :to="l.to" class="footer-link">{{ l.label }}</NuxtLink>
              </li>
            </ul>
          </nav>

          <section class="col-nav" aria-labelledby="footer-perks">
            <h2 id="footer-perks" class="col-title">Преимущества</h2>
            <ul class="perk-list">
              <li v-for="p in perks" :key="p.label" class="perk">
                <i class="bi" :class="p.icon" aria-hidden="true"></i>
                <span>{{ p.label }}</span>
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>

    <!-- 3. Нижняя полоса -->
    <div class="footer-bottom">
      <div class="container bottom-inner">
        <p class="copyright">© {{ currentYear }} {{ siteName }}. Все права защищены.<template v-if="appVersion"> Версия приложения {{ appVersion }}</template></p>
        <nav aria-label="Юридическая информация и контакты">
          <ul class="bottom-links">
            <li><NuxtLink to="/about" class="bottom-link">О нас</NuxtLink></li>
            <li><NuxtLink to="/contacts" class="bottom-link">Контакты</NuxtLink></li>
            <li><NuxtLink to="/privacy" class="bottom-link">Конфиденциальность</NuxtLink></li>
          </ul>
        </nav>
      </div>
    </div>
  </footer>
</template>

<style scoped>
.site-footer {
  --f-bg: #0f172a;
  --f-bg-deep: #020617;
  --f-accent: #38bdf8;
  --f-text: #f8fafc;
  --f-muted: #94a3b8;
  --f-line: rgba(148, 163, 184, 0.16);
  background: var(--f-bg);
  color: var(--f-muted);
  font-size: 0.9375rem;
  line-height: 1.5;
}

.site-footer ul {
  list-style: none;
  margin: 0;
  padding: 0;
}

.site-footer h2,
.site-footer p {
  margin: 0;
}

/* ---------- Контакты ---------- */
.contact-strip {
  border-bottom: 1px solid var(--f-line);
}

.contact-list {
  display: grid;
  grid-template-columns: 1fr;
  gap: 4px;
  margin: 0;
  padding: 16px 0;
}

.contact-item {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 56px;
  padding: 6px 0;
}

.contact-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: rgba(56, 189, 248, 0.1);
  color: var(--f-accent);
  font-size: 1.125rem;
}

.contact-body {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.contact-label {
  font-size: 0.75rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--f-muted);
}

.contact-value {
  color: var(--f-text);
  font-style: normal;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.contact-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  margin-block: -8px;
  text-decoration: none;
  transition: color 0.2s ease;
}

.contact-link:hover {
  color: var(--f-accent);
}

/* ---------- Основной блок ---------- */
.footer-main {
  padding: 40px 0 32px;
}

.footer-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 32px;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  color: var(--f-text);
  text-decoration: none;
}

.brand-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--f-accent);
  color: var(--f-bg);
  font-size: 1.125rem;
}

.brand-name {
  font-size: 1.5rem;
  font-weight: 800;
  letter-spacing: -0.02em;
}

.about-text {
  max-width: 36ch;
  margin-top: 12px;
}

.social-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 20px;
}

.social-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: rgba(248, 250, 252, 0.06);
  color: var(--f-text);
  text-decoration: none;
  transition: background-color 0.2s ease, color 0.2s ease, transform 0.2s ease;
}

.social-link:hover {
  background: var(--f-accent);
  color: var(--f-bg);
  transform: translateY(-2px);
}

.col-title {
  margin-bottom: 8px;
  font-size: 0.8125rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--f-text);
}

.footer-link {
  display: inline-flex;
  align-items: center;
  min-width: 44px;
  min-height: 44px;
  color: var(--f-muted);
  text-decoration: none;
  transition: color 0.2s ease, transform 0.2s ease;
}

.footer-link:hover {
  color: var(--f-accent);
  transform: translateX(4px);
}

.perk {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
}

.perk i {
  color: var(--f-accent);
  font-size: 1.125rem;
}

/* ---------- Нижняя полоса ---------- */
.footer-bottom {
  background: var(--f-bg-deep);
  border-top: 1px solid var(--f-line);
}

.bottom-inner {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-block: 12px;
}

.copyright {
  font-size: 0.875rem;
}

.bottom-links {
  display: flex;
  flex-direction: column;
}

.bottom-link {
  display: inline-flex;
  align-items: center;
  min-width: 44px;
  min-height: 44px;
  font-size: 0.875rem;
  color: var(--f-muted);
  text-decoration: none;
  transition: color 0.2s ease;
}

.bottom-link:hover {
  color: var(--f-accent);
}

/* ---------- Фокус ---------- */
.brand:focus-visible,
.contact-link:focus-visible,
.social-link:focus-visible,
.footer-link:focus-visible,
.bottom-link:focus-visible {
  outline: 2px solid var(--f-accent);
  outline-offset: 3px;
  border-radius: 6px;
}

/* ---------- ≥ 576px ---------- */
@media (min-width: 576px) {
  .bottom-links {
    flex-direction: row;
    gap: 24px;
  }
}

/* ---------- ≥ 768px ---------- */
@media (min-width: 768px) {
  .contact-list {
    grid-template-columns: repeat(3, 1fr);
    gap: 24px;
    padding: 24px 0;
  }

  .footer-main {
    padding: 56px 0 48px;
  }

  .footer-grid {
    grid-template-columns: repeat(3, 1fr);
    gap: 40px 32px;
  }

  .col-about {
    grid-column: 1 / -1;
  }

  .bottom-inner {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }
}

/* ---------- ≥ 992px ---------- */
@media (min-width: 992px) {
  .footer-grid {
    grid-template-columns: 1.6fr 1fr 1fr 1.2fr;
  }

  .col-about {
    grid-column: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .social-link,
  .footer-link,
  .contact-link,
  .bottom-link {
    transition: none;
  }

  .social-link:hover,
  .footer-link:hover {
    transform: none;
  }
}
</style>

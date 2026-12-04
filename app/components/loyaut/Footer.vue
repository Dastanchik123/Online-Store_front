<script setup>
const currentYear = new Date().getFullYear();
const { settings: rawSettings } = useSettings();
// Настройки на клиенте подтягиваются из localStorage до гидратации, на сервере их нет —
// показываем после монтирования, иначе «Hydration node mismatch»
const mounted = ref(false);
onMounted(() => { mounted.value = true; });
const settings = computed(() => (mounted.value ? rawSettings.value : {}));
</script>

<template>
  <footer class="footer-section">
    <div class="container overflow-hidden">
      
      <div class="footer-cta py-4">
        <div class="row g-3 justify-content-center">
          <div class="col-12 col-md-4">
            <div class="single-cta d-flex align-items-center">
              <div class="cta-icon">
                <i class="bi bi-geo-alt-fill"></i>
              </div>
              <div class="cta-text ms-3">
                <h4>Наш адрес</h4>
                <span>{{
                  settings.contact_address || "Г. Бишкек, ул. Чуй 1"
                }}</span>
              </div>
            </div>
          </div>
          <div class="col-12 col-md-4">
            <div class="single-cta d-flex align-items-center">
              <div class="cta-icon">
                <i class="bi bi-telephone-fill"></i>
              </div>
              <div class="cta-text ms-3">
                <h4>Наши контакты</h4>
                <span>{{ settings.contact_phone || "+996 555 123 456" }}</span>
              </div>
            </div>
          </div>
          <div class="col-12 col-md-4">
            <div class="single-cta d-flex align-items-center">
              <div class="cta-icon">
                <i class="bi bi-envelope-open-fill"></i>
              </div>
              <div class="cta-text ms-3">
                <h4>Электронная почта</h4>
                <span>{{ settings.contact_email || "info@myshop.kg" }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      
      <div class="footer-content py-4 py-md-5">
        <div class="row g-4">
          <div class="col-lg-6">
            <div class="footer-widget">
              <div class="footer-logo mb-4">
                <NuxtLink to="/" class="logo d-flex align-items-center gap-2">
                  
                  <span class="logo-text">{{
                    settings.site_name || "MyShop"
                  }}</span>
                </NuxtLink>
              </div>
              <div class="footer-text mb-4">
                <p>
                  Мы предлагаем качественные товары для дома, строительства и
                  ремонта. Быстрая доставка, гарантия качества и отличный сервис
                  — наши главные приоритеты.
                </p>
              </div>
              <div class="footer-social-icon">
                <h6 class="text-white fw-bold mb-3">Подписывайтесь</h6>
                <div class="social-links d-flex gap-2">
                  <a
                    v-if="settings.social_facebook"
                    :href="settings.social_facebook"
                    class="social-link facebook"
                    target="_blank"
                    ><i class="bi bi-facebook"></i
                  ></a>
                  <a
                    v-if="settings.social_instagram"
                    :href="settings.social_instagram"
                    class="social-link instagram"
                    target="_blank"
                    ><i class="bi bi-instagram"></i
                  ></a>
                  <a
                    v-if="settings.social_telegram"
                    :href="settings.social_telegram"
                    class="social-link telegram"
                    target="_blank"
                    ><i class="bi bi-telegram"></i
                  ></a>
                  <a
                    v-if="settings.social_whatsapp"
                    :href="settings.social_whatsapp"
                    class="social-link whatsapp"
                    target="_blank"
                    ><i class="bi bi-whatsapp"></i
                  ></a>
                </div>
              </div>
            </div>
          </div>
          <div class="col-lg-6">
            <div class="footer-widget">
              <div class="footer-widget-heading">
                <h3>Преимущества</h3>
              </div>
              <ul class="footer-links-list">
                <li><NuxtLink to="/catalog">Огромный выбор</NuxtLink></li>
                <li><NuxtLink to="/">Быстрая доставка</NuxtLink></li>
                <li><NuxtLink to="/">Бонусная программа</NuxtLink></li>
                <li><NuxtLink to="/">Гарантия лучшей цены</NuxtLink></li>
                <li><NuxtLink to="/">Сервисный центр</NuxtLink></li>
                <li><NuxtLink to="/">Личный кабинет</NuxtLink></li>
              </ul>
            </div>
          </div>

        </div>
      </div>
    </div>

    
    <div class="copyright-area">
      <div class="container">
        <div class="row align-items-center">
          <div class="col-md-6 text-center text-md-start mb-3 mb-md-0">
            <div class="copyright-text">
              <p>
                © {{ currentYear }}
                <span class="text-primary fw-bold">MyShop</span>. Все права
                защищены.
              </p>
            </div>
          </div>
          <div class="col-md-6 text-center text-md-end">
            <div class="footer-menu">
              <ul
                class="d-flex justify-content-center justify-content-md-end gap-4 list-unstyled mb-0"
              >
                <li><NuxtLink to="/about">О нас</NuxtLink></li>
                <li><NuxtLink to="/contacts">Контакты</NuxtLink></li>
                <li><NuxtLink to="/privacy">Конфиденциальность</NuxtLink></li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </div>
  </footer>
</template>

<style scoped>
.logo {
  display: flex;
  align-items: center;
  gap: 10px;
}
.logo-accent {
  color: #38bdf8;
}
.footer-section {
  background: #0f172a;
  color: #94a3b8;
  position: relative;
  border-top: 1px solid rgba(255, 255, 255, 0.05);
}

.footer-cta {
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
}

.cta-icon {
  width: 50px;
  height: 50px;
  background: rgba(56, 189, 248, 0.1);
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.cta-icon i {
  color: #38bdf8;
  font-size: 1.5rem;
}

.cta-text h4 {
  color: #f8fafc;
  font-size: 1.125rem;
  font-weight: 700;
  margin-bottom: 0px;
}

.cta-text span {
  font-size: 0.875rem;
  color: #64748b;
}

.logo-text {
  color: #f8fafc;
  text-decoration: none;
  border-bottom: 0;
  font-size: 1.75rem;
  font-weight: 800;
  text-decoration: none;
  letter-spacing: -1px;
}

.footer-text p {
  font-size: 1rem;
  line-height: 1.7;
}

.footer-widget-heading h3 {
  color: #f8fafc;
  font-size: 1.25rem;
  font-weight: 700;
  margin-bottom: 30px;
  position: relative;
}

.footer-widget-heading h3::after {
  content: "";
  position: absolute;
  left: 0;
  bottom: -10px;
  height: 2px;
  width: 40px;
  background: #38bdf8;
}

.footer-links-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.footer-links-list a {
  display: inline-block;
  padding: 12px 0;
  color: #94a3b8;
  text-decoration: none;
  font-size: 0.875rem;
  transition: 0.3s ease; transition-property: background-color, border-color, box-shadow, color, opacity, padding-left, transform;
}

.footer-links-list a:hover {
  color: #38bdf8;
  padding-left: 5px;
}

.social-link {
  width: 44px;
  height: 44px;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #f8fafc;
  text-decoration: none;
  transition: 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275); transition-property: background, background-color, border-color, box-shadow, color, opacity, transform;
}

.social-link:hover {
  background: #38bdf8;
  color: white;
  transform: translateY(-5px);
}

.subscribe-form input {
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: white;
  padding: 12px 15px;
  border-radius: 10px 0 0 10px;
}

.subscribe-form input:focus {
  background: rgba(255, 255, 255, 0.08);
  box-shadow: none;
  border-color: #38bdf8;
}

.subscribe-form button {
  border-radius: 0 10px 10px 0;
  border: none;
}

.copyright-area {
  background: #020617;
  padding: 25px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.05);
}

.copyright-text p {
  font-size: 0.875rem;
  margin-bottom: 0;
}

.footer-menu a {
  display: inline-block;
  padding: 12px 0;
  font-size: 0.875rem;
  color: #64748b;
  text-decoration: none;
  transition: color 0.3s;
}

.footer-menu a:hover {
  color: #38bdf8;
}

@media (max-width: 767px) {
  .footer-links-list {
    grid-template-columns: 1fr;
  }

  .footer-widget-heading h3 {
    margin-bottom: 20px;
  }

  /* Десктопный layout, просто сжатый в одну колонку, на мобильном выглядит
     тесно и криво прижатым к левому краю — центрируем блоки, чтобы получить
     собранный, а не "ужатый десктоп", мобильный футер. */
  .footer-cta .single-cta {
    justify-content: center;
    text-align: left;
  }

  .footer-widget {
    text-align: center;
  }

  .footer-logo .logo {
    justify-content: center;
  }

  .footer-social-icon .social-links {
    justify-content: center;
  }

  .footer-widget-heading h3::after {
    left: 50%;
    transform: translateX(-50%);
  }

  .footer-links-list {
    justify-items: center;
  }

  .logo-text {
    font-size: 1.5rem;
  }
}
.logo-img {
  height: 30px;
  width: auto;
  object-fit: contain;
}
</style>

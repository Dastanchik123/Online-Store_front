<script setup lang="ts">
import SrBlock from "./SrBlock.vue";

// Блок e: всегда только самообслуживание — фильтр канала страницы здесь не действует.
const props = defineProps<{ params: Record<string, any>; currency: string }>();
const emit = defineEmits<{ (e: "open", id: number): void }>();

const sort = ref<"units" | "revenue" | "velocity">("units");
const { data, pending, error, reload } = useSrBlock<any>("self-service", () => ({ ...props.params, sort: sort.value }));
const hasData = computed(() => !!data.value);
const unitSuffix = (u: string) => (u && u !== "шт" ? ` ${u}` : "");
</script>

<template>
  <section class="sr-card" aria-labelledby="sr-ss-title">
    <div class="sr-card__head">
      <div>
        <h2 id="sr-ss-title" class="sr-card__title">Рейтинг: касса самообслуживания</h2>
        <div class="sr-hint">Только продажи через самообслуживание — фильтр канала не влияет</div>
      </div>
      <div class="sr-seg" role="radiogroup" aria-label="Сортировка рейтинга самообслуживания">
        <label><input v-model="sort" type="radio" value="units" name="sr-ss-sort" /><span>По количеству</span></label>
        <label><input v-model="sort" type="radio" value="revenue" name="sr-ss-sort" /><span>По выручке</span></label>
        <label><input v-model="sort" type="radio" value="velocity" name="sr-ss-sort" /><span>По скорости</span></label>
      </div>
    </div>

    <SrBlock :pending="pending" :error="error" :has-data="hasData" skeleton="table" :rows="8" @retry="reload">
      <template v-if="data">
        <div v-if="!data.top.length" class="sr-state"><strong>На кассе самообслуживания продаж за период нет</strong>Выберите другой период.</div>
        <template v-else>
          <div class="sr-table-wrap">
            <table class="sr-table sr-table--cards" style="--sr-table-min: 760px">
              <thead>
                <tr>
                  <th class="sticky">Товар</th>
                  <th class="num">Продано</th>
                  <th class="num">Выручка</th>
                  <th class="num">Шт./день</th>
                  <th class="num">Доля в самообсл.</th>
                  <th>Место</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in data.top" :key="r.id" class="is-clickable" tabindex="0" :aria-label="`Открыть товар ${r.name}`" @click="emit('open', r.id)" @keydown.enter="emit('open', r.id)">
                  <td class="sticky"><span class="sr-name"><span style="color: var(--sr-muted); margin-right: 8px">{{ r.rank }}</span>{{ r.name }}</span></td>
                  <td class="num" data-label="Продано">{{ fmtQty(r.ss_units) }}<small class="sr-hint">{{ unitSuffix(r.unit) }}</small></td>
                  <td class="num" data-label="Выручка">{{ fmtMoney(r.ss_revenue, currency) }}</td>
                  <td class="num" data-label="Шт./день">{{ fmtVelocity(r.velocity) }}</td>
                  <td class="num" data-label="Доля в самообсл.">{{ fmtPct(r.share_of_self_service) }}</td>
                  <td class="sr-hint wide" data-label="Место">№&nbsp;{{ r.rank }} на самообслуживании, {{ r.overall_rank ? `№ ${r.overall_rank}` : "—" }} в общем рейтинге</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="sr-two-col" style="margin-top: 24px">
            <div>
              <h3 class="sr-subtitle">Чаще на самообслуживании</h3>
              <ul v-if="data.prefer_self_service.length" class="sr-list">
                <li v-for="r in data.prefer_self_service" :key="r.id">
                  <button type="button" @click="emit('open', r.id)">{{ r.name }}</button>
                  <span class="meta">{{ fmtPct(r.ss_share, 0) }} · индекс {{ r.preference_index === null ? "—" : fmtVelocity(r.preference_index) }}</span>
                </li>
              </ul>
              <p v-else class="sr-hint">Нет товаров с продажами от {{ data.min_volume }} ед.</p>
            </div>
            <div>
              <h3 class="sr-subtitle">Чаще на обычной кассе</h3>
              <ul v-if="data.prefer_cashier.length" class="sr-list">
                <li v-for="r in data.prefer_cashier" :key="r.id">
                  <button type="button" @click="emit('open', r.id)">{{ r.name }}</button>
                  <span class="meta">{{ fmtPct(r.ss_share, 0) }} · индекс {{ r.preference_index === null ? "—" : fmtVelocity(r.preference_index) }}</span>
                </li>
              </ul>
              <p v-else class="sr-hint">Нет товаров с продажами от {{ data.min_volume }} ед.</p>
            </div>
          </div>
          <p class="sr-hint" style="margin: 16px 0 0">
            Индекс предпочтения = доля самообслуживания в продажах товара ÷ доля самообслуживания во всех продажах ({{ fmtPct(data.overall_self_share_pct) }}).
            Выше 1 — товар на самообслуживании берут чаще среднего. В списки попадают товары, проданные от {{ data.min_volume }} ед.
          </p>
        </template>
      </template>
    </SrBlock>
  </section>
</template>

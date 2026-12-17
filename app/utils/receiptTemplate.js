// Шаблон кассового чека — ЕДИНЫЙ для веб-кассы и Windows-кассы (Kassa-WPF).
//
// Веб: импортируется в composables/usePrinter.ts.
// WPF: этот же файл подключается в Kassa.App.csproj ссылкой (Receipt/receiptTemplate.js)
//      и выполняется во встроенном браузере WebView2 — чек получается идентичным.
//
// Правила для этого файла:
// - только чистые функции: заказ + настройки → строка HTML, без обращения к окну/документу;
// - без import/require и без синтаксиса TypeScript (WPF выполняет его как обычный скрипт);
// - QR-код сюда не рисуется: здесь только метка <div class="receipt-qr" data-url>,
//   сам QR подставляет каждая сторона (веб — injectReceiptQr, WPF — ReceiptQr.Inject).

// Данные заказа (название товара, имя покупателя, название магазина) приходят
// из БД, куда их мог ввести кто угодно (создание товара, регистрация, настройки) —
// без экранирования это XSS при печати/просмотре чека через v-html.
export const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);

// Общая база чека для термоленты 80мм (203 dpi, 8 точек/мм).
// - Ширина ровно 72мм (область печати) по центру ленты, border-box: раньше
//   72мм + поля = 82мм, и драйвер ужимал весь чек — текст мельчал и плыл.
// - Только чистый #000: серый драйвер/порог превращают в рваный растр.
// - Tahoma: хинтованный под низкое разрешение шрифт с узкими цифрами и
//   полной кириллицей (включая ң/ө/ү). У него есть только 400 и 700, поэтому
//   жирность задаём ровно этими значениями — 500/600 выглядели бы как 700.
// - Минимум 11–12px (≈23–25 точек по высоте): мельче тонкие штрихи на
//   термоголовке пропадают. Обычный текст 400, всё, что ищут глазами
//   (суммы, итог, номер чека), — 700.
// - Без курсива: наклонные штрихи на 203 dpi рассыпаются «лесенкой».
// - @page задаёт только поля. Размер листа под фактический чек проставляет
//   лишь Electron (main-процесс). В браузере size задавать нельзя: Chrome всё
//   равно печатает на листе драйвера (XP-80: 72×297мм), а страницу другого
//   размера ужимает под него и центрирует — пустоты сверху и снизу, мелкий
//   текст и колонтитулы в этих пустотах. Без size чек идёт с верха листа 1:1.
export const RECEIPT_BASE_CSS = `
  @page { margin: 0; }
  :root { color-scheme: light only; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body {
    /* Не margin: 0 auto: если браузер/драйвер дал лист A4, чек уезжал к его
       центру, а термоголовка печатает только левые 72мм. Отступ 4мм (центр
       ленты 80мм) — только когда лист ровно 80мм (Electron); на окне растра
       72мм и на широком листе браузера — 0, иначе обрезался правый край. */
    width: 72mm;
    margin: 0 0 0 max(0mm, min(calc((100% - 72mm) / 2), calc(4mm - (100% - 80mm))));
    /* 3мм справа — запас: XP-80 не допечатывает самый край области 72мм,
       и последние цифры колонки «Сумма» и оплаты срезались. */
    padding: 0 3mm 2mm 0;
    font-family: Tahoma, Verdana, "DejaVu Sans", Arial, sans-serif;
    font-size: 13px; font-weight: 400; line-height: 1.3; color: #000;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  table { width: 100%; border-collapse: collapse; }
`;

// Суммы в чеке: 1,034.00 — запятая между тысячами, две цифры копеек
export const formatReceiptMoney = (n) =>
  (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// QR электронной копии чека: {receipt_public_url из настроек}/receipt/{uuid}.
// В шаблоне чека (и в серверном thermal_receipt.blade.php) стоит только
// метка с адресом, а сам QR подставляется перед печатью —
// с модулем ровно в точки термоголовки.
// Разбор адреса на улицу и дом. Строка идёт через запятую: «г. Бишкек, ул. Чуй, 12»
// (с карты) или «ул. Чуй, д. 1, кв. 10» (введено вручную). Если улицу или дом
// найти не удалось, возвращаем null — тогда чек печатает адрес целиком, как раньше.
const RECEIPT_STREET_RE = /^(ул|улица|пр|просп|проспект|бул|бульвар|пер|переулок|ш|шоссе|наб|набережная|тупик|мкр|микрорайон|ал|аллея|тр|тракт)\.?\s+\S/i;
const RECEIPT_HOUSE_RE = /^(?:(?:д|дом)\.?\s*)?(\d+[а-яa-z]?(?:[\/-]\d+[а-яa-z]?)?)$/i;

export const splitStreetAndHouse = (line) => {
  const parts = String(line || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const streetIdx = parts.findIndex((p) => RECEIPT_STREET_RE.test(p));
  if (streetIdx === -1) return null;

  let houseIdx = -1;
  let house = null;
  for (let i = streetIdx + 1; i < parts.length; i++) {
    const m = parts[i].match(RECEIPT_HOUSE_RE);
    if (m) {
      houseIdx = i;
      house = m[1];
      break;
    }
  }
  if (houseIdx === -1) return null;

  const rest = parts.filter((_, i) => i !== streetIdx && i !== houseIdx);
  return { street: parts[streetIdx], house, rest };
};

export const receiptQrPlaceholder = (order, settings) => {
  const base = String(settings?.receipt_public_url || "").trim().replace(/\/+$/, "");
  if (!base || !/^https?:\/\//i.test(base) || !order?.uuid) return "";
  return `<div class="receipt-qr" data-url="${escapeHtml(`${base}/receipt/${order.uuid}`)}"></div>`;
};

// Одинаковые строки (тот же товар, цена и режим продажи) печатаем одной: 30 кусков
// апельсинов по 1 кг — «Апельсины Ош  30 кг», а не 30 одинаковых строк. В заказе
// строки остаются как есть (у кусков с весов свои штрихкоды) — склеиваем только в чеке.
export const groupReceiptItems = (items) => {
  const groups = new Map();
  for (const item of items || []) {
    const key = [
      item.product_id ?? item.product?.id ?? "",
      item.product_name || item.name || "",
      Number(item.price) || 0,
      Number(item.original_price) || 0,
      item.is_package ? 1 : 0,
    ].join("|");
    const quantity = parseFloat(item.quantity) || 0;
    const found = groups.get(key);
    if (found) {
      found.quantity = Math.round((found.quantity + quantity) * 1000) / 1000;
    } else {
      groups.set(key, { ...item, quantity });
    }
  }
  return [...groups.values()];
};

// Скидка по товару (цена со скидкой из карточки): строка под позицией —
// сколько сомов скинули на всё количество. Нет original_price — ничего не печатаем.
const itemDiscountAmount = (item) => {
  const original = Number(item.original_price);
  const price = Number(item.price);
  const quantity = parseFloat(item.quantity) || 0;
  if (!(original > price)) return 0;
  return Math.round((original - price) * quantity * 100) / 100;
};

const itemDiscountRowHtml = (item) => {
  const amount = itemDiscountAmount(item);
  if (amount <= 0) return '';
  return `
      <tr>
        <td class="item-name" colspan="4" style="font-size: 11px;">скидка (было ${Math.round(item.original_price)})</td>
        <td class="num sum" style="font-size: 11px;">-${formatReceiptMoney(amount)}</td>
      </tr>`;
};

export const generateReceiptHtml = (order, settings = {}) => {
  const itemsHtml = groupReceiptItems(order.items).map((item) => {
    const itemUnit = item.is_package
      ? (item.product?.package_unit || item.product?.unit || item.unit || "шт")
      : (item.product?.unit || item.unit || "шт");
    return `
      <tr>
        <td class="item-name">${escapeHtml(item.product_name || item.name)}</td>
        <td class="num" style="text-align: center;">${parseFloat(item.quantity) || 0}</td>
        <td class="num" style="padding-left: 2mm; width: 1%;">${escapeHtml(itemUnit)}</td>
        <td class="num" style="text-align: right; padding-left: 1.5mm;">${Math.round(item.price)}</td>
        <td class="num sum">${Math.round(item.price * item.quantity)}</td>
      </tr>${itemDiscountRowHtml(item)}
    `;
  }).join('');

  const shopName = escapeHtml(settings.receipt_title || settings.site_name || 'МОЙ МАГАЗИН');
  // Дата заказа, а не печати: при повторной печати чек не «молодеет»
  const createdAt = order.created_at ? new Date(order.created_at) : new Date();
  const dateStr = (isNaN(createdAt.getTime()) ? new Date() : createdAt).toLocaleString('ru-RU');
  const orderNum = escapeHtml(order.order_number || 'OFF-LINE');
  // Касса и карточка заказа отдают cashier_name, история продаж — staff.name.
  // Кто пробил чек, а не кто печатает; без кассира (самообслуживание,
  // сайт) строки нет
  const cashierName = escapeHtml(order.cashier_name || order.staff?.name || '');

  // cash_received — наличная часть без сдачи, transfer_received — QR/безнал,
  // change_amount — сдача (хранится в заказе на сервере). «Наличные» в чеке — сколько покупатель
  // внёс: часть оплаты + сдача. Нет полей оплаты — вся сумма наличными.
  const total = Number(order.total || order.total_amount || 0);
  const hasPayment = order.cash_received !== undefined || order.transfer_received !== undefined;
  const cashless = Number(order.transfer_received || 0);
  const change = Number(order.change_amount || 0);
  const cash = (hasPayment ? Number(order.cash_received || 0) : total) + change;

  // Онлайн-заказ печатается тем же чеком, что и касса, но вместо
  // «наличные/сдача» (их у заказа с сайта нет) — кому и куда отдать и как
  // он платит: этот чек кладут в пакет при сборке и выдаче
  const isOnline = order.channel === 'online';
  const addr = order.shipping_address || order.shippingAddress || null;
  const customerName = [addr?.first_name, addr?.last_name].filter(Boolean).join(' ') || order.user?.name || '';
  // Номер в адресе бывает без кода страны («555123456») — дописываем +996
  const rawPhone = String(addr?.phone || order.user?.phone || '').trim();
  const customerPhone = /^\d{9}$/.test(rawPhone) ? `+996 ${rawPhone}` : rawPhone;
  const address = [addr?.address_line_1, addr?.address_line_2, addr?.city].filter(Boolean).join(', ');
  const shipping = Number(order.shipping_cost || 0);
  const paymentLabels = {
    cash: 'При получении',
    mbank: 'QR (MBank)',
    qr: 'QR (MBank)',
    transfer: 'Перевод',
    card: 'Картой',
  };
  const paymentText = paymentLabels[order.payment_method] || order.payment_method || 'Не указан';
  const paidText = order.payment_status === 'paid' ? 'Оплачен' : order.payment_status === 'partial' ? 'Оплачен частично' : 'Не оплачен';
  const infoRow = (label, value) =>
    value ? `<div class="info-row"><span>${label}</span><span>${escapeHtml(value)}</span></div>` : '';

  // Улица и дом — отдельными строками; если адрес не разобрался, печатаем целиком
  const parsedAddress = splitStreetAndHouse(addr?.address_line_1);
  const addressHtml = parsedAddress
    ? `${infoRow('Улица', parsedAddress.street)}${infoRow('Дом', parsedAddress.house)}${infoRow('Адрес', [...parsedAddress.rest, addr?.address_line_2, addr?.city && !parsedAddress.rest.join(' ').toLowerCase().includes(addr.city.toLowerCase()) ? addr.city : ''].filter(Boolean).join(', '))}`
    : infoRow('Адрес', address);
  const customerHtml = isOnline && (customerName || customerPhone || address)
    ? `${infoRow('Покупатель', customerName)}${infoRow('Телефон', customerPhone)}${addressHtml}<div class="divider"></div>`
    : '';
  // Самообслуживание принимает только QR (GoPay): полей наличных у заказа нет,
  // и без этой ветки вся сумма печаталась как «Наличные» со сдачей 0
  const isSelfService = order.channel === 'self_service';
  const paymentHtml = isOnline
    ? `${infoRow('Оплата', paymentText)}${infoRow('Статус', paidText)}`
    : isSelfService
    ? `<div class="pay-row"><span>Безналичные (QR)</span><span>${formatReceiptMoney(total)}</span></div>`
    : `<div class="pay-row"><span>Наличные</span><span>${formatReceiptMoney(cash)}</span></div>
      <div class="pay-row"><span>Безналичные</span><span>${formatReceiptMoney(cashless)}</span></div>
      <div class="pay-row"><span>Сдача</span><span>${formatReceiptMoney(change)}</span></div>`;
  const notesHtml = isOnline && order.notes
    ? `<div class="divider"></div><div class="note">Комментарий: ${escapeHtml(order.notes)}</div>`
    : '';

  return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="print-roll-width-mm" content="80">
        <style>${RECEIPT_BASE_CSS}
          .divider { border-top: 1px dashed #000; margin: 2mm 0; }
          th { text-align: left; border-bottom: 1px solid #000; font-size: 11px; font-weight: 700; padding-bottom: 0.5mm; }
          td { padding: 1mm 0; vertical-align: top; }
          .item-name { font-size: 13px; font-weight: 400; overflow-wrap: anywhere; padding-right: 1mm; }
          .num { font-size: 13px; white-space: nowrap; }
          .sum { text-align: right; font-weight: 700; padding-left: 1.5mm; }
          .total-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; column-gap: 2mm; font-size: 26px; font-weight: 700; line-height: 1.2; margin-bottom: 1mm; }
          .total-row span:last-child { margin-left: auto; }
          .pay-row { display: flex; justify-content: space-between; font-size: 13px; }
          .info-row { display: flex; justify-content: space-between; gap: 2mm; font-size: 13px; }
          .info-row span:last-child { text-align: right; overflow-wrap: anywhere; font-weight: 700; }
          .note { font-size: 12px; overflow-wrap: anywhere; }
        </style>
      </head>
      <body>
        <div class="center">
          <div style="font-size: 20px; font-weight: 700; line-height: 1.15;">${shopName}</div>
          <div style="font-size: 12px; margin-top: 1mm;">${dateStr}</div>
          <div style="font-size: 13px; font-weight: 700;">ЧЕК №: ${orderNum}</div>
          ${cashierName ? `<div style="font-size: 12px; overflow-wrap: anywhere;">Кассир: ${cashierName}</div>` : ''}
        </div>
        <div class="divider"></div>
        ${customerHtml}
        <table>
          <thead>
            <tr><th>Товар</th><th>Кол</th><th style="white-space: nowrap; width: 1%; padding-left: 2mm;">Ед.</th><th style="text-align: right; padding-left: 1.5mm;">Цена</th><th style="text-align: right; padding-left: 1.5mm;">Сумма</th></tr>
          </thead>
          <tbody>${itemsHtml}</tbody>
        </table>
        <div class="divider"></div>
        ${Number(order.items_discount) > 0 ? `<div class="pay-row"><span>Скидка на товары</span><span>-${formatReceiptMoney(order.items_discount)}</span></div>` : ''}
        ${order.discount > 0 ? `<div class="pay-row"><span>Скидка</span><span>-${formatReceiptMoney(order.discount)}</span></div>` : ''}
        ${isOnline && shipping > 0 ? `<div class="pay-row"><span>Доставка</span><span>${formatReceiptMoney(shipping)}</span></div>` : ''}
        <div class="total-row">
          <span>ИТОГО:</span>
          <span>${formatReceiptMoney(total)}</span>
        </div>
        ${paymentHtml}
        ${notesHtml}
        <div class="divider"></div>
        <div class="center" style="font-size: 12px; margin-top: 4mm;">
          СПАСИБО ЗА ПОКУПКУ!<br>Товар обмену и возврату подлежит<br>в течение 14 дней при наличии чека
        </div>
        <div style="margin-top: 4mm; border-bottom: 2px solid #000;"></div>
        ${receiptQrPlaceholder(order, settings)}
      </body>
      </html>
    `;
};

// Квитанция об оплате долга — та же лента и тот же стиль, что у чека. Все цифры
// приходят готовыми с сервера (GET accounting/debts/payments/{id}/receipt):
// здесь только оформление, ничего не досчитываем.
export const generateDebtReceiptHtml = (receipt, settings = {}, options = {}) => {
  const shopName = escapeHtml(settings.receipt_title || settings.site_name || 'МОЙ МАГАЗИН');
  const paidAt = receipt.paid_at ? new Date(receipt.paid_at) : new Date();
  const dateStr = (isNaN(paidAt.getTime()) ? new Date() : paidAt).toLocaleString('ru-RU');
  const money = formatReceiptMoney;
  const row = (label, value, strong) =>
    `<div class="pay-row${strong ? ' bold' : ''}"><span>${label}</span><span>${value}</span></div>`;

  // Без разбивки по заказам — только итоги по долгам этой оплаты
  const sum = (key) => (receipt.lines || []).reduce((acc, line) => acc + (Number(line[key]) || 0), 0);
  const orderTotal = sum('debt_total');
  const paidBefore = sum('paid_before');
  const left = Math.round(sum('remaining') * 100) / 100;
  // Долг клиента может быть больше: есть долги, которых эта оплата не касалась
  const clientLeft = Number(receipt.client_remaining) || 0;
  const hasOtherDebt = clientLeft - left > 0.005;
  const clientLabel = receipt.client_remaining_is_current ? 'Всего долг сейчас' : 'Всего долг клиента';
  const method = receipt.method === 'qr' ? 'Безналичные (QR)' : 'Наличные';
  const cashier = escapeHtml(receipt.cashier_name || '');
  const phone = escapeHtml(receipt.customer?.phone || '');

  return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="print-roll-width-mm" content="80">
        <style>${RECEIPT_BASE_CSS}
          .divider { border-top: 1px dashed #000; margin: 2mm 0; }
          .pay-row { display: flex; justify-content: space-between; gap: 2mm; font-size: 13px; }
          .pay-row span:last-child { text-align: right; overflow-wrap: anywhere; }
          .total-row { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; column-gap: 2mm; font-size: 17px; font-weight: 700; line-height: 1.2; margin-bottom: 1mm; }
          .total-row span:last-child { margin-left: auto; }
          .title { font-size: 15px; font-weight: 700; margin-top: 1.5mm; }
          .sign { display: flex; align-items: flex-end; gap: 2mm; font-size: 13px; margin-top: 7mm; }
          .sign i { flex: 1; border-bottom: 1px solid #000; }
        </style>
      </head>
      <body>
        ${options.copy ? '<div class="center" style="font-size: 16px; font-weight: 700; border: 2px solid #000; margin-bottom: 2mm;">КОПИЯ</div>' : ''}
        <div class="center">
          <div style="font-size: 20px; font-weight: 700; line-height: 1.15;">${shopName}</div>
          <div class="title">КВИТАНЦИЯ<br>ОБ ОПЛАТЕ ДОЛГА</div>
          <div style="font-size: 13px; font-weight: 700;">№ ${escapeHtml(receipt.number)}</div>
          <div style="font-size: 12px;">${dateStr}</div>
        </div>
        <div class="divider"></div>
        ${row('Клиент', escapeHtml(receipt.customer?.name || ''), true)}
        ${phone ? row('Телефон', phone) : ''}
        ${cashier ? row('Принял', cashier) : ''}
        ${row('Способ оплаты', method)}
        <div class="divider"></div>
        ${row('Сумма заказа', money(orderTotal))}
        ${row('Оплачено ранее', money(paidBefore))}
        <div class="divider"></div>
        <div class="total-row">
          <span>ОПЛАЧЕНО:</span>
          <span>${money(receipt.paid_total)}</span>
        </div>
        ${left > 0 || hasOtherDebt
          ? `<div class="total-row"><span>ОСТАТОК ДОЛГА:</span><span>${money(left)}</span></div>`
          : '<div class="total-row" style="justify-content: center;"><span style="margin: 0;">ДОЛГ ПОГАШЕН</span></div>'}
        ${hasOtherDebt ? row(clientLabel, money(clientLeft), true) : ''}
        <div class="sign"><span>Кассир</span><i></i></div>
        <div class="sign"><span>Клиент</span><i></i></div>
        <div class="center" style="font-size: 12px; margin-top: 4mm;">Сохраните квитанцию<br>СПАСИБО ЗА ОПЛАТУ!</div>
        <div style="margin-top: 4mm; border-bottom: 2px solid #000;"></div>
      </body>
      </html>
    `;
};

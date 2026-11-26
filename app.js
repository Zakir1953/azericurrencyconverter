'use strict';
// Azeri Currency Converter для iPhone - перенос Android-версии (MainActivity.kt).
// Курсы ЦБ Азербайджана берутся из data/latest.json и data/history.csv рядом с приложением:
// их несколько раз в день обновляет GitHub Actions (tools/FetchRates.java), потому что сайт ЦБ
// не разрешает браузеру читать свои данные напрямую. Последние курсы хранятся в телефоне -
// без интернета пересчёт работает по ним.

const LANGS = ['az', 'en', 'tr', 'ru'];
const LANG_FLAG = { az: 'AZN', en: 'GBP', tr: 'TRY', ru: 'RUB' };
// Валюты в порядке Android-версии; манат - основа (курс 1)
const CODES = ['AZN', 'USD', 'EUR', 'AUD', 'ARS', 'BYN', 'BGN', 'BRL', 'AED', 'ZAR', 'KRW', 'CZK', 'CLP',
  'CNY', 'DKK', 'GEL', 'HKD', 'INR', 'GBP', 'IDR', 'IRR', 'SEK', 'CHF', 'ILS', 'CAD', 'KWD', 'KZT', 'QAR',
  'KGS', 'HUF', 'LBP', 'MYR', 'MXN', 'MDL', 'EGP', 'NOK', 'UZS', 'PKR', 'PLN', 'RON', 'RUB', 'RSD', 'SGD',
  'SAR', 'TRY', 'TWD', 'TJS', 'TMT', 'UAH', 'JPY', 'NZD'];
const REFRESH_MS = 30 * 60 * 1000; // при возврате в приложение - обновить курсы, если прошло полчаса

const store = {
  get(k, def) { try { return localStorage.getItem(k) ?? def; } catch (e) { return def; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* приватный режим Safari */ } },
};

// Язык при первом запуске - язык телефона (az/ru/tr), иначе английский
function defaultLang() {
  const sys = (navigator.language || 'en').slice(0, 2).toLowerCase();
  return LANGS.includes(sys) ? sys : 'en';
}

const state = {
  lang: LANGS.includes(store.get('lang')) ? store.get('lang') : defaultLang(),
  from: store.get('from', 'USD'),
  to: store.get('to', 'AZN'),
  charts: store.get('charts', '1') === '1',
  amount: '',
  latest: parseJson(store.get('latest', '')),   // {date, rates: {USD: 1.7, ...}}
  history: parseHistory(store.get('history', '')), // {dates: [...], cols: {USD: [...]}}
  lastFetch: 0,
};

const t = (key) => STRINGS[state.lang][key] ?? STRINGS.en[key] ?? key;
const currencyName = (code) => t(code.toLowerCase() + '_name');

function parseJson(s) { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }

// history.csv: date,USD,EUR,...  (курсы по понедельникам за год)
function parseHistory(text) {
  if (!text) return null;
  const lines = text.trim().split('\n');
  const header = lines[0].split(',');
  const dates = [];
  const cols = {};
  for (const code of header.slice(1)) cols[code] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',');
    dates.push(cells[0]);
    header.slice(1).forEach((code, i) => {
      const v = parseFloat(cells[i + 1]);
      cols[code].push(Number.isFinite(v) && v > 0 ? v : null);
    });
  }
  return dates.length ? { dates, cols } : null;
}

// Курс валюты к манату (0 - нет курса)
function rateOf(code) {
  if (code === 'AZN') return 1;
  return state.latest?.rates?.[code] ?? 0;
}

// Валюты, для которых есть курс (как в Android: без курса валюта в списке не показывается)
function available() {
  return CODES.filter((c) => rateOf(c) > 0);
}

// ---------- форматирование чисел (как в Android: точка - дробная часть, запятая - разряды) ----------
const fmt6 = (v) => v.toFixed(6);
const fmtResult = (v) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function groupInt(s) { return s.replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function amountValue() { return parseFloat(state.amount.replace(/,/g, '')) || 0; }

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', ICONS[name].box);
  for (const d of ICONS[name].paths) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

function flag(code) {
  const img = el('img');
  img.src = `flags/${code}.webp`;
  img.alt = '';
  return img;
}

// ---------- экран ----------
const ui = {};

function render() {
  const app = document.getElementById('app');
  const typing = ui.amount && document.activeElement === ui.amount; // идёт ввод суммы - не сбивать
  app.textContent = '';
  document.documentElement.lang = state.lang;

  // панель
  const bar = el('div', 'bar no-select');
  const chartBtn = el('button', 'bar-btn');
  chartBtn.setAttribute('aria-label', t('tooltip_toggle_chart'));
  chartBtn.appendChild(icon(state.charts ? 'chartOff' : 'chartOn'));
  chartBtn.onclick = () => { state.charts = !state.charts; store.set('charts', state.charts ? '1' : '0'); render(); };
  const menuBtn = el('button', 'bar-btn');
  menuBtn.setAttribute('aria-label', t('tooltip_change_language'));
  menuBtn.appendChild(icon('menu'));
  menuBtn.onclick = showLanguageMenu;
  bar.append(chartBtn, el('div', 'bar-title', t('app_name')), menuBtn);
  app.appendChild(bar);

  // выбор валют
  const sel = el('div', 'section no-select');
  ui.fromPicker = picker('from');
  ui.toPicker = picker('to');
  const swapRow = el('div', 'swap-row');
  const swap = el('button', 'swap');
  swap.setAttribute('aria-label', t('tooltip_swap_currencies'));
  swap.appendChild(icon('swap'));
  swap.onclick = () => swapCurrencies(swap);
  swapRow.appendChild(swap);
  sel.append(ui.fromPicker, swapRow, ui.toPicker);
  app.appendChild(sel);

  // сумма и результат
  const calc = el('div', 'section');
  const row1 = el('div', 'field-row');
  ui.amount = el('input', 'field');
  ui.amount.type = 'text';
  ui.amount.inputMode = 'decimal';
  ui.amount.autocomplete = 'off';
  ui.amount.placeholder = '0.00';
  ui.amount.value = state.amount;
  ui.amount.setAttribute('aria-label', t('tooltip_enter_amount'));
  ui.amount.addEventListener('beforeinput', (e) => {
    // на iPhone с русской/азербайджанской клавиатурой дробная часть вводится запятой
    if (e.data === ',') {
      e.preventDefault();
      setAmount(ui.amount.value.replace(/,/g, '') + '.');
    }
  });
  ui.amount.addEventListener('input', () => setAmount(ui.amount.value));
  ui.fromLabel = el('div', 'field-label from fade no-select', state.from);
  row1.append(ui.amount, ui.fromLabel);
  const down = el('div', 'down no-select', '▼');
  down.onclick = () => ui.amount.focus();
  const row2 = el('div', 'field-row');
  ui.result = el('input', 'field');
  ui.result.readOnly = true;
  ui.result.placeholder = '0.00';
  ui.result.tabIndex = -1;
  ui.toLabel = el('div', 'field-label to fade no-select', state.to);
  row2.append(ui.result, ui.toLabel);
  calc.append(row1, down, row2);
  app.appendChild(calc);

  // графики
  if (state.charts) {
    const sec = el('div', 'section no-select');
    ui.charts = el('div', 'charts');
    sec.appendChild(ui.charts);
    app.appendChild(sec);
  } else {
    ui.charts = null;
  }

  sizeField(ui.amount, state.amount);
  calculate();
  drawCharts();
  if (typing) {
    ui.amount.focus();
    ui.amount.setSelectionRange(state.amount.length, state.amount.length);
  }
}

function picker(side) {
  const code = state[side];
  const b = el('button', 'picker fade');
  b.setAttribute('aria-label', t(side === 'from' ? 'tooltip_select_currency_from' : 'tooltip_select_currency_to'));
  const info = el('div', 'info');
  const rate = el('div', 'rate');
  rate.append(el('span', 'code', code + ': '), el('span', 'num', fmt6(rateOf(code))));
  info.append(el('div', 'name', currencyName(code)), rate);
  b.append(flag(code), info, el('div', 'caret'));
  b.onclick = () => showCurrencyList(side);
  return b;
}

function setAmount(raw) {
  // только цифры и одна точка, не больше 2 знаков после точки
  let s = raw.replace(/,/g, '').replace(/[^\d.]/g, '');
  const dot = s.indexOf('.');
  let int = dot >= 0 ? s.slice(0, dot) : s;
  let frac = dot >= 0 ? s.slice(dot + 1).replace(/\./g, '').slice(0, 2) : null;
  int = int.replace(/^0+(?=\d)/, '').slice(0, 15);
  if (int === '' && frac !== null) int = '0';
  state.amount = groupInt(int) + (frac !== null ? '.' + frac : '');
  if (ui.amount.value !== state.amount) ui.amount.value = state.amount;
  sizeField(ui.amount, state.amount);
  calculate();
}

function sizeField(field, text) {
  field.classList.toggle('medium', text.length > 14 && text.length <= 19);
  field.classList.toggle('small', text.length > 19);
}

function calculate() {
  const amount = amountValue();
  const fromRate = rateOf(state.from);
  const toRate = rateOf(state.to);
  const text = amount > 0 && fromRate > 0 && toRate > 0 ? fmtResult(amount * fromRate / toRate) : '';
  ui.result.value = text;
  sizeField(ui.result, text);
}

function setCurrency(side, code) {
  if (state[side] === code) return;
  state[side] = code;
  store.set(side, code);
  const label = side === 'from' ? ui.fromLabel : ui.toLabel;
  label.classList.add('out');
  setTimeout(() => { render(); }, 300);
}

function swapCurrencies(btn) {
  btn.classList.toggle('turned');
  ui.fromPicker.classList.add('out');
  ui.toPicker.classList.add('out');
  ui.fromLabel.classList.add('out');
  ui.toLabel.classList.add('out');
  setTimeout(() => {
    [state.from, state.to] = [state.to, state.from];
    store.set('from', state.from);
    store.set('to', state.to);
    render();
  }, 300);
}

// ---------- графики курсов за год ----------
function drawCharts() {
  if (!ui.charts) return;
  ui.charts.textContent = '';
  ui.charts.append(chart(state.from, 'var(--from)'), chart(state.to, 'var(--to)'));
}

function chart(code, color) {
  const box = el('div', 'chart');
  const h = state.history;
  let points = [];
  if (h) {
    if (code === 'AZN') points = h.dates.map((d) => [d, 1]);
    else if (h.cols[code]) points = h.dates.map((d, i) => [d, h.cols[code][i]]).filter((p) => p[1] !== null);
  }
  if (points.length < 2) {
    box.appendChild(el('div', 'nodata', t('no_chart_text')));
  } else {
    box.appendChild(lineChart(points, color, code === 'AZN'));
  }
  const legend = el('div', 'legend');
  const sq = el('i');
  sq.style.background = color;
  legend.append(sq, document.createTextNode(`${currencyName(code)} (${code})`));
  box.appendChild(legend);
  return box;
}

function lineChart(points, color, flat) {
  const ns = 'http://www.w3.org/2000/svg';
  const W = Math.max(260, (ui.charts?.clientWidth || 340) - 12);
  const H = 145;
  const values = points.map((p) => p[1]);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (max - min < 1e-12) { min -= 1; max += 1; } // ровная линия (манат) - как в Android: 0..2
  else { const pad = (max - min) * 0.08; min -= pad; max += pad; }
  const decimals = flat ? 0 : Math.min(6, Math.max(...values.map((v) => (String(v).split('.')[1] || '').length)));
  const labels = [max, (min + max) / 2, min].map((v) => v.toFixed(decimals));
  const ml = Math.max(...labels.map((l) => l.length)) * 6 + 8;
  const x0 = ml, x1 = W - 4, y0 = 6, y1 = H - 20;
  const X = (i) => x0 + (x1 - x0) * i / (points.length - 1);
  const Y = (v) => y1 - (y1 - y0) * (v - min) / (max - min);

  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const add = (tag, attrs, text) => {
    const e = document.createElementNS(ns, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    svg.appendChild(e);
    return e;
  };
  [y0, (y0 + y1) / 2, y1].forEach((y, i) => {
    add('line', { x1: x0, x2: x1, y1: y, y2: y, class: 'gridline' });
    add('text', { x: x0 - 5, y: y + 3.5, 'text-anchor': 'end', class: 'ylab' }, labels[i]);
  });
  add('line', { x1: x0, x2: x0, y1: y0, y2: y1, class: 'gridline' });
  const dmy = (d) => d.split('-').reverse().join('.');
  add('text', { x: x0, y: H - 5, class: 'xlab' }, dmy(points[0][0]));
  add('text', { x: x1, y: H - 5, 'text-anchor': 'end', class: 'xlab' }, dmy(points[points.length - 1][0]));

  // плавная линия (как HORIZONTAL_BEZIER в Android)
  let d = `M${X(0).toFixed(1)},${Y(values[0]).toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    const xa = X(i - 1), xb = X(i), xm = (xa + xb) / 2;
    d += ` C${xm.toFixed(1)},${Y(values[i - 1]).toFixed(1)} ${xm.toFixed(1)},${Y(values[i]).toFixed(1)} ${xb.toFixed(1)},${Y(values[i]).toFixed(1)}`;
  }
  add('path', { d, class: 'line draw', stroke: color });
  return svg;
}

// ---------- список валют ----------
function showCurrencyList(side) {
  const root = document.getElementById('overlay-root');
  const overlay = el('div', 'overlay dim');
  const list = el('div', 'list no-select');
  let current = null;
  for (const code of available()) {
    const b = el('button', code === state[side] ? 'current' : '');
    const info = el('div', 'info');
    const rate = el('div', 'rate');
    rate.append(el('span', 'code', code + ': '), el('span', 'num', fmt6(rateOf(code))));
    info.append(el('div', 'name', currencyName(code)), rate);
    b.append(flag(code), info);
    b.onclick = () => { overlay.remove(); setCurrency(side, code); };
    if (code === state[side]) current = b;
    list.appendChild(b);
  }
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  overlay.appendChild(list);
  root.appendChild(overlay);
  if (current) current.scrollIntoView({ block: 'center' });
}

// ---------- меню языков ----------
function showLanguageMenu() {
  const root = document.getElementById('overlay-root');
  const overlay = el('div', 'overlay');
  const menu = el('div', 'lang-menu no-select');
  for (const lang of LANGS) {
    const b = el('button', lang === state.lang ? 'current' : '');
    b.append(flag(LANG_FLAG[lang]), document.createTextNode(STRINGS[lang]['menu_' + lang]));
    b.onclick = () => {
      overlay.remove();
      if (lang !== state.lang) {
        state.lang = lang;
        store.set('lang', lang);
        render();
      }
    };
    menu.appendChild(b);
  }
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  overlay.appendChild(menu);
  root.appendChild(overlay);
}

// ---------- подсказка ----------
let toastTimer = 0;
function showToast(text) {
  const toast = document.getElementById('toast');
  document.getElementById('toast-text').textContent = text.trim();
  toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 2500);
}

// ---------- загрузка курсов ----------
async function loadRates(quiet) {
  state.lastFetch = Date.now();
  let ok = false;
  try {
    const [lr, hr] = await Promise.all([
      fetch('data/latest.json', { cache: 'no-store' }),
      fetch('data/history.csv', { cache: 'no-store' }),
    ]);
    if (lr.ok) {
      const latest = await lr.json();
      if (latest?.rates?.USD > 0) {
        // «Текущие курсы обновились» - только если ЦБ выпустил новый бюллетень (дата отличается
        // от сохранённой в телефоне), в том числе при возврате в приложение. При самом первом
        // запуске сохранённых курсов нет - там уже показано приветствие.
        const changed = state.latest?.date !== latest.date;
        if (changed && state.latest) showToast(t('update_text'));
        state.latest = latest;
        store.set('latest', JSON.stringify(latest));
        ok = true;
      }
    }
    if (hr.ok) {
      const text = await hr.text();
      const history = parseHistory(text);
      if (history) {
        state.history = history;
        store.set('history', text);
      }
    }
  } catch (e) { /* нет сети и нет сохранённой копии */ }
  if (!ok && !quiet) showToast(t('no_internet_text'));
  // выбранная валюта могла пропасть из бюллетеня ЦБ - тогда манат
  if (rateOf(state.from) <= 0) state.from = 'AZN';
  if (rateOf(state.to) <= 0) state.to = 'AZN';
  render();
}

function init() {
  if (store.get('launched') !== '1') {
    store.set('launched', '1');
    showToast(t('welcome_text'));
  }
  render();
  loadRates(false);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - state.lastFetch > REFRESH_MS) loadRates(true);
  });
  let resizeTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(drawCharts, 200); });
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => { /* без офлайна */ });
  }
}

init();

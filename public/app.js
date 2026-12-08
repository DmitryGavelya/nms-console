import { icon, drawIcons, paintChart } from './graphics.js';

const $ = selector => document.querySelector(selector);
const view = $('#view');
const dialog = $('#dialog');
const routes = {
  overview: ['Обзор', 'overview'],
  devices: ['Устройства', 'devices'],
  rules: ['Пороговые правила', 'rules'],
  catalog: ['Справочники', 'catalog'],
  emulator: ['Эмулятор', 'emulator']
};
const labels = {
  CPU_UTILIZATION: 'Загрузка CPU', MEMORY_UTILIZATION: 'Загрузка памяти',
  TEMPERATURE: 'Температура', PON_UTILIZATION: 'Загрузка PON',
  IF_IN_UTILIZATION: 'Входящий интерфейс', IF_OUT_UTILIZATION: 'Исходящий интерфейс',
  ONT_COUNT: 'Терминалы ONT', RF_POWER: 'Мощность сигнала', ACTIVE_CALLS: 'Активные вызовы',
  DEVICE_STATUS: 'Статус устройства', FIRMWARE_VERSION: 'Версия прошивки', LOCATION: 'Размещение',
  IF_IN_OCTETS: 'Входящий трафик', IF_OUT_OCTETS: 'Исходящий трафик',
  PON_CRC_ERRORS: 'Ошибки CRC', DROPPED_CALLS: 'Обрывы вызовов'
};
const scenarios = {
  NORMAL: 'Норма', HIGH_LOAD: 'Рост нагрузки', FAILURE: 'Авария', RECOVERY: 'Восстановление',
  SILENT: 'Нет ответа', FLAPPING: 'Колебания'
};
const severities = { INFO: 'Информация', WARNING: 'Предупреждение', CRITICAL: 'Критический' };
const operators = { GT: '>', LT: '<', GTE: '≥', LTE: '≤', EQ: '=' };
const typeNames = { ROUTER: 'Маршрутизатор', OLT: 'Терминал OLT', BTS: 'Базовая станция' };
const typeIcons = { ROUTER: 'router', OLT: 'olt', BTS: 'bts' };

const state = {
  data: null, route: 'overview', deviceTab: 'emulated', catalogTab: 'sites', filter: 'all', query: '',
  graph: { deviceId: null, metric: null, minutes: 15 }
};
let noticeTimer;
let chartObserver;
let chartRequest = 0;
let loading;

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const time = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const plurals = new Intl.PluralRules('ru-RU');
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const metricName = code => labels[code] ?? code;
const byId = (list, id) => list.find(item => item.id === Number(id));
const get = key => state.data?.catalog[key] ?? [];
const source = key => state.data?.sources[key];
const format = value => typeof value === 'number' ? number.format(value) : typeof value === 'boolean' ? (value ? 'Да' : 'Нет') : (value ?? '—');
const stamp = date => Number.isFinite(Number(new Date(date))) && date ? time.format(new Date(date)) : '—';

async function api(path, method = 'GET', body) {
  const options = { method, signal: AbortSignal.timeout(20_000) };
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.message ?? `HTTP ${response.status}`);
  return data;
}

function notify(message, error = false) {
  const notice = $('#notice');
  notice.classList.toggle('error', error);
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 4500);
}

function updateChrome() {
  const { route, data } = state;
  const nav = $('#nav');
  if (!nav.children.length) {
    nav.innerHTML = [
      ['Мониторинг', ['overview', 'devices', 'rules']], ['Конфигурация', ['catalog', 'emulator']]
    ].map(([label, keys]) => `<div class="nav-group"><div class="nav-label">${label}</div>${keys.map(key =>
      `<a href="#${key}" title="${routes[key][0]}">${icon(routes[key][1])}<span>${routes[key][0]}</span></a>`
    ).join('')}</div>`).join('');
  }
  for (const link of nav.querySelectorAll('a')) {
    if (link.hash === `#${route}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('#crumb').textContent = routes[route][0];
  document.title = `${routes[route][0]} · Mini NMS`;
  if (data) {
    const demo = data.mode === 'demo';
    const available = ['devices', 'emulator', 'poller'].filter(key => source(key)?.ok).length;
    $('#mode').className = `mode ${demo ? 'demo' : available === 3 ? 'live' : 'partial'}`;
    $('#mode').textContent = demo ? 'Деморежим' : available === 3 ? 'Стенд подключён' : `Сервисы ${available} / 3`;
    $('#services').innerHTML = `
      <div class="services-head"><span>Сервисы</span><strong>${available} / 3</strong></div>
      ${[['devices', 'Backend'], ['poller', 'Poller'], ['emulator', 'Эмулятор']].map(([key, name]) =>
        `<div class="service"><span>${name}</span><span class="service-status"><i class="dot ${source(key)?.ok ? 'green' : 'red'}"></i>${demo ? 'Демо' : source(key)?.ok ? 'Доступен' : 'Нет связи'}</span></div>`
      ).join('')}
    `;
  }
  drawIcons();
}

function status(device) {
  if (!source('emulator')?.ok) return ['unknown', 'Нет связи с эмулятором'];
  const type = device.activeScenario?.type;
  if (type === 'SILENT') return ['red', 'Нет ответа'];
  if (device.error || !device.sampleAt) return ['unknown', 'Ошибка замера'];
  if (type === 'FAILURE') return ['red', 'Авария'];
  if (type === 'HIGH_LOAD' || type === 'FLAPPING') return ['amber', scenarios[type]];
  if (type === 'RECOVERY') return ['blue', scenarios.RECOVERY];
  return ['green', 'В норме'];
}

const pill = (tone, label) => `<span class="pill ${tone}"><i class="dot ${tone}"></i>${esc(label)}</span>`;

function heading(title, description, actions = '') {
  return `<div class="page-head"><div><h1>${title}</h1><p>${description}</p></div><div class="page-actions">${actions}</div></div>`;
}

function empty(title, detail = '') {
  return `<div class="empty"><strong>${esc(title)}</strong>${detail ? `<span>${esc(detail)}</span>` : ''}</div>`;
}

function sourceMessage(key) {
  return source(key)?.ok ? '' : `<div class="banner">${icon('alert')}<span>${esc(source(key)?.message ?? 'Ожидаем данные от сервиса.')}${get(key).length || key === 'emulator' && state.data.devices.length ? ' Показаны последние полученные данные.' : ''}</span></div>`;
}

function summaryItem(name, count, detail, image, tone) {
  return `<article class="summary-item"><div><span class="summary-label">${name}</span><strong class="summary-number">${count}</strong><small>${detail}</small></div><span class="summary-icon ${tone}">${icon(image)}</span></article>`;
}

function overview() {
  const { devices, updatedAt } = state.data;
  const healthy = devices.filter(item => status(item)[0] === 'green').length;
  const attention = devices.filter(item => status(item)[0] !== 'green').length;
  const unknown = devices.filter(item => status(item)[0] === 'unknown').length;
  const silent = devices.filter(item => item.activeScenario?.type === 'SILENT').length;
  const available = source('emulator')?.ok;
  const sites = get('sites').length;
  const sitesLabel = { one: 'площадка', few: 'площадки', many: 'площадок' }[plurals.select(sites)];
  return `${heading('Обзор сети', 'Состояние устройств и текущая телеметрия эмулятора.',
    `<span class="updated">${icon('clock')} Обновлено в ${stamp(updatedAt)}</span><a class="button primary" href="#emulator">${icon('emulator')} Сценарии</a>`)}
    <div class="summary">
      ${summaryItem('Устройств в реестре', source('devices')?.ok || get('devices').length ? get('devices').length : '—', source('sites')?.ok ? `${sites} ${sitesLabel} в каталоге` : 'Список площадок недоступен', 'devices', 'blue')}
      ${summaryItem('В норме', available ? healthy : '—', available ? `из ${devices.length} устройств эмулятора` : 'Эмулятор недоступен', 'check', 'green')}
      ${summaryItem('Требуют внимания', available ? attention : '—', available ? (unknown ? `Ошибок замера: ${unknown}` : 'По сценариям эмулятора') : 'Нет свежих данных', 'alert', 'amber')}
      ${summaryItem('Не отвечают', available ? silent : '—', available ? 'Сценарий SILENT' : 'Нет свежих данных', 'offline', 'red')}
    </div>
    ${sourceMessage('emulator')}
    <div class="overview-grid">
      ${telemetry()}
      ${attentionPanel()}
    </div>
    <section class="panel fleet">
      <div class="panel-head"><div><h2>Устройства эмулятора</h2><p>Последний замер и активный сценарий</p></div><a class="button secondary" href="#devices">Все устройства</a></div>
      ${deviceTable(devices)}
    </section>`;
}

function telemetry() {
  const { devices } = state.data;
  const graph = state.graph;
  const device = byId(devices, graph.deviceId) ?? devices[0];
  if (!device) return `<section class="panel chart-panel"><div class="panel-head"><h2>Телеметрия</h2></div>${empty('Нет устройств для графика')}</section>`;
  const metrics = device.metrics.filter(item => item.kind !== 'string');
  graph.deviceId = device.id;
  graph.metric = metrics.some(item => item.metricType === graph.metric) ? graph.metric : metrics[0]?.metricType;
  const latest = device.readings.find(item => item.metricType === graph.metric);
  return `<section class="panel chart-panel">
    <div class="panel-head chart-head"><div><h2>Телеметрия</h2><p>Замеры из эмулятора</p></div>
      <div class="segmented" aria-label="Период графика">${[5, 15, 60].map(minutes =>
        `<button data-period="${minutes}" aria-pressed="${minutes === graph.minutes}">${minutes === 60 ? '1 ч' : `${minutes} мин`}</button>`
      ).join('')}</div>
    </div>
    <div class="chart-toolbar">
      <div class="chart-selects">
        <select id="chart-device" aria-label="Устройство для графика">
          ${devices.map(item => option(item.id, item.name, graph.deviceId)).join('')}
        </select>
        <select id="chart-metric" aria-label="Метрика для графика" ${metrics.length ? '' : 'disabled'}>
          ${metrics.map(item => option(item.metricType, metricName(item.metricType), graph.metric)).join('') || '<option>Нет числовых метрик</option>'}
        </select>
      </div>
      <span class="chart-latest"><i class="dot blue"></i><strong>${esc(latest ? `${format(latest.value)} ${latest.unit}` : '—')}</strong></span>
    </div>
    <div class="chart-box">
      <canvas id="chart" tabindex="0" aria-label="График телеметрии. Стрелки влево и вправо выбирают замер."></canvas>
      <div id="chart-empty" class="chart-empty" hidden></div>
      <output id="chart-point" class="chart-point" hidden></output>
    </div>
  </section>`;
}

function attentionPanel() {
  const devices = state.data.devices.filter(item => status(item)[0] !== 'green');
  const rank = { red: 0, amber: 1, blue: 2, unknown: 3 };
  devices.sort((a, b) => rank[status(a)[0]] - rank[status(b)[0]]);
  return `<section class="panel attention">
    <div class="panel-head"><div><h2>Состояние эмулятора</h2><p>Активные отклонения</p></div>
    <span class="count">${source('emulator')?.ok ? devices.length : '—'}</span></div>
    ${!source('emulator')?.ok ? empty('Эмулятор недоступен') : devices.length ? `
      <div class="attention-list">${devices.slice(0, 4).map(device => {
        const [tone, label] = status(device);
        const metric = device.activeScenario?.metricType;
        const reading = device.readings.find(item => item.metricType === metric);
        return `<button class="attention-item" data-device="${device.id}">
          <span class="summary-icon ${tone}">${icon(tone === 'red' && device.activeScenario?.type === 'SILENT' ? 'offline' : 'alert')}</span>
          <span class="attention-copy"><strong>${esc(label)}</strong><span class="mono">${esc(device.name)}</span>
          ${reading ? `<small>${esc(metricName(metric))} · ${esc(format(reading.value))} ${esc(reading.unit)}</small>` : ''}
          </span>${icon('chevron')}
        </button>`;
      }).join('')}</div>` : empty('Отклонений нет', 'Все устройства эмулятора работают в норме.')}
    <div class="attention-footer"><a href="#emulator">Управление сценариями</a></div>
  </section>`;
}

function option(value, label, selected) {
  return `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`;
}

function table(columns, rows, emptyLabel = 'Ничего не найдено', className = '') {
  if (!rows.length) return empty(emptyLabel);
  return `<div class="table-wrap"><table class="${className}"><thead><tr>${columns.map(item => `<th scope="col">${item}</th>`).join('')}</tr></thead><tbody>${rows.map(cells =>
    `<tr>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`
  ).join('')}</tbody></table></div>`;
}

function deviceTable(devices, action = 'device') {
  return table(['Устройство', 'Тип', 'Состояние', 'Загрузка CPU', 'Последний замер', '<span class="sr-only">Действие</span>'], devices.map(device => {
    const [tone, label] = status(device);
    const cpu = device.readings.find(item => item.metricType === 'CPU_UTILIZATION')?.value;
    const validCpu = typeof cpu === 'number' && source('emulator')?.ok;
    return [
      `<button class="device-link" data-device="${device.id}"><span class="device-icon">${icon(typeIcons[device.type] ?? 'devices')}</span><span><strong>${esc(device.name)}</strong><small>ID ${device.id} · UDP ${esc(device.snmpPort ?? '—')}</small></span></button>`,
      esc(typeNames[device.type] ?? device.type),
      pill(tone, label),
      validCpu ? `<div class="load"><meter min="0" max="100" value="${Math.min(100, Math.max(cpu, 0))}" aria-label="Загрузка CPU"></meter><span>${format(cpu)}%</span></div>` : '—',
      `<span class="mono">${stamp(device.sampleAt)}</span>`,
      action === 'scenario'
        ? `<button class="button secondary compact" data-scenario="${device.id}">Настроить</button>`
        : `<button class="icon-button row-action" data-device="${device.id}" aria-label="Открыть ${esc(device.name)}">${icon('chevron')}</button>`
    ];
  }), 'Устройства не найдены', 'device-table');
}

function devicesView() {
  return `${heading('Устройства', 'Оборудование в реестре NMS и парк эмулятора.')}
    <section class="panel">
      <div class="panel-head filter-bar">
        <div class="segmented" aria-label="Источник устройств">
          <button data-device-tab="emulated" aria-pressed="${state.deviceTab === 'emulated'}">Эмулятор</button>
          <button data-device-tab="registry" aria-pressed="${state.deviceTab === 'registry'}">Реестр NMS</button>
        </div>
        <div class="filter-tools">
          <label class="search">${icon('search')}<input id="device-search" type="search" placeholder="Найти устройство" value="${esc(state.query)}" aria-label="Поиск устройств"></label>
          ${state.deviceTab === 'emulated' ? `<select id="device-filter" aria-label="Состояние устройств">
            ${Object.entries({ all: 'Все состояния', green: 'В норме', attention: 'С отклонениями', unknown: 'Без замера' }).map(([value, name]) => option(value, name, state.filter)).join('')}
          </select>` : ''}
        </div>
      </div>
      <div id="device-results">${deviceResults()}</div>
    </section>`;
}

function deviceResults() {
  const query = state.query.trim().toLowerCase();
  if (state.deviceTab === 'registry') {
    const filtered = get('devices').filter(item => [item.name, item.ipAddress, item.siteName, item.id].some(value => String(value ?? '').toLowerCase().includes(query)));
    return `${sourceMessage('devices')}${table(['Имя', 'IP-адрес', 'Тип', 'Площадка', 'ID'], filtered.map(item => [
      `<strong>${esc(item.name)}</strong>`, `<span class="mono">${esc(item.ipAddress)}</span>`, esc(item.deviceTypeName), esc(item.siteName ?? '—'), esc(item.id)
    ]), 'Устройства в реестре не найдены')}`;
  }
  const filtered = state.data.devices.filter(item => {
    const tone = status(item)[0];
    const matches = state.filter === 'all' || state.filter === tone || state.filter === 'attention' && !['green', 'unknown'].includes(tone);
    return matches && [item.name, item.id, item.type].some(value => String(value).toLowerCase().includes(query));
  });
  return `${sourceMessage('emulator')}${deviceTable(filtered)}`;
}

function rulesView() {
  const ready = ['threshold-rules', 'metric-types', 'device-types', 'devices'].every(key => source(key)?.ok);
  return `${heading('Пороговые правила', 'Условия мониторинга, сохранённые в NMS Backend.',
    `<button class="button primary" data-rule="new" ${ready && get('device-types').length ? '' : 'disabled'}>${icon('plus')} Новое правило</button>`)}
    <section class="panel">${sourceMessage('threshold-rules')}${table(
      ['Метрика', 'Область действия', 'Условие', 'Окно', 'Важность', 'Состояние', '<span class="sr-only">Действие</span>'],
      get('threshold-rules').map(rule => {
        const metric = byId(get('metric-types'), rule.metricTypeId);
        const type = byId(get('device-types'), rule.deviceTypeId);
        const device = byId(get('devices'), rule.deviceId);
        const severity = { CRITICAL: 'red', WARNING: 'amber', INFO: 'blue' }[rule.severity] ?? 'unknown';
        return [
          `<strong>${esc(metricName(metric?.code) ?? rule.metricTypeName ?? rule.metricTypeId)}</strong>`,
          esc(device?.name ?? (rule.deviceId ? `Устройство #${rule.deviceId}` : type?.name ?? rule.deviceTypeName ?? rule.deviceTypeId)),
          `<span class="mono">${esc(operators[rule.comparator] ?? rule.comparator)} ${esc(format(rule.thresholdValue))} ${esc(metric?.unit)}</span>`,
          `${format(rule.durationSec)} с`, pill(severity, severities[rule.severity] ?? rule.severity),
          pill(rule.enabled ? 'green' : 'unknown', rule.enabled ? 'Включено' : 'Выключено'),
          `<button class="button secondary compact" data-rule="${rule.id}" ${ready ? '' : 'disabled'}>Изменить</button>`
        ];
      }), 'Пороговых правил пока нет'
    )}</section>`;
}

function catalogView() {
  const labels = { sites: 'Площадки', 'device-types': 'Типы устройств', 'metric-types': 'Типы метрик' };
  const views = {
    sites: ['Название', 'Адрес', 'Координаты', 'ID'],
    'device-types': ['Название', 'Код', 'Метрик', 'Описание'],
    'metric-types': ['Название', 'Код', 'Тип значения', 'Единица', 'Интервал опроса']
  };
  const key = state.catalogTab;
  const rows = get(key).map(item => {
    const name = `<strong>${esc(key === 'metric-types' ? (metricName(item.code) === item.code ? item.name : metricName(item.code)) : item.name)}</strong>`;
    if (key === 'sites') return [name, esc(item.address ?? '—'), item.latitude == null || item.longitude == null ? '—' : `${format(item.latitude)}, ${format(item.longitude)}`, esc(item.id)];
    const code = `<span class="mono">${esc(item.code)}</span>`;
    if (key === 'device-types') return [name, code, item.metricTypeIds?.length ?? 0, esc(item.description ?? '—')];
    return [name, code, ({ NUMBER: 'Число', STRING: 'Строка', BOOLEAN: 'Логический' })[item.valueType] ?? esc(item.valueType),
      esc(item.unit || '—'), item.pollIntervalSec == null ? '—' : `${format(item.pollIntervalSec)} с`];
  });
  return `${heading('Справочники', 'Площадки, типы оборудования и интервалы опроса из NMS Backend.')}
    <section class="panel"><div class="panel-head"><div class="segmented" aria-label="Справочник">
    ${Object.entries(labels).map(([id, name]) => `<button data-catalog-tab="${id}" aria-pressed="${key === id}">${name}</button>`).join('')}
    </div></div>${sourceMessage(key)}${table(views[key], rows, 'Справочник пока пуст')}</section>`;
}

function emulatorView() {
  return `${heading('Эмулятор', 'Запускайте рост нагрузки, отказ и восстановление на виртуальных устройствах.')}
    ${sourceMessage('emulator')}<section class="panel">
      <div class="panel-head"><div><h2>Сценарии устройств</h2><p>Для каждого устройства действует один сценарий</p></div></div>
      ${deviceTable(source('emulator')?.ok ? state.data.devices : [], 'scenario')}
    </section>`;
}

async function drawHistory() {
  chartObserver?.disconnect();
  const request = ++chartRequest;
  const previous = $('#chart');
  const graph = { ...state.graph };
  if (!previous) return;
  const focused = document.activeElement === previous;
  const canvas = previous.cloneNode();
  previous.replaceWith(canvas);
  if (focused) canvas.focus();
  const placeholder = $('#chart-empty');
  const output = $('#chart-point');
  placeholder.hidden = output.hidden = true;
  const showEmpty = message => {
    placeholder.textContent = message;
    placeholder.hidden = false;
  };
  if (!graph.metric) return showEmpty('У устройства нет числовых метрик.');
  let series;
  try {
    series = await api(`/api/history/${graph.deviceId}?minutes=${graph.minutes}&metric=${encodeURIComponent(graph.metric)}`);
  } catch {
    if (request === chartRequest) showEmpty('Не удалось загрузить график.');
    return;
  }
  if (request !== chartRequest || !canvas.isConnected) return;
  const device = byId(state.data.devices, graph.deviceId);
  const unit = device.metrics.find(item => item.metricType === graph.metric)?.unit ?? '';
  let selected = -1;
  let chart;

  const redraw = () => {
    chart = paintChart(canvas, series, { unit }, chart?.points[selected]);
    const point = chart.points[selected];
    output.hidden = !point;
    if (point) output.textContent = `${stamp(point[0])} · ${format(point[1])} ${unit}`;
  };

  chartObserver = new ResizeObserver(redraw);
  chartObserver.observe(canvas);
  redraw();
  if (!chart.points.length) showEmpty('За выбранный период нет замеров.');
  canvas.addEventListener('pointermove', event => {
    const { bounds, points } = chart;
    const x = event.clientX - canvas.getBoundingClientRect().left;
    if (!points.length || x < bounds.left || x > bounds.right) return;
    const at = series.start + (series.end - series.start) * (x - bounds.left) / (bounds.right - bounds.left);
    selected = points.reduce((closest, point, index) =>
      Math.abs(point[0] - at) < Math.abs(points[closest][0] - at) ? index : closest, 0);
    redraw();
  });
  const deselect = () => {
    selected = -1;
    redraw();
  };
  canvas.addEventListener('pointerleave', deselect);
  canvas.addEventListener('blur', deselect);
  canvas.addEventListener('keydown', event => {
    if (!chart.points.length || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    selected = Math.max(0, Math.min(chart.points.length - 1, selected + (event.key === 'ArrowRight' ? 1 : -1)));
    redraw();
  });
}

function render() {
  updateChrome();
  if (!state.data) return;
  const pages = { overview, devices: devicesView, rules: rulesView, catalog: catalogView, emulator: emulatorView };
  view.innerHTML = pages[state.route]();
  drawIcons(view);
  void drawHistory();
}

async function load({ automatic = false } = {}) {
  if (loading) return loading;
  const button = $('#refresh');
  button.setAttribute('aria-busy', 'true');
  loading = (async () => {
    try {
      state.data = await api('/api/overview');
      const active = document.activeElement;
      if (automatic && (dialog.open || active?.id === 'chart')) return;
      if (automatic && ['device-search', 'device-filter'].includes(active?.id)) {
        updateChrome();
        refreshDeviceResults();
        return;
      }
      if (automatic && CSS.supports('selector(select:open)') && active?.matches('select:open')) return;
      const controls = 'button, a, select';
      const identify = element => JSON.stringify([element.tagName, element.id, element.className, element.dataset, element.getAttribute('href')]);
      const focus = automatic && view.contains(active) && active.matches(controls) ? identify(active) : null;
      render();
      if (focus) [...view.querySelectorAll(controls)].find(element => identify(element) === focus)?.focus({ preventScroll: true });
    } catch (error) {
      if (!state.data) view.innerHTML = empty('Консоль недоступна', 'Проверьте запуск сервиса и обновите данные.');
      if (!automatic) notify(error.message, true);
    } finally {
      button.removeAttribute('aria-busy');
      loading = null;
    }
  })();
  return loading;
}

function route() {
  const key = location.hash.slice(1);
  if (key === 'content') return;
  state.route = Object.hasOwn(routes, key) ? key : 'overview';
  render();
}

function shellDialog(title, subtitle, contents) {
  dialog.innerHTML = `<div class="dialog-head"><div><h2 id="dialog-title">${esc(title)}</h2><p>${esc(subtitle)}</p></div>
    <button class="icon-button" data-close aria-label="Закрыть">${icon('close')}</button></div>${contents}`;
  if (!dialog.open) dialog.showModal();
  drawIcons(dialog);
}

function showDevice(id) {
  const device = byId(state.data.devices, id);
  if (!device) return;
  const [tone, label] = status(device);
  shellDialog(device.name, `${typeNames[device.type] ?? device.type} · ID ${id} · UDP ${device.snmpPort ?? '—'}`,
    `<div class="dialog-body">
      <div class="detail-head">${pill(tone, label)}<span>Последний замер: <span class="mono">${stamp(device.sampleAt)}</span></span></div>
      ${device.error && device.activeScenario?.type !== 'SILENT' ? `<p class="form-error">${esc(device.error)}</p>` : ''}
      ${table(['Метрика', 'Значение'], device.readings.map(reading => [
        esc(metricName(reading.metricType)), `<strong>${esc(format(reading.value))} ${esc(reading.unit)}</strong>`
      ]), 'Нет доступных показаний')}
    </div><div class="dialog-actions">
      <button class="button secondary" data-scenario="${id}" ${source('emulator')?.ok ? '' : 'disabled'}>Настроить сценарий</button>
      <button class="button primary" data-graph="${id}">${icon('pulse')} На графике</button>
    </div>`);
}

function showScenario(id) {
  const device = byId(state.data.devices, id);
  if (!device) return;
  const metrics = device.metrics.filter(item => item.kind !== 'string');
  const active = device.activeScenario ?? {};
  shellDialog('Сценарий устройства', device.name,
    `<form id="scenario-form" data-id="${id}">
      <div class="dialog-body stack">
        <label>Сценарий<select name="type" aria-label="Сценарий">${Object.entries(scenarios).map(([type, label]) => option(type, type === 'SILENT' ? 'Потеря связи' : label, active.type)).join('')}</select></label>
        <div id="scenario-metric" class="stack" hidden>
          <label>Метрика<select name="metricType">${metrics.map(item => option(item.metricType, metricName(item.metricType), active.metricType)).join('')}</select></label>
          <label>Целевое значение <small id="metric-range"></small><input type="number" step="any" name="targetValue" value="${esc(active.targetValue)}"></label>
          <div id="flap-fields" class="form-columns" hidden>
            <label>Амплитуда<input type="number" min="0" step="any" name="amplitude" value="${esc(active.amplitude)}"></label>
            <label>Период, с<input type="number" min="1" step="1" name="periodSec" value="${esc(active.periodSec)}"></label>
          </div>
        </div>
        <label id="scenario-duration">Длительность, с <small>необязательно</small><input type="number" min="1" step="1" name="durationSec" placeholder="До смены сценария" value="${esc(active.durationSec)}"></label>
        <p class="form-error" role="alert" hidden></p>
      </div>
      <div class="dialog-actions">
        <button type="button" class="button secondary" data-close>Отмена</button>
        <button class="button primary" type="submit">Применить</button>
      </div>
    </form>`);
  const form = $('#scenario-form');
  const update = () => {
    const { type, metricType, targetValue, amplitude, periodSec, durationSec } = form.elements;
    const targeted = ['HIGH_LOAD', 'FAILURE', 'FLAPPING'].includes(type.value);
    const flapping = type.value === 'FLAPPING';
    $('#scenario-metric').hidden = !targeted;
    $('#flap-fields').hidden = !flapping;
    $('#scenario-duration').hidden = type.value === 'NORMAL';
    durationSec.disabled = type.value === 'NORMAL';
    targetValue.disabled = metricType.disabled = !targeted;
    targetValue.required = targeted && type.value !== 'FAILURE';
    amplitude.disabled = periodSec.disabled = !flapping;
    form.querySelector('[type=submit]').disabled = targeted && !metrics.length;
    const spec = metrics.find(item => item.metricType === metricType.value);
    $('#metric-range').textContent = spec?.min != null && spec?.max != null ? `${spec.min}…${spec.max} ${spec.unit ?? ''}` : '';
    targetValue.min = spec?.min ?? '';
    targetValue.max = spec?.max ?? '';
    targetValue.placeholder = type.value === 'FAILURE' ? 'Максимум метрики' : '';
  };
  form.addEventListener('change', update);
  update();
}

function showRule(id) {
  const rule = id === 'new' ? null : byId(get('threshold-rules'), id);
  if (id !== 'new' && !rule) return;
  const types = get('device-types');
  shellDialog(rule ? 'Изменить правило' : 'Новое правило', 'Порог и область его применения',
    `<form id="rule-form" data-id="${id}">
      <div class="dialog-body stack">
        <label>Тип устройства<select name="deviceTypeId" required>${types.map(item => option(item.id, item.name, rule?.deviceTypeId)).join('')}</select></label>
        <label>Устройство<select name="deviceId"></select></label>
        <label>Метрика<select name="metricTypeId" required></select></label>
        <div class="form-columns">
          <label>Оператор<select name="comparator">${Object.entries(operators).map(([code, label]) => option(code, label, rule?.comparator)).join('')}</select></label>
          <label>Значение<input name="thresholdValue" type="number" step="any" value="${esc(rule?.thresholdValue)}" required></label>
        </div>
        <div class="form-columns">
          <label>Окно, с<input name="durationSec" type="number" min="0" step="1" value="${esc(rule?.durationSec ?? 60)}" required></label>
          <label>Важность<select name="severity">${Object.entries(severities).map(([code, label]) => option(code, label, rule?.severity ?? 'WARNING')).join('')}</select></label>
        </div>
        <label class="checkbox"><input type="checkbox" name="enabled" ${rule?.enabled ?? true ? 'checked' : ''}> Правило включено</label>
        <p class="form-error" role="alert" hidden></p>
      </div>
      <div class="dialog-actions">${rule ? `<button type="button" class="button danger" data-delete="${rule.id}">Удалить</button>` : ''}
        <button type="button" class="button secondary" data-close>Отмена</button>
        <button type="submit" class="button primary">Сохранить</button>
      </div>
    </form>`);

  const form = $('#rule-form');
  const update = (selectedMetric, selectedDevice) => {
    const { deviceTypeId, metricTypeId, deviceId } = form.elements;
    const type = byId(types, deviceTypeId.value);
    const metrics = get('metric-types').filter(item => type?.metricTypeIds?.includes(item.id)
      && (item.valueType === 'NUMBER' || item.id === rule?.metricTypeId));
    metricTypeId.innerHTML = metrics.map(item => option(item.id, metricName(item.code), selectedMetric)).join('') || '<option value="">У типа нет числовых метрик</option>';
    deviceId.innerHTML = option('', 'Все устройства этого типа', selectedDevice) +
      get('devices').filter(item => item.deviceTypeId === type?.id).map(item => option(item.id, item.name, selectedDevice)).join('');
    form.querySelector('[type=submit]').disabled = !metrics.length;
  };
  form.elements.deviceTypeId.addEventListener('change', () => update());
  update(rule?.metricTypeId, rule?.deviceId);
}

async function save(form, path, method, fields, message) {
  const error = form.querySelector('.form-error');
  error.hidden = true;
  const enabled = [...form.querySelectorAll('button, input, select')].filter(element => !element.disabled);
  for (const element of enabled) element.disabled = true;
  dialog.querySelector('.dialog-head [data-close]').disabled = true;
  dialog.dataset.busy = 'true';
  try {
    await api(path, method, fields);
    await load();
    dialog.close();
    notify(message);
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
  } finally {
    for (const element of enabled) element.disabled = false;
    dialog.querySelector('.dialog-head [data-close]').disabled = false;
    delete dialog.dataset.busy;
  }
}

dialog.addEventListener('cancel', event => {
  if (dialog.dataset.busy) event.preventDefault();
});
dialog.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  const fields = Object.fromEntries(new FormData(form));
  const id = form.dataset.id;
  if (form.id === 'scenario-form') {
    for (const key of ['targetValue', 'amplitude', 'periodSec', 'durationSec']) {
      if (fields[key]) fields[key] = Number(fields[key]);
      else delete fields[key];
    }
    const reset = fields.type === 'NORMAL';
    void save(form, `/api/scenarios/${id}`, reset ? 'DELETE' : 'POST', reset ? undefined : fields, 'Сценарий применён.');
  } else if (form.id === 'rule-form') {
    for (const key of ['deviceTypeId', 'metricTypeId', 'thresholdValue', 'durationSec']) fields[key] = Number(fields[key]);
    fields.deviceId = fields.deviceId ? Number(fields.deviceId) : null;
    fields.enabled = form.elements.enabled.checked;
    void save(form, id === 'new' ? '/api/rules' : `/api/rules/${id}`, id === 'new' ? 'POST' : 'PUT', fields, 'Правило сохранено.');
  }
});

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  const { period, deviceTab, catalogTab, device, scenario, graph, rule, delete: remove } = button.dataset;
  if (button.id === 'refresh') void load();
  if (period) {
    state.graph.minutes = Number(period);
    for (const item of view.querySelectorAll('[data-period]')) item.setAttribute('aria-pressed', item === button);
    void drawHistory();
  }
  if (deviceTab) {
    state.deviceTab = deviceTab;
    state.query = '';
    render();
    view.querySelector(`[data-device-tab="${deviceTab}"]`).focus();
  }
  if (catalogTab) {
    state.catalogTab = catalogTab;
    render();
    view.querySelector(`[data-catalog-tab="${catalogTab}"]`).focus();
  }
  if (device) showDevice(Number(device));
  if (scenario) showScenario(Number(scenario));
  if ('close' in button.dataset) dialog.close();
  if (graph) {
    state.graph.deviceId = Number(graph);
    state.graph.metric = null;
    dialog.close();
    if (state.route === 'overview') render();
    else location.hash = 'overview';
    requestAnimationFrame(() => $('#chart-device')?.focus());
  }
  if (rule) showRule(rule);
  if (remove) {
    if (button.dataset.confirmed) {
      void save(dialog.querySelector('form'), `/api/rules/${remove}`, 'DELETE', undefined, 'Правило удалено.');
    } else {
      button.dataset.confirmed = 'true';
      button.textContent = 'Подтвердить удаление';
    }
  }
});

function refreshDeviceResults() {
  const results = $('#device-results');
  results.innerHTML = deviceResults();
  drawIcons(results);
}

view.addEventListener('input', event => {
  if (event.target.id !== 'device-search') return;
  state.query = event.target.value;
  refreshDeviceResults();
});

view.addEventListener('change', event => {
  const { id, value } = event.target;
  if (id === 'device-filter') {
    state.filter = value;
    refreshDeviceResults();
  }
  if (['chart-device', 'chart-metric'].includes(id)) {
    if (id === 'chart-device') state.graph.deviceId = Number(value);
    else state.graph.metric = value;
    $('.chart-panel').outerHTML = telemetry();
    drawIcons(view);
    $(`#${id}`).focus();
    void drawHistory();
  }
});

window.addEventListener('hashchange', route);
route();
void load();
setInterval(() => { if (!document.hidden) void load({ automatic: true }); }, 8_000);

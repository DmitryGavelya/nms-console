import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { demoCatalog, demoDevices, demoReadings, demoRule } from './demo.mjs';

const demo = process.env.NMS_MODE === 'demo';
const backend = process.env.NMS_BACKEND_URL ?? 'http://localhost:8080';
const emulator = process.env.DEVICE_EMULATOR_URL ?? 'http://localhost:8085';
const poller = process.env.NMS_POLLER_URL ?? 'http://localhost:8082';
const step = 5_000;
const maxAge = 60 * 60_000;
const catalogKeys = ['devices', 'sites', 'device-types', 'metric-types', 'threshold-rules'];
const snapshots = new Map();
const catalog = {};
const sources = {};
let devices = [];
let updatedAt = null;
let pendingRefresh;

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function upstream(base, path, options = {}) {
  let response;
  try {
    response = await fetch(new URL(path, base), {
      ...options, redirect: 'error', signal: AbortSignal.timeout(2200)
    });
  } catch {
    throw new ApiError(502, 'Нет ответа от сервиса.');
  }

  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, data?.detail ?? data?.message ?? `HTTP ${response.status}`);
  if (data === null) throw new ApiError(502, 'Сервис вернул ответ в неизвестном формате.');
  return data;
}

async function list(base, path) {
  const data = await upstream(base, path);
  if (!Array.isArray(data)) throw new ApiError(502, 'Ожидался список.');
  return data;
}

async function readSource(key, read, save) {
  try {
    save(await read());
    sources[key] = { ok: true };
  } catch (error) {
    sources[key] = { ok: false, message: error.message };
  }
}

function remember(id, readings, at) {
  const entries = snapshots.get(id) ?? [];
  entries.push({ at, readings });
  while (entries[0]?.at < at - maxAge) entries.shift();
  snapshots.set(id, entries);
}

async function sampleEmulator(at) {
  const items = demo ? demoDevices : await list(emulator, '/api/emulator/devices');
  const sampled = [];
  for (let offset = 0; offset < items.length; offset += 16) {
    const batch = await Promise.all(items.slice(offset, offset + 16).map(async item => {
      const { community, ...device } = item;
      let readings = null;
      let error = null;
      try {
        readings = demo ? demoReadings(item, at) : await list(emulator, `/api/emulator/devices/${device.id}/metrics`);
      } catch (failure) {
        error = failure.message;
      }
      remember(device.id, readings, at);
      return {
        ...device, activeScenario: item.activeScenario,
        readings: readings ?? [], sampleAt: readings ? at : null, error
      };
    }));
    sampled.push(...batch);
  }
  const knownIds = new Set(sampled.map(item => item.id));
  for (const id of snapshots.keys()) {
    if (!knownIds.has(id)) snapshots.delete(id);
  }
  return sampled;
}

function refresh() {
  pendingRefresh ??= cycle().finally(() => { pendingRefresh = null; });
  return pendingRefresh;
}

async function cycle() {
  const at = Date.now();
  await Promise.all([
    ...catalogKeys.map(key => readSource(key, () => demo ? demoCatalog[key] : list(backend, `/api/${key}`),
      items => { catalog[key] = items; })),
    readSource('emulator', () => sampleEmulator(at), items => { devices = items; }),
    readSource('poller', async () => {
      if (demo) return;
      const health = await upstream(poller, '/actuator/health');
      if (health.status !== 'UP') throw new Error(`Actuator: ${health.status ?? '—'}`);
    }, () => {})
  ]);
  updatedAt = Date.now();
}

async function track() {
  await refresh();
  setTimeout(track, step).unref();
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(data === null ? undefined : JSON.stringify(data));
}

async function body(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw new ApiError(415, 'Ожидался JSON.');
  }
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 16_384) throw new ApiError(413, 'Слишком большой запрос.');
  }
  try {
    const fields = JSON.parse(raw);
    if (!fields || Array.isArray(fields) || typeof fields !== 'object') throw new Error();
    return fields;
  } catch {
    throw new ApiError(400, 'Некорректный JSON.');
  }
}

function applyDemoScenario(id, fields) {
  const device = demoDevices.find(item => item.id === id);
  if (!device) throw new ApiError(404, 'Устройство не найдено.');
  const simple = ['NORMAL', 'RECOVERY', 'SILENT'];
  const targeted = ['HIGH_LOAD', 'FAILURE', 'FLAPPING'];
  if (!simple.includes(fields.type) && !targeted.includes(fields.type)) {
    throw new ApiError(400, 'Выберите сценарий.');
  }
  if (targeted.includes(fields.type)) {
    const metric = device.metrics.find(item => item.metricType === fields.metricType);
    if (!metric) throw new ApiError(400, 'Выберите числовую метрику.');
    const target = fields.targetValue ?? (fields.type === 'FAILURE' ? metric.max : NaN);
    if (!Number.isFinite(target) || target < metric.min || target > metric.max) {
      throw new ApiError(400, 'Целевое значение вне диапазона метрики.');
    }
  }
  device.activeScenario = { ...fields, startedAt: new Date() };
  return device.activeScenario;
}

const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/graphics.js': ['graphics.js', 'text/javascript; charset=utf-8']
};
const assets = new Map(await Promise.all(Object.entries(files).map(async ([path, [file, type]]) => [
  path, { type, data: await readFile(new URL(`./public/${file}`, import.meta.url)) }
])));

const server = http.createServer(async (request, response) => {
  const { pathname, searchParams } = new URL(request.url, 'http://console.local');
  const method = request.method;
  try {
    const asset = assets.get(pathname);
    if (asset && method === 'GET') {
      response.writeHead(200, {
        'Content-Type': asset.type,
        'Content-Security-Policy': "default-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff'
      });
      return response.end(asset.data);
    }

    if (pathname === '/api/overview' && method === 'GET') {
      return json(response, 200, { mode: demo ? 'demo' : 'live', catalog, devices, sources, updatedAt });
    }

    const historyPath = pathname.match(/^\/api\/history\/(\d+)$/);
    if (historyPath && method === 'GET') {
      const minutes = Number(searchParams.get('minutes') ?? 15);
      const metric = searchParams.get('metric');
      if (!metric || ![5, 15, 60].includes(minutes)) throw new ApiError(400, 'Выберите метрику и период.');
      const end = Date.now();
      const start = end - minutes * 60_000;
      const entries = snapshots.get(Number(historyPath[1])) ?? [];
      const points = entries.filter(entry => entry.at >= start).map(entry => {
        const value = entry.readings?.find(item => item.metricType === metric)?.value;
        return [entry.at, typeof value === 'number' ? value : null];
      });
      return json(response, 200, { start, end, points });
    }

    const scenarioPath = pathname.match(/^\/api\/scenarios\/(\d+)$/);
    const rulesPath = pathname.match(/^\/api\/rules(?:\/(\d+))?$/);
    const ruleMutation = rulesPath && (rulesPath[1] ? ['PUT', 'DELETE'].includes(method) : method === 'POST');
    if ((scenarioPath && ['POST', 'DELETE'].includes(method)) || ruleMutation) {
      const origin = request.headers.origin;
      if (origin && new URL(origin).host !== request.headers.host) throw new ApiError(403, 'Запрос с другого сайта.');
      const fields = method === 'DELETE' ? null : await body(request);
      let result;
      if (scenarioPath) {
        const id = Number(scenarioPath[1]);
        result = demo ? applyDemoScenario(id, fields ?? { type: 'NORMAL' })
          : await upstream(emulator, `/api/emulator/devices/${id}/scenarios`, mutation(method, fields));
      } else {
        const suffix = rulesPath[1] ? `/${rulesPath[1]}` : '';
        result = demo ? demoRule(method, Number(rulesPath[1]), fields)
          : await upstream(backend, `/api/threshold-rules${suffix}`, mutation(method, fields));
        if (demo && !result) throw new ApiError(404, 'Правило не найдено.');
      }
      // A refresh already in flight may contain data from before the change.
      if (pendingRefresh) await pendingRefresh;
      await refresh();
      return json(response, 200, result ?? {});
    }

    return json(response, 404, { message: 'Страница не найдена.' });
  } catch (error) {
    if (!(error instanceof ApiError)) console.error(error);
    return json(response, error.status ?? 500, { message: error.status ? error.message : 'Ошибка консоли.' });
  }
});

function mutation(method, fields) {
  if (fields === null) return { method };
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields) };
}

if (demo) {
  const now = Date.now();
  for (const device of demoDevices) {
    for (let at = now - maxAge; at < now; at += step) remember(device.id, demoReadings(device, at), at);
  }
}

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 8090);
await refresh();
server.listen(port, host, () => console.log(`Mini NMS · http://${host}:${server.address().port} · ${demo ? 'demo' : 'live'}`));
setTimeout(track, step).unref();

const percent = (metricType) => [metricType, '%', 0, 100];
const common = [percent('CPU_UTILIZATION'), percent('MEMORY_UTILIZATION')];
const temperatureMetric = ['TEMPERATURE', '°C', 15, 80];
const profile = {
  ROUTER: [...common, temperatureMetric, percent('IF_IN_UTILIZATION'), percent('IF_OUT_UTILIZATION')],
  OLT: [...common, percent('PON_UTILIZATION'), ['ONT_COUNT', 'шт.', 0, 1024]],
  BTS: [...common, temperatureMetric, ['RF_POWER', 'dBm', -60, -20], ['ACTIVE_CALLS', 'шт.', 0, 5000]]
};
const names = { ROUTER: 'Маршрутизатор', OLT: 'Терминал OLT', BTS: 'Базовая станция' };
const start = Date.now();

const sites = ['Москва · DC1', 'Санкт-Петербург · DC2', 'Калининград · DC3'].map((name, i) => ({
  id: i + 1, name
}));

const emulator = [
  [101, 'msk-core-rtr-01', 'ROUTER', 1, 'NORMAL'],
  [102, 'msk-core-rtr-02', 'ROUTER', 1, 'HIGH_LOAD'],
  [201, 'spb-olt-01', 'OLT', 2, 'NORMAL'],
  [202, 'spb-olt-02', 'OLT', 2, 'NORMAL'],
  [301, 'kln-bts-01', 'BTS', 3, 'SILENT'],
  [302, 'kln-bts-02', 'BTS', 3, 'NORMAL']
].map(([id, name, type, siteId, scenario], i) => ({
  id, name, type, siteId, snmpPort: 1161 + i,
  activeScenario: {
    type: scenario, startedAt: new Date(start - (scenario === 'SILENT' ? 210 : 120) * 1000),
    ...(scenario === 'HIGH_LOAD' ? { metricType: 'CPU_UTILIZATION', targetValue: 95 } : {})
  },
  metrics: profile[type].map(([metricType, unit, min, max]) => ({ metricType, unit, min, max, kind: 'numeric' }))
}));

const devices = emulator.map((device, i) => ({
  id: i + 1, name: device.name, deviceTypeId: device.siteId, deviceTypeName: names[device.type],
  siteId: device.siteId, siteName: sites[device.siteId - 1].name, ipAddress: `10.${device.siteId}.0.${11 + i % 2}`
}));

const definitions = new Map(Object.values(profile).flat().map(spec => [spec[0], spec[1]]));
const metricTypes = [...definitions].map(([code, unit], i) => ({
  id: i + 1, code, name: code, unit, valueType: 'NUMBER', pollIntervalSec: 30
}));
const deviceTypes = Object.keys(names).map((code, i) => ({
  id: i + 1, code, name: names[code],
  metricTypeIds: metricTypes.filter(metric => profile[code].some(spec => spec[0] === metric.code)).map(metric => metric.id)
}));
const rules = [
  [1, 'CPU_UTILIZATION', 'GT', 80, 60, 'WARNING'],
  [1, 'TEMPERATURE', 'GT', 70, 60, 'CRITICAL'],
  [2, 'PON_UTILIZATION', 'GT', 90, 60, 'CRITICAL'],
  [3, 'RF_POWER', 'LT', -45, 60, 'WARNING']
].map(([deviceTypeId, code, comparator, thresholdValue, durationSec, severity], i) => ({
  id: i + 1, deviceTypeId, metricTypeId: metricTypes.find(metric => metric.code === code).id,
  deviceId: null, comparator, thresholdValue, durationSec, severity, enabled: true
}));
let nextRule = rules.length + 1;

export const demoCatalog = { devices, sites, 'metric-types': metricTypes, 'device-types': deviceTypes, 'threshold-rules': rules };
export const demoDevices = emulator;

export function demoReadings(device, at) {
  const scenario = device.activeScenario;
  const elapsed = (at - Number(new Date(scenario.startedAt))) / 1000;
  if (elapsed >= (scenario.durationSec ?? Infinity) || (scenario.type === 'RECOVERY' && elapsed >= 15)) {
    device.activeScenario = { type: 'NORMAL', startedAt: new Date(at) };
  }
  if (device.activeScenario.type === 'SILENT' && elapsed >= 0) return null;
  return device.metrics.map(({ metricType, unit, min, max }, i) => {
    const t = at / 1000;
    const wave = Math.sin(t / 13 + i) * 0.051 + Math.cos(t / 4.7 + device.id) * 0.024
      + Math.sin(t / 2.4) * 0.012 + Math.cos(t / 63) * 0.065;
    let value = min + (max - min) * (0.32 + (i % 3) * 0.085 + wave);
    if (device.activeScenario.metricType === metricType && elapsed >= 0) {
      const current = device.activeScenario;
      const target = current.targetValue ?? max;
      if (current.type === 'FAILURE') value = target;
      if (current.type === 'HIGH_LOAD') value += (target - value) * Math.min(elapsed / 90, 0.94);
      if (current.type === 'FLAPPING') {
        value = target + (current.amplitude ?? (max - min) / 8) * Math.sin(elapsed / (current.periodSec ?? 60) * 2 * Math.PI);
      }
    }
    return { metricType, value: Math.round(Math.max(min, Math.min(max, value)) * 10) / 10, unit, timestamp: new Date(at) };
  });
}

export function demoRule(method, id, fields) {
  const index = rules.findIndex(item => item.id === id);
  if (method !== 'POST' && index < 0) return null;
  if (method === 'DELETE') return rules.splice(index, 1)[0];
  const rule = { ...fields, id: method === 'POST' ? nextRule++ : id };
  if (method === 'POST') rules.push(rule);
  else rules[index] = rule;
  return rule;
}

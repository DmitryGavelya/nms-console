const paths = {
  brand: 'M6 17V7l6 4 6-4v10 M6 7l6-3 6 3 M6 17l6 3 6-3 M12 11v9',
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  devices: 'M3 5h18v6H3z M3 14h18v6H3z M6 8h1 M6 17h1 M16 8h2 M16 17h2',
  rules: 'M4 6h16 M4 12h16 M4 18h16 M8 4v4 M15 10v4 M10 16v4',
  emulator: 'M9 3h6 M10 3v7l-6 8a2 2 0 0 0 2 3h12a2 2 0 0 0 2-3l-6-8V3 M7 15h10',
  catalog: 'M5 4h15v16H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M7 4v16 M10 8h6 M10 12h5',
  workspace: 'M4 6h16v13H4z M8 6V3h8v3 M4 11h16',
  refresh: 'M20 5v5h-5 M20 10a8 8 0 1 0-1 7',
  check: 'M20 11v1a8 8 0 1 1-4-7 M8 11l3 3 8-8',
  alert: 'M10 4 3 18a1 1 0 0 0 1 2h16a1 1 0 0 0 1-2L14 4a2 2 0 0 0-4 0z M12 9v4 M12 16h.01',
  offline: 'M4 8a12 12 0 0 1 3-2 M10 5a12 12 0 0 1 10 3 M6 12a9 9 0 0 1 4-2 M14 10a9 9 0 0 1 4 2 M9 16a5 5 0 0 1 6 0 M12 20h.01 M3 3l18 18',
  search: 'M15 15l5 5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
  chevron: 'M9 6l6 6-6 6',
  down: 'M7 10l5 5 5-5',
  pulse: 'M2 12h5l3-7 4 14 3-7h5',
  router: 'M3 11h18v8H3z M6 15h1 M10 15h1 M17 11V5 M15 6l2-2 2 2',
  olt: 'M4 5h16v14H4z M7 9h10 M7 14h1 M11 14h1 M15 14h1',
  bts: 'M7 21l5-14 5 14 M9 17h6 M8 3a6 6 0 0 0 0 8 M16 3a6 6 0 0 1 0 8 M12 6h.01',
  clock: 'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0 M12 7v5l3 2',
  plus: 'M12 5v14 M5 12h14',
  close: 'M6 6l12 12 M18 6 6 18'
};

export const icon = (name, className = '') => `<span class="icon ${className}" data-icon="${name}" aria-hidden="true"></span>`;

export function drawIcons(root = document) {
  for (const element of root.querySelectorAll('[data-icon]:not(:has(canvas))')) {
    const path = paths[element.dataset.icon];
    if (!path) continue;
    const canvas = document.createElement('canvas');
    const size = element.dataset.icon === 'brand' ? 26 : 20;
    canvas.width = canvas.height = size * 2;
    canvas.style.width = canvas.style.height = `${size}px`;
    canvas.setAttribute('aria-hidden', 'true');
    const ctx = canvas.getContext('2d');
    ctx.scale(size / 12, size / 12);
    ctx.strokeStyle = getComputedStyle(element).color;
    ctx.lineWidth = element.dataset.icon === 'brand' ? 1.85 : 1.7;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.stroke(new Path2D(path));
    element.append(canvas);
  }
}

export function paintChart(canvas, series, options, selected) {
  const { width, height } = canvas.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  const bounds = { top: 9, left: 44, right: width - 18, bottom: height - 31 };
  const labels = width < 440 ? 3 : 6;
  const points = series.points.filter(([, value]) => Number.isFinite(value));
  let min = options.unit === '%' ? 0 : Math.min(...points.map(point => point[1]));
  let max = options.unit === '%' ? 100 : Math.max(...points.map(point => point[1]));
  if (min === max || !points.length) {
    const center = points[0]?.[1] ?? 0;
    min = Math.min(0, center - 2);
    max = Math.max(0, center + 2);
  }
  ctx.font = '12px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  const positionX = at => bounds.left + (at - series.start) / (series.end - series.start) * (bounds.right - bounds.left);
  const positionY = value => bounds.bottom - (value - min) / (max - min) * (bounds.bottom - bounds.top);
  const time = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
  for (let i = 0; i <= 4; i++) {
    const value = min + (max - min) * i / 4;
    const y = positionY(value);
    ctx.strokeStyle = '#e8edf4';
    ctx.beginPath();
    ctx.moveTo(bounds.left, y);
    ctx.lineTo(bounds.right, y);
    ctx.stroke();
    ctx.fillStyle = '#52637a';
    ctx.fillText(`${Number(value.toPrecision(4))}${options.unit === '%' ? '%' : ''}`, bounds.left - 10, y);
  }
  for (let i = 0; i <= labels; i++) {
    const at = series.start + (series.end - series.start) * i / labels;
    ctx.textAlign = i === labels ? 'right' : 'center';
    ctx.fillText(time.format(at), positionX(at), height - 11);
  }

  const segments = [];
  let active = [];
  for (const [at, value] of series.points) {
    if (value === null || (active.length && at - active.at(-1)[0] > 16_000)) {
      if (active.length) segments.push(active);
      active = [];
    }
    if (value !== null) active.push([at, value]);
  }
  if (active.length) segments.push(active);

  const fill = ctx.createLinearGradient(0, bounds.top, 0, bounds.bottom);
  fill.addColorStop(0, 'rgba(63, 107, 243, .23)');
  fill.addColorStop(1, 'rgba(63, 107, 243, .015)');
  for (const segment of segments) {
    const coords = segment.map(([at, value]) => [positionX(at), positionY(value)]);
    ctx.beginPath();
    for (const [x, y] of coords) ctx.lineTo(x, y);
    ctx.strokeStyle = '#2c5de5';
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.stroke();
    if (coords.length === 1) {
      ctx.fillStyle = '#2c5de5';
      ctx.beginPath();
      ctx.arc(...coords[0], 3, 0, 2 * Math.PI);
      ctx.fill();
    } else {
      ctx.lineTo(coords.at(-1)[0], bounds.bottom);
      ctx.lineTo(coords[0][0], bounds.bottom);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    }
  }

  if (selected) {
    const x = positionX(selected[0]);
    const y = positionY(selected[1]);
    ctx.strokeStyle = '#93aaff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, bounds.top);
    ctx.lineTo(x, bounds.bottom);
    ctx.stroke();
    ctx.fillStyle = '#2c5de5';
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, 2 * Math.PI);
    ctx.fill();
  }
  return { bounds, points };
}

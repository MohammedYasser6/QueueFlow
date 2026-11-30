// Writes the report charts (docs/charts/*.svg) from the measured result files in qa/results/.
// Run: npm run report:charts
// Every bar and point comes from a CSV written by a QA script; nothing is typed in by hand. The only
// non-measured chart (the retry schedules) is calculated from the two schedules and says so in its title.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const RESULTS = path.resolve(import.meta.dirname, 'results');
const CHARTS = path.resolve(import.meta.dirname, '..', 'docs', 'charts');

// Validated categorical slots 1-3 (light surface), text and axis tokens.
const SERIES = ['#2a78d6', '#eb6834', '#1baf7a'];
const SURFACE = '#fcfcfb';
const TEXT = '#0b0b0b';
const TEXT_SECONDARY = '#52514e';
const MUTED = '#898781';
const AXIS = '#c3c2b7';
const GRID = '#ebeae6';
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

// ---------- reading result files ----------

function readCsv(file: string): string[][] {
  return readFileSync(path.join(RESULTS, file), 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((cell) => cell.replace(/^"|"$/g, '').replace(/""/g, '"')));
}

// Newest file whose name is <tag>-<timestamp><suffix>, e.g. qa02-2026-11-29T23-31-38.csv
function newestFile(tag: string, suffix: string): string {
  const pattern = new RegExp(`^${tag}-\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}${suffix.replace('.', '\\.')}$`);
  const matches = readdirSync(RESULTS).filter((f) => pattern.test(f)).sort();
  if (matches.length === 0) throw new Error(`no result file for ${tag}*${suffix} in qa/results`);
  return matches[matches.length - 1];
}

// The "measured" column of a summary CSV row whose metric starts with the given text.
function measured(file: string, metricStart: string): string {
  const row = readCsv(file).find((r) => r[0].startsWith(metricStart));
  if (!row) throw new Error(`metric "${metricStart}" not found in ${file}`);
  return row[2];
}

const firstNumber = (text: string) => Number(text.match(/-?\d+(\.\d+)?/)![0]);
const allNumbers = (text: string) => (text.match(/\d+(\.\d+)?/g) ?? []).map(Number);

// ---------- small SVG helpers ----------

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function text(x: number, y: number, content: string, options: { size?: number; color?: string; anchor?: string; weight?: number } = {}) {
  return `<text x="${x}" y="${y}" font-size="${options.size ?? 12}" fill="${options.color ?? TEXT_SECONDARY}" text-anchor="${options.anchor ?? 'start'}"${options.weight ? ` font-weight="${options.weight}"` : ''}>${escape(content)}</text>`;
}

function svgDocument(width: number, height: number, title: string, subtitle: string, body: string[]): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family='${FONT}' role="img" aria-label="${escape(title)}">`,
    `<title>${escape(title)}</title>`,
    `<rect width="${width}" height="${height}" fill="${SURFACE}"/>`,
    text(24, 32, title, { size: 16, color: TEXT, weight: 600 }),
    text(24, 52, subtitle, { size: 12, color: TEXT_SECONDARY }),
    ...body,
    '</svg>',
  ].join('\n');
}

// Bar with 4px rounded top, flat on the baseline.
function bar(x: number, yTop: number, width: number, baseline: number, color: string): string {
  const height = baseline - yTop;
  if (height <= 0) return '';
  const r = Math.min(4, height, width / 2);
  return `<path d="M${x},${baseline} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + width - r} Q${x + width},${yTop} ${x + width},${yTop + r} V${baseline} Z" fill="${color}"/>`;
}

function legend(x: number, y: number, items: Array<{ label: string; color: string; dashed?: boolean }>): string[] {
  const parts: string[] = [];
  let cursor = x;
  for (const item of items) {
    parts.push(
      item.dashed
        ? `<line x1="${cursor}" y1="${y - 4}" x2="${cursor + 16}" y2="${y - 4}" stroke="${item.color}" stroke-width="2" stroke-dasharray="4 3"/>`
        : `<rect x="${cursor}" y="${y - 10}" width="12" height="12" rx="2" fill="${item.color}"/>`,
    );
    parts.push(text(cursor + 20, y, item.label, { color: TEXT_SECONDARY }));
    cursor += 28 + item.label.length * 6.6;
  }
  return parts;
}

function niceMax(value: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(value, 1)));
  return [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((v) => v >= value)!;
}

function gridAndYAxis(left: number, right: number, top: number, baseline: number, maxValue: number, unit: string): string[] {
  const parts: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const value = (maxValue / 4) * i;
    const y = baseline - ((baseline - top) * i) / 4;
    parts.push(`<line x1="${left}" y1="${y}" x2="${right}" y2="${y}" stroke="${i === 0 ? AXIS : GRID}" stroke-width="1"/>`);
    parts.push(text(left - 8, y + 4, `${Number.isInteger(value) ? value : value.toFixed(1)}${unit}`, { size: 11, color: MUTED, anchor: 'end' }));
  }
  return parts;
}

// ---------- chart 1: QA-02 violations, normal vs unsafe ----------

function chartQa02(): string {
  const runs = [
    { label: 'Normal (all tactics on)', file: newestFile('qa02', '.csv') },
    { label: 'Unsafe: naive code, indexes kept', file: newestFile('qa02-unsafe', '.csv') },
    { label: 'Unsafe: naive code, indexes dropped', file: newestFile('qa02-unsafe-no-indexes', '.csv') },
  ];
  const metrics = [
    { label: 'Double assignments', start: 'A: double assignments' },
    { label: 'Duplicate active tickets', start: 'B: duplicate active tickets' },
    { label: 'Invalid committed transitions', start: 'C: invalid committed transitions' },
  ];
  const values = metrics.map((m) => runs.map((r) => firstNumber(measured(r.file, m.start))));
  const [width, height, left, right, top, baseline] = [760, 420, 70, 736, 100, 350];
  const maxValue = niceMax(Math.max(...values.flat()));
  const body = [...legend(left, 80, runs.map((r, i) => ({ label: r.label, color: SERIES[i] }))), ...gridAndYAxis(left, right, top, baseline, maxValue, '')];
  const groupWidth = (right - left) / metrics.length;
  const barWidth = 44;
  metrics.forEach((metric, g) => {
    const groupStart = left + g * groupWidth + (groupWidth - (barWidth * 3 + 4)) / 2;
    values[g].forEach((value, s) => {
      const x = groupStart + s * (barWidth + 2);
      const yTop = baseline - ((baseline - top) * value) / maxValue;
      body.push(bar(x, yTop, barWidth, baseline, SERIES[s]));
      body.push(text(x + barWidth / 2, Math.min(yTop, baseline) - 6, String(value), { size: 12, color: TEXT, anchor: 'middle', weight: 600 }));
    });
    body.push(text(left + g * groupWidth + groupWidth / 2, baseline + 22, metric.label, { size: 12, color: TEXT_SECONDARY, anchor: 'middle' }));
  });
  body.push(text(left, baseline + 50, 'Per 1,000 attempts each (100 bursts of 10 for joins). Target for every bar: 0.', { size: 11, color: MUTED }));
  return svgDocument(width, height, 'QA-02: violations with and without the consistency tactics', 'npm run qa:02 (normal, --unsafe, --unsafe --no-indexes), measured', body);
}

// ---------- chart 2: QA-04 crash recovery per trial ----------

function chartQa04Recovery(): string {
  const series = [
    { label: 'Isolated crashes (15 s apart)', file: newestFile('qa04-partB', '-crash-trials.csv') },
    { label: 'Crash loop (back to back)', file: newestFile('qa04', '-crash-trials.csv') },
  ].map((s) => ({ ...s, points: readCsv(s.file).slice(1).map((row) => Number(row[3]) / 1000) }));
  const [width, height, left, right, top, baseline] = [760, 400, 70, 700, 100, 340];
  const targetS = 60;
  const maxValue = 80; // 20 s grid steps, room above the 60 s target line
  const trials = Math.max(...series.map((s) => s.points.length));
  const xOf = (i: number) => left + 20 + ((right - left - 40) * i) / (trials - 1);
  const yOf = (v: number) => baseline - ((baseline - top) * v) / maxValue;
  const body = [
    ...legend(left, 80, [...series.map((s, i) => ({ label: s.label, color: SERIES[i] })), { label: '60 s target', color: TEXT_SECONDARY, dashed: true }]),
    ...gridAndYAxis(left, right, top, baseline, maxValue, ' s'),
    `<line x1="${left}" y1="${yOf(targetS)}" x2="${right}" y2="${yOf(targetS)}" stroke="${TEXT_SECONDARY}" stroke-width="1.5" stroke-dasharray="6 4"/>`,
  ];
  for (let i = 0; i < trials; i++) body.push(text(xOf(i), baseline + 20, String(i + 1), { size: 11, color: MUTED, anchor: 'middle' }));
  body.push(text((left + right) / 2, baseline + 42, 'Crash trial', { size: 12, anchor: 'middle' }));
  series.forEach((s, index) => {
    const pointsAttr = s.points.map((v, i) => `${xOf(i)},${yOf(v)}`).join(' ');
    body.push(`<polyline points="${pointsAttr}" fill="none" stroke="${SERIES[index]}" stroke-width="2" stroke-linejoin="round"/>`);
    s.points.forEach((v, i) => body.push(`<circle cx="${xOf(i)}" cy="${yOf(v)}" r="4.5" fill="${SERIES[index]}" stroke="${SURFACE}" stroke-width="2"/>`));
    const last = s.points.length - 1;
    body.push(text(xOf(last) + 10, yOf(s.points[last]) + 4, `${s.points[last].toFixed(1)} s`, { size: 12, color: TEXT, weight: 600 }));
  });
  return svgDocument(width, height, 'QA-04 Part B: time until the API is usable again after a crash', 'npm run qa:04, SIGKILL inside the container after an acknowledged call-next, measured', body);
}

// ---------- chart 3: retry schedules (calculated) ----------

function attemptTimes(delays: number[], maxAttempts: number, limitS: number): number[] {
  const times = [0];
  while (times.length < maxAttempts && times[times.length - 1] < limitS) {
    const delay = delays[Math.min(times.length, delays.length) - 1];
    times.push(times[times.length - 1] + delay);
  }
  return times;
}

function chartRetrySchedules(): string {
  const outageS = 300;
  const schedules = [
    // Each row stops at the first attempt at or after recovery (that attempt is the one that matters).
    { label: 'ADR-003 original: 5 s, 15 s, 45 s, 2 min, then 5 min (max 8)', times: attemptTimes([5, 15, 45, 120, 300], 8, outageS) },
    { label: 'ADR-009: 5 s, 15 s, then every 30 s', times: attemptTimes([5, 15, 30], 100, outageS) },
  ];
  const [width, height, left, right] = [760, 310, 40, 720];
  const scaleMax = 520;
  const xOf = (t: number) => left + ((right - left) * t) / scaleMax;
  const body = [
    `<rect x="${xOf(0)}" y="96" width="${xOf(outageS) - xOf(0)}" height="164" fill="${GRID}"/>`,
    text(xOf(outageS / 2), 112, 'email provider down (5 min)', { size: 11, color: TEXT_SECONDARY, anchor: 'middle' }),
    `<line x1="${xOf(outageS)}" y1="90" x2="${xOf(outageS)}" y2="266" stroke="${TEXT_SECONDARY}" stroke-width="1.5" stroke-dasharray="6 4"/>`,
    text(xOf(outageS) + 6, 90, 'recovers at 300 s', { size: 11, color: TEXT_SECONDARY }),
  ];
  schedules.forEach((schedule, index) => {
    const y = 150 + index * 64;
    body.push(text(left, y - 16, schedule.label, { size: 12, color: TEXT }));
    body.push(`<line x1="${xOf(0)}" y1="${y}" x2="${xOf(scaleMax)}" y2="${y}" stroke="${AXIS}" stroke-width="1"/>`);
    schedule.times.forEach((t) => body.push(`<circle cx="${xOf(t)}" cy="${y}" r="5" fill="${SERIES[index]}" stroke="${SURFACE}" stroke-width="2"/>`));
    // Label under the first attempt after recovery; right-aligned to the dot when the dot is far right.
    const firstAfter = schedule.times.find((t) => t >= outageS)!;
    const farRight = xOf(firstAfter) > left + (right - left) * 0.7;
    body.push(text(farRight ? xOf(firstAfter) + 5 : xOf(firstAfter) - 5, y + 22, `next try at ${firstAfter} s = ${firstAfter - outageS} s after recovery`, { size: 12, color: TEXT, weight: 600, anchor: farRight ? 'end' : 'start' }));
  });
  for (let t = 0; t <= 500; t += 100) body.push(text(xOf(t), 284, `${t} s`, { size: 11, color: MUTED, anchor: 'middle' }));
  return svgDocument(width, height, 'QA-04: send attempts for an alert created when a 5-minute outage starts', 'CALCULATED from the two retry schedules (not measured). Target: next attempt within 60 s of recovery.', body);
}

// ---------- chart 4: QA-01 latency ----------

function chartQa01(): string {
  const runs = [
    { label: '20 reads/s + 5 writes/s (scenario)', file: newestFile('qa01', '.csv') },
    { label: '33.3 reads/s + 5 writes/s (real 3 s polling)', file: newestFile('qa01-realistic-polling', '.csv') },
  ];
  const groups = [
    { label: 'Read p95', pick: (f: string) => firstNumber(measured(f, 'p95 read latency')) },
    { label: 'Read p99', pick: (f: string) => allNumbers(measured(f, 'p99 / max read latency'))[0] },
    { label: 'Write p95', pick: (f: string) => firstNumber(measured(f, 'p95 write latency')) },
    { label: 'Write p99', pick: (f: string) => allNumbers(measured(f, 'p99 / max write latency'))[0] },
  ];
  const values = groups.map((g) => runs.map((r) => g.pick(r.file)));
  const [width, height, left, right, top, baseline] = [760, 400, 70, 736, 100, 330];
  const maxValue = niceMax(Math.max(...values.flat()));
  const body = [...legend(left, 80, runs.map((r, i) => ({ label: r.label, color: SERIES[i] }))), ...gridAndYAxis(left, right, top, baseline, maxValue, ' ms')];
  const groupWidth = (right - left) / groups.length;
  const barWidth = 48;
  groups.forEach((group, g) => {
    const start = left + g * groupWidth + (groupWidth - (barWidth * 2 + 2)) / 2;
    values[g].forEach((value, s) => {
      const x = start + s * (barWidth + 2);
      const yTop = baseline - ((baseline - top) * value) / maxValue;
      body.push(bar(x, yTop, barWidth, baseline, SERIES[s]));
      body.push(text(x + barWidth / 2, yTop - 6, value.toFixed(1), { size: 12, color: TEXT, anchor: 'middle', weight: 600 }));
    });
    body.push(text(left + g * groupWidth + groupWidth / 2, baseline + 22, group.label, { size: 12, anchor: 'middle' }));
  });
  body.push(text(left, baseline + 48, 'Target: p95 <= 2,000 ms. Every bar is below 1.5 % of the target, so the target line is far above this scale.', { size: 11, color: MUTED }));
  return svgDocument(width, height, 'QA-01: request latency under load (10 minutes each, 100 sessions)', 'npm run qa:01 and npm run qa:01 -- --realistic-polling (k6), measured', body);
}

// ---------- write them ----------

mkdirSync(CHARTS, { recursive: true });
const charts: Record<string, () => string> = {
  'qa01-latency.svg': chartQa01,
  'qa02-violations.svg': chartQa02,
  'qa04-retry-schedules.svg': chartRetrySchedules,
  'qa04-crash-recovery.svg': chartQa04Recovery,
};
for (const [file, draw] of Object.entries(charts)) {
  writeFileSync(path.join(CHARTS, file), draw());
  console.log(`wrote docs/charts/${file}`);
}

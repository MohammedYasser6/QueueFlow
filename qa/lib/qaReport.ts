// Result table and result files for the QA scripts.
// Prints "target | measured | PASS/FAIL" and saves a CSV + markdown summary in qa/results/.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface ResultRow {
  metric: string;
  target: string;
  measured: string;
  verdict: 'PASS' | 'FAIL' | 'INFO';
}

export interface RawTable {
  name: string;
  header: string[];
  rows: Array<Array<string | number>>;
}

const RESULTS_FOLDER = path.resolve(import.meta.dirname, '../results');

export function check(metric: string, target: string, measured: string, passed: boolean): ResultRow {
  return { metric, target, measured, verdict: passed ? 'PASS' : 'FAIL' };
}

export function info(metric: string, measured: string): ResultRow {
  return { metric, target: '-', measured, verdict: 'INFO' };
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

export function overallVerdict(rows: ResultRow[]): 'PASS' | 'FAIL' {
  return rows.some((row) => row.verdict === 'FAIL') ? 'FAIL' : 'PASS';
}

export function printResultTable(title: string, rows: ResultRow[]): void {
  const cells = rows.map((r) => [r.metric, r.target, r.measured, r.verdict]);
  const header = ['Metric', 'Target', 'Measured', 'Result'];
  const columnWidths = header.map((h, i) => Math.max(h.length, ...cells.map((c) => c[i].length)));
  const line = (values: string[]) => values.map((v, i) => v.padEnd(columnWidths[i])).join(' | ');

  console.log(`\n${title}`);
  console.log(line(header));
  console.log(columnWidths.map((w) => '-'.repeat(w)).join('-|-'));
  cells.forEach((c) => console.log(line(c)));
  console.log(`\nOverall: ${overallVerdict(rows)}\n`);
}

function toCsv(header: string[], rows: Array<Array<string | number>>): string {
  const escape = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
  return [header, ...rows].map((row) => row.map(escape).join(',')).join('\n') + '\n';
}

export interface SaveOptions {
  fileTag: string; // e.g. "qa02" or "qa02-unsafe"
  title: string;
  method: string[];
  rows: ResultRow[];
  raw?: RawTable[];
}

// Writes <fileTag>-<time>.csv, one CSV per raw table, and <fileTag>-latest.md. Returns the file names.
export function saveResults(options: SaveOptions): string[] {
  mkdirSync(RESULTS_FOLDER, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const base = `${options.fileTag}-${stamp}`;
  const files: string[] = [];

  const summaryCsv = `${base}.csv`;
  writeFileSync(
    path.join(RESULTS_FOLDER, summaryCsv),
    toCsv(['metric', 'target', 'measured', 'result'], options.rows.map((r) => [r.metric, r.target, r.measured, r.verdict])),
  );
  files.push(summaryCsv);

  for (const table of options.raw ?? []) {
    const rawCsv = `${base}-${table.name}.csv`;
    writeFileSync(path.join(RESULTS_FOLDER, rawCsv), toCsv(table.header, table.rows));
    files.push(rawCsv);
  }

  const markdown = [
    `# ${options.title}`,
    '',
    `Run: ${new Date().toISOString()}  `,
    `Overall: **${overallVerdict(options.rows)}**`,
    '',
    '## Method',
    ...options.method.map((m) => `- ${m}`),
    '',
    '## Results',
    '| Metric | Target | Measured | Result |',
    '|---|---|---|---|',
    ...options.rows.map((r) => `| ${r.metric} | ${r.target} | ${r.measured} | ${r.verdict} |`),
    '',
    '## Files',
    ...files.map((f) => `- \`qa/results/${f}\``),
    '',
  ].join('\n');
  // A dated copy keeps every run's summary; "-latest" is overwritten by the next run of the same kind.
  const dated = `${base}.md`;
  const latest = `${options.fileTag}-latest.md`;
  writeFileSync(path.join(RESULTS_FOLDER, dated), markdown);
  writeFileSync(path.join(RESULTS_FOLDER, latest), markdown);
  files.push(dated, latest);
  return files;
}

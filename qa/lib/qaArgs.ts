// Tiny command-line option reader for the QA scripts, e.g. `npm run qa:04 -- --minutes 1 --unsafe`.

export function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

export function numberOption(name: string, defaultValue: number): number {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    return defaultValue;
  }
  const value = Number(process.argv[index + 1]);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} needs a positive number`);
  }
  return value;
}

export function textOption(name: string, defaultValue: string): string {
  const index = process.argv.indexOf(name);
  return index === -1 ? defaultValue : process.argv[index + 1];
}

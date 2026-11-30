// QA-05 Usability: summarises the REAL session results filled in by the team.
// Run:  npm run qa:05                       (reads qa/qa05-usability/results.csv)
//       npm run qa:05 -- --file <path.csv>
// Success for one participant = joined AND stated the correct position AND no assistance AND <= 60 s.
// Target: >= 8 of 10. With 5-9 participants the result is "indicative only" (design section 3.3).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { textOption } from './lib/qaArgs';
import { check, info, percentile, printResultTable, saveResults, type ResultRow } from './lib/qaReport';

const KIT_FOLDER = path.resolve(import.meta.dirname, 'qa05-usability');
const RESULTS_FILE = path.resolve(textOption('--file', path.join(KIT_FOLDER, 'results.csv')));
const CHECKS_FILE = path.join(KIT_FOLDER, 'ticket-checks.csv');
const TIME_LIMIT_S = 60;

// Small CSV reader: handles quoted values with commas and doubled quotes.
function readCsv(file: string): Array<Record<string, string>> {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => line.trim() !== '');
  const split = (line: string) => {
    const values: string[] = [];
    let current = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"' && quoted && line[i + 1] === '"') { current += '"'; i++; }
      else if (char === '"') quoted = !quoted;
      else if (char === ',' && !quoted) { values.push(current); current = ''; }
      else current += char;
    }
    values.push(current);
    return values.map((v) => v.trim());
  };
  const header = split(lines[0]);
  return lines.slice(1).map((line) => {
    const values = split(line);
    return Object.fromEntries(header.map((name, i) => [name, values[i] ?? '']));
  });
}

const isYes = (value: string) => value.toLowerCase() === 'yes';

function main(): void {
  if (!existsSync(RESULTS_FILE)) {
    throw new Error(`No results file at ${RESULTS_FILE}. Copy results-template.csv to results.csv and fill it in.`);
  }
  const participants = readCsv(RESULTS_FILE);
  const total = participants.length;
  const successes = participants.filter(
    (p) => isYes(p.joined) && isYes(p.position_correct) && !isYes(p.assisted) && Number(p.seconds) <= TIME_LIMIT_S,
  ).length;
  const times = participants.map((p) => Number(p.seconds)).filter((s) => Number.isFinite(s));
  const checks = existsSync(CHECKS_FILE) ? readCsv(CHECKS_FILE) : [];
  const secondActive = checks.filter((c) => Number(c.active_tickets) > 1).length;
  const rejoined = checks.filter((c) => Number(c.tickets_created) > 1).length;

  // >= 10 participants: real verdict on >= 80%. 5-9: same rule, but marked indicative. < 5: not valid.
  const enough = total >= 5;
  const label = total >= 10 ? '' : ' (indicative only: fewer than 10 participants)';
  const rows: ResultRow[] = [
    check(`Participants${label}`, '10 (minimum 5)', String(total), enough),
    check(
      `Joined and stated correct position within ${TIME_LIMIT_S} s without help${label}`,
      '>= 80 % (8 of 10)',
      `${successes} of ${total} (${total ? ((100 * successes) / total).toFixed(0) : 0} %)`,
      enough && successes / total >= 0.8,
    ),
    check('Participants with a second active ticket (from the database)', '0', `${secondActive} (checked for ${checks.length} participants)`, secondActive === 0 && checks.length >= total),
    info('Participants who created more than one ticket (e.g. left and re-joined)', String(rejoined)),
    info('Median / slowest time', `${percentile(times, 50).toFixed(1)} s / ${Math.max(...times).toFixed(1)} s`),
    info('Needed assistance', String(participants.filter((p) => isYes(p.assisted)).length)),
    info('Errors observed (total)', String(participants.reduce((sum, p) => sum + (Number(p.errors) || 0), 0))),
  ];
  const title = 'QA-05 Usability - join and state your position';
  printResultTable(title, rows);
  const files = saveResults({
    fileTag: 'qa05',
    title,
    rows,
    method: [
      'First-time student users on phone browsers, no coaching; task sheet: sign in as student1, join, say how many people are ahead.',
      'Before each participant `npm run qa:05:prepare` reset the queue and put 2-4 other students in front; it also read the previous participant\'s ticket counts from the database.',
      `Time measured by the observer (timer.html) from touching the phone to saying the position. Success = joined + correct position + no assistance + <= ${TIME_LIMIT_S} s.`,
      `Source files: ${path.relative(process.cwd(), RESULTS_FILE)} and ${path.relative(process.cwd(), CHECKS_FILE)}.`,
    ],
    raw: [{ name: 'participants', header: Object.keys(participants[0] ?? {}), rows: participants.map((p) => Object.values(p)) }],
  });
  console.log(`Saved: ${files.map((f) => `qa/results/${f}`).join(', ')}`);
}

try {
  main();
} catch (error) {
  console.error('QA-05 summary failed:', (error as Error).message);
  process.exit(1);
}

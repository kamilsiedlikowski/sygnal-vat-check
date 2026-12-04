#!/usr/bin/env node
// Command-line entry point. Usage: sygnal-vat-check <NIP> [--date YYYY-MM-DD] [--json] [--test-api] [--timeout MS]

import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { checkVat, PRODUCTION_BASE_URL, TEST_BASE_URL, DEFAULT_TIMEOUT_MS } from '../src/check.mjs';

export const EXIT = { found: 0, not_found: 1, unavailable: 2, usage: 64 };

const HELP = `Usage: sygnal-vat-check <NIP> [options]

Checks one NIP in the Polish VAT taxpayer register (Wykaz podatników VAT)
of the Ministry of Finance, using the public WL2 API.

Options:
  --date YYYY-MM-DD   Day to check (default: today in Europe/Warsaw)
  --json              Print the result as JSON
  --test-api          Use the Ministry's test environment instead of production
  --timeout MS        Request timeout in milliseconds (default: ${DEFAULT_TIMEOUT_MS})
  -h, --help          Show this help

Exit codes: 0 entry found, 1 no entry found, 2 could not check, 64 invalid input.`;

function parseArgs(argv) {
  const opts = { json: false, baseUrl: PRODUCTION_BASE_URL, timeoutMs: DEFAULT_TIMEOUT_MS };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--test-api') opts.baseUrl = TEST_BASE_URL;
    else if (a === '--date') opts.date = argv[++i];
    else if (a === '--timeout') opts.timeoutMs = Number(argv[++i]);
    else if (a.startsWith('-')) throw new TypeError(`Unknown option: ${a}`);
    else rest.push(a);
  }
  if (!opts.help && rest.length !== 1) throw new TypeError('Give exactly one NIP.');
  if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0) throw new TypeError('--timeout must be a positive number.');
  opts.nip = rest[0];
  return opts;
}

function describe(r) {
  if (r.outcome === 'found') {
    return [
      `ENTRY FOUND for NIP ${r.nip} on ${r.date}: ${r.meaning}.`,
      `statusVat: ${r.statusVat} (code ${r.statusCode})`,
      `Ministry message: ${r.apiStatus}`,
      `requestId: ${r.requestId} (response ${r.responseDateTime})`,
    ].join('\n');
  }
  if (r.outcome === 'not_found') {
    return [
      `NO ENTRY FOUND for NIP ${r.nip} on ${r.date}: ${r.meaning}.`,
      `Ministry message: ${r.apiStatus}`,
      `requestId: ${r.requestId} (response ${r.responseDateTime})`,
    ].join('\n');
  }
  return [
    `COULD NOT CHECK NIP ${r.nip} on ${r.date}: ${r.reason}`,
    'This is not information about the taxpayer\'s registration. Try again later or use the official register at https://www.gov.pl/web/kas/wykaz-podatnikow-vat',
  ].join('\n');
}

export async function main(argv = process.argv.slice(2), { fetchImpl, out = console.log, err = console.error } = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    err(`${e.message}\n\n${HELP}`);
    return EXIT.usage;
  }
  if (opts.help) {
    out(HELP);
    return 0;
  }
  let result;
  try {
    result = await checkVat({ nip: opts.nip, date: opts.date, baseUrl: opts.baseUrl, timeoutMs: opts.timeoutMs, fetchImpl });
  } catch (e) {
    if (e instanceof TypeError) {
      err(`Invalid input: ${e.message}`);
      return EXIT.usage;
    }
    throw e;
  }
  out(opts.json ? JSON.stringify(result, null, 2) : describe(result));
  return EXIT[result.outcome];
}

const invokedDirectly = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (invokedDirectly) {
  main().then((code) => { process.exitCode = code; });
}

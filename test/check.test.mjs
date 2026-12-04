// Offline tests. No request leaves the machine: every test passes a fake fetch.
// The fake responses use the example NIP "1111111111" from the Ministry's own
// OpenAPI specification (it passes the checksum) and invented request IDs.
// They contain no data about real taxpayers or clients.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkVat } from '../src/check.mjs';
import { validateNip, normalizeNip } from '../src/nip.mjs';
import { main, EXIT } from '../bin/sygnal-vat-check.mjs';

const NIP = '1111111111';
const DATE = '2026-11-20';
const NOW = new Date('2026-12-04T12:00:00Z');

function subject(statusCode, statusVat, status) {
  return {
    result: {
      subject: {
        nip: NIP,
        status,
        statusCode,
        statusVat,
        requestedDate: '20-11-2026',
        responseDateTime: '04-12-2026 13:00:00',
        requestId: 'fake-0001',
      },
    },
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json;charset=utf-8' },
  });
}

function fakeFetch(response, calls = []) {
  return async (url, init) => {
    calls.push({ url, init });
    return typeof response === 'function' ? response(url, init) : response;
  };
}

// A fetch that never answers, but honours the abort signal like the real one.
function hangingFetch() {
  return (url, init) => new Promise((_, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  });
}

test('NIP format: accepts valid checksum, spaces, dashes and PL prefix', () => {
  assert.equal(validateNip('1111111111').valid, true);
  assert.equal(validateNip('111-111-11-11').valid, true);
  assert.equal(validateNip('PL 111 111 11 11').valid, true);
  assert.equal(normalizeNip(' PL111-111-11-11 '), '1111111111');
});

test('NIP format: rejects wrong length, letters and bad checksum', () => {
  assert.equal(validateNip('123').valid, false);
  assert.equal(validateNip('11111111AB').valid, false);
  assert.equal(validateNip('1111111112').valid, false);
  assert.equal(validateNip('').valid, false);
});

test('invalid NIP is rejected before any request is sent', async () => {
  const calls = [];
  await assert.rejects(
    checkVat({ nip: '1111111112', date: DATE, now: NOW, fetchImpl: fakeFetch(jsonResponse({}), calls) }),
    TypeError,
  );
  assert.equal(calls.length, 0);
});

test('future date is rejected before any request is sent', async () => {
  const calls = [];
  await assert.rejects(
    checkVat({ nip: NIP, date: '2026-12-05', now: NOW, fetchImpl: fakeFetch(jsonResponse({}), calls) }),
    TypeError,
  );
  assert.equal(calls.length, 0);
});

test('entry found: statusCode C', async () => {
  const calls = [];
  const r = await checkVat({
    nip: NIP, date: DATE, now: NOW,
    fetchImpl: fakeFetch(jsonResponse(subject('C', 'Czynny', 'Podmiot ... jest zarejestrowany jako podatnik VAT czynny')), calls),
  });
  assert.equal(r.outcome, 'found');
  assert.equal(r.statusVat, 'Czynny');
  assert.equal(r.requestId, 'fake-0001');
  assert.equal(calls[0].url, `https://wykazpodatnikowvat.mf.gov.pl/api2/status/nip/${NIP}?date=${DATE}`);
});

test('entry found: statusCode Z and N are entries in the register', async () => {
  for (const [code, vat] of [['Z', 'Zwolniony'], ['N', 'Niezarejestrowany']]) {
    const r = await checkVat({ nip: NIP, date: DATE, now: NOW, fetchImpl: fakeFetch(jsonResponse(subject(code, vat, 'x'))) });
    assert.equal(r.outcome, 'found', code);
    assert.equal(r.statusVat, vat);
  }
});

test('no entry found: statusCode B', async () => {
  const r = await checkVat({
    nip: NIP, date: DATE, now: NOW,
    fetchImpl: fakeFetch(jsonResponse(subject('B', 'Niezarejestrowany', 'Podmiot ... nie figuruje w rejestrze VAT'))),
  });
  assert.equal(r.outcome, 'not_found');
});

test('could not check: HTTP 503', async () => {
  const r = await checkVat({
    nip: NIP, date: DATE, now: NOW,
    fetchImpl: fakeFetch(new Response('Service Unavailable', { status: 503 })),
  });
  assert.equal(r.outcome, 'unavailable');
  assert.equal(r.httpStatus, 503);
  assert.equal(r.error, 'http');
});

test('could not check: HTTP 400 keeps the API error code', async () => {
  const r = await checkVat({
    nip: NIP, date: DATE, now: NOW,
    fetchImpl: fakeFetch(jsonResponse({ code: 'WL-000', message: 'fake error' }, 400)),
  });
  assert.equal(r.outcome, 'unavailable');
  assert.equal(r.apiCode, 'WL-000');
});

test('could not check: timeout', async () => {
  const r = await checkVat({ nip: NIP, date: DATE, now: NOW, timeoutMs: 20, fetchImpl: hangingFetch() });
  assert.equal(r.outcome, 'unavailable');
  assert.equal(r.error, 'timeout');
});

test('could not check: network error', async () => {
  const r = await checkVat({
    nip: NIP, date: DATE, now: NOW,
    fetchImpl: async () => { throw new TypeError('fetch failed'); },
  });
  assert.equal(r.outcome, 'unavailable');
  assert.equal(r.error, 'network');
});

test('could not check: API error codes I, D and X', async () => {
  for (const code of ['I', 'D', 'X']) {
    const r = await checkVat({ nip: NIP, date: DATE, now: NOW, fetchImpl: fakeFetch(jsonResponse(subject(code, 'Niezarejestrowany', 'x'))) });
    assert.equal(r.outcome, 'unavailable', code);
    assert.equal(r.error, 'api');
  }
});

test('could not check: response for a different NIP, missing subject, or not JSON', async () => {
  const other = subject('C', 'Czynny', 'x');
  other.result.subject.nip = '2222222222';
  for (const response of [jsonResponse(other), jsonResponse({ result: {} }), new Response('<html>', { status: 200 })]) {
    const r = await checkVat({ nip: NIP, date: DATE, now: NOW, fetchImpl: fakeFetch(response) });
    assert.equal(r.outcome, 'unavailable');
  }
});

test('CLI exit codes match the three outcomes and invalid input', async () => {
  const quiet = { out: () => {}, err: () => {} };
  const run = (argv, response) => main(argv, { ...quiet, fetchImpl: fakeFetch(response) });
  assert.equal(await run([NIP, '--date', DATE], jsonResponse(subject('C', 'Czynny', 'x'))), EXIT.found);
  assert.equal(await run([NIP, '--date', DATE], jsonResponse(subject('B', 'Niezarejestrowany', 'x'))), EXIT.not_found);
  assert.equal(await run([NIP, '--date', DATE], new Response('', { status: 503 })), EXIT.unavailable);
  assert.equal(await run(['1111111112'], jsonResponse({})), EXIT.usage);
});

test('CLI --json prints the structured result', async () => {
  const lines = [];
  await main([NIP, '--date', DATE, '--json'], {
    out: (s) => lines.push(s), err: () => {},
    fetchImpl: fakeFetch(jsonResponse(subject('C', 'Czynny', 'x'))),
  });
  assert.equal(JSON.parse(lines.join('\n')).outcome, 'found');
});

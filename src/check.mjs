// Query the Polish VAT taxpayer register ("Wykaz podatników VAT", the "white list")
// of the Ministry of Finance by NIP, using the documented WL2 status endpoint:
//   GET {baseUrl}/api2/status/nip/{nip}?date=YYYY-MM-DD
// Specification: "API Rejestr WL" v1.6.2 of 05.11.2026,
// https://www.gov.pl/web/kas/api-wykazu-podatnikow-vat
//
// Every call ends in exactly one of three outcomes:
//   "found"        - the register returned an entry for this NIP
//   "not_found"    - the register answered that the NIP is not in it
//   "unavailable"  - the check could not be completed (HTTP error, timeout,
//                    network error, API error code, unexpected response).
//                    This says NOTHING about the taxpayer's registration.

import { validateNip } from './nip.mjs';

export const PRODUCTION_BASE_URL = 'https://wykazpodatnikowvat.mf.gov.pl';
export const TEST_BASE_URL = 'https://wykazpodatnikowvat-test.mf.gov.pl';
export const DEFAULT_TIMEOUT_MS = 12000;

// statusCode values from the v1.6.2 specification (Api2StatusSubjectDto).
const FOUND_CODES = {
  C: 'registered as an active VAT taxpayer (czynny)',
  Z: 'registered as a VAT-exempt taxpayer (zwolniony)',
  N: 'listed in the register, but not registered as a VAT taxpayer (niezarejestrowany)',
};
const NOT_FOUND_CODES = {
  B: 'the NIP does not appear in the VAT register',
};
const ERROR_CODES = {
  I: 'the API rejected the NIP as invalid',
  D: 'the requested date is outside the range the API accepts',
  X: 'the API reported that the service is inactive',
};

/** Today's date in Europe/Warsaw as YYYY-MM-DD. */
export function todayInWarsaw(now = new Date()) {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
}

export function validateDate(date, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
    return { valid: false, reason: 'Date must use the YYYY-MM-DD format.' };
  }
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return { valid: false, reason: 'Date does not exist.' };
  }
  if (date > todayInWarsaw(now)) {
    return { valid: false, reason: 'Date cannot be in the future.' };
  }
  return { valid: true };
}

function unavailable(nip, date, reason, extra = {}) {
  return { outcome: 'unavailable', nip, date, reason, ...extra };
}

/**
 * Check one NIP. Never throws for network or API problems: those become
 * { outcome: "unavailable" }. Throws TypeError only for invalid input,
 * so a caller cannot mistake a typo for an answer from the register.
 */
export async function checkVat({
  nip: rawNip,
  date,
  baseUrl = PRODUCTION_BASE_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  now = new Date(),
} = {}) {
  const nipCheck = validateNip(rawNip);
  if (!nipCheck.valid) throw new TypeError(nipCheck.reason);
  const nip = nipCheck.nip;
  const day = date ?? todayInWarsaw(now);
  const dateCheck = validateDate(day, now);
  if (!dateCheck.valid) throw new TypeError(dateCheck.reason);

  const url = `${baseUrl.replace(/\/+$/, '')}/api2/status/nip/${nip}?date=${encodeURIComponent(day)}`;

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return unavailable(nip, day, timedOut
      ? `No response from the Ministry of Finance within ${timeoutMs} ms.`
      : `Network error: ${err?.message ?? String(err)}`, { error: timedOut ? 'timeout' : 'network' });
  }

  let body;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }

  if (!response.ok) {
    const apiCode = body && typeof body.code === 'string' ? body.code : undefined;
    const apiMessage = body && typeof body.message === 'string' ? body.message : undefined;
    return unavailable(nip, day, `The Ministry of Finance API answered HTTP ${response.status}` +
      (apiCode ? ` (${apiCode}${apiMessage ? `: ${apiMessage}` : ''})` : '') + '.',
      { error: 'http', httpStatus: response.status, apiCode });
  }

  const subject = body?.result?.subject;
  if (!subject || typeof subject !== 'object') {
    return unavailable(nip, day, 'The response did not contain result.subject.', { error: 'response' });
  }
  if (subject.nip !== nip || !subject.requestId) {
    return unavailable(nip, day, 'The response did not match the requested NIP or had no requestId.', { error: 'response' });
  }

  const common = {
    nip,
    date: day,
    statusCode: subject.statusCode,
    statusVat: subject.statusVat,
    apiStatus: subject.status,
    requestId: subject.requestId,
    requestedDate: subject.requestedDate,
    responseDateTime: subject.responseDateTime,
  };

  const code = subject.statusCode;
  if (code in FOUND_CODES) return { outcome: 'found', meaning: FOUND_CODES[code], ...common };
  if (code in NOT_FOUND_CODES) return { outcome: 'not_found', meaning: NOT_FOUND_CODES[code], ...common };
  if (code in ERROR_CODES) {
    return { outcome: 'unavailable', reason: `API status code ${code}: ${ERROR_CODES[code]}.`, error: 'api', ...common };
  }
  return { outcome: 'unavailable', reason: `Unknown or missing statusCode: ${JSON.stringify(code)}.`, error: 'response', ...common };
}

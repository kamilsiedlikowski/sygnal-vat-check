// NIP (Polish tax identification number) normalisation and checksum.
// The weights and the "sum mod 11 equals the last digit" rule are the same
// as in the browser widget on kamilsiedlikowski.pl/narzedzia/sprawdz-status-vat.html.

const WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7];

/** Remove spaces and dashes, and an optional "PL" prefix. */
export function normalizeNip(input) {
  return String(input ?? '')
    .trim()
    .replace(/^PL/i, '')
    .replace(/[\s-]/g, '');
}

/**
 * Validate the NIP format locally, before any network request.
 * Returns { valid: true, nip } or { valid: false, nip, reason }.
 */
export function validateNip(input) {
  const nip = normalizeNip(input);
  if (!/^\d{10}$/.test(nip)) {
    return { valid: false, nip, reason: 'NIP must have exactly 10 digits.' };
  }
  const sum = WEIGHTS.reduce((s, w, i) => s + w * Number(nip[i]), 0);
  const control = sum % 11;
  if (control === 10 || control !== Number(nip[9])) {
    return { valid: false, nip, reason: 'NIP checksum is invalid.' };
  }
  return { valid: true, nip };
}

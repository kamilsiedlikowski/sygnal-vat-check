# sygnal-vat-check

A small command-line tool that checks one Polish tax number (NIP) in the
**Polish VAT taxpayer register** (*Wykaz podatników VAT*, often called the
"white list") run by the Ministry of Finance. It runs locally, has no
dependencies besides Node.js, and always ends with one of three clearly
separated results:

| Result | Meaning | Exit code |
|---|---|---|
| **Entry found** | The register returned an entry for this NIP on that day. | `0` |
| **No entry found** | The register answered that this NIP is not in it. | `1` |
| **Could not check** | The check did not complete: HTTP error (for example 503), timeout, network error, an API error code, or a response that did not match the request. | `2` |

Invalid input (a NIP with the wrong length or checksum, a bad or future date)
is rejected before any request is sent, with exit code `64`.

"Could not check" is never treated as "no entry". A failed request tells you
nothing about the taxpayer.

## Who it is for

People who need to look up a contractor's VAT status from a terminal or a
script: accountants, small business owners, developers adding a check to their
own workflow, and journalists verifying a company. It sends one request per
run. It is not a bulk checker.

## Where it comes from

SYGNAŁ (kamilsiedlikowski.pl) runs a browser tool that queries the same
Ministry of Finance endpoint:
<https://kamilsiedlikowski.pl/narzedzia/sprawdz-status-vat.html>.
This repository takes the NIP checksum and the request logic from that page's
script and turns them into a standalone command-line tool. The command-line
wrapper, the three-way result mapping based on `statusCode`, and the tests are
new code written for this repository; they are not what the website runs.

SYGNAŁ's write-up of the API test after the register was modernised in
October 2026:
<https://kamilsiedlikowski.pl/aktualnosci/biala-lista-vat-15-pazdziernika-test-api.html>

## The API it uses

```
GET https://wykazpodatnikowvat.mf.gov.pl/api2/status/nip/{nip}?date=YYYY-MM-DD
```

This is the WL2 status endpoint described in the Ministry's specification
*API Rejestr WL* version 1.6.2 of 5 November 2026, published at
<https://www.gov.pl/web/kas/api-wykazu-podatnikow-vat>. The Ministry states a
limit of 50,000 WL2 requests per day; after a limit is used up, access may be
blocked until midnight. The old host `wl-api.mf.gov.pl` was supported only
until 1 December 2026 and is not used here.

The tool maps the `statusCode` field of the response like this:

| `statusCode` | Ministry's description (translated) | Result |
|---|---|---|
| `C` | registered as an active VAT taxpayer (*czynny*) | Entry found |
| `Z` | registered as a VAT-exempt taxpayer (*zwolniony*) | Entry found |
| `N` | not registered as a VAT taxpayer (*niezarejestrowany*) | Entry found |
| `B` | the NIP does not appear in the VAT register | No entry found |
| `I` | request error: invalid NIP | Could not check |
| `D` | request error: date outside the accepted range | Could not check |
| `X` | service inactive | Could not check |

`N` counts as an entry because the register also lists businesses that were
refused registration or removed from it. Read the `statusVat` value to see
which status the entry has. An entry with status `Niezarejestrowany` is not an
active VAT taxpayer.

## Requirements

Node.js 20 or newer. No packages to install.

## Usage

```bash
git clone https://github.com/kamilsiedlikowski/sygnal-vat-check.git
cd sygnal-vat-check
node bin/sygnal-vat-check.mjs 526-025-02-74
```

Example output (the NIP of the Ministry of Finance itself):

```
ENTRY FOUND for NIP 5260250274 on 2026-12-04: registered as an active VAT taxpayer (czynny).
statusVat: Czynny (code C)
Ministry message: Podmiot o podanym identyfikatorze podatkowym NIP jest zarejestrowany jako podatnik VAT czynny
requestId: ... (response ...)
```

Options:

```
--date YYYY-MM-DD   Day to check (default: today in Europe/Warsaw)
--json              Print the result as JSON
--test-api          Use the Ministry's test environment instead of production
--timeout MS        Request timeout in milliseconds (default: 12000)
```

Spaces, dashes and a `PL` prefix in the NIP are accepted.

Keep the `requestId` from the output. The Ministry identifies each query by it,
and you can use it to show when you checked.

## Tests

```bash
npm test
```

The tests run offline with Node's built-in test runner. Every test replaces
`fetch` with a fake, so no request reaches the Ministry. They cover: NIP format
and checksum, a found entry, no entry, HTTP 503, HTTP 400, a timeout, a network
error, API error codes, and responses that do not match the request. The fake
responses use the example NIP `1111111111` from the Ministry's own
specification and invented request IDs. They contain no data about real
taxpayers or clients.

## Limits

- One NIP per run. Bank account checks and REGON lookups are not included.
- The result describes the register on the requested day, as the Ministry's
  service returned it. It is not legal or tax advice.
- The tool does not store the NIP or the response anywhere.

## License

MIT. See [LICENSE](LICENSE).

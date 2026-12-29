// VERANTH internal shared helpers (written by Muse).
//
// NOT part of the public API: src/index.js does not re-export
// anything from here, and integrators must not import this module
// directly (its shape may change without a major version bump).

/** Canonical JSON for signing inputs: object keys sorted, no
 *  whitespace, arrays in order. This exact byte output is part of
 *  every signature this project produces (agent credentials, pass
 *  payloads, proofs, attestations) — changing it invalidates every
 *  previously issued signature, so it must never change. It lives
 *  in ONE place (audit item 13, written by Muse) so src/agent.js
 *  and src/pass.js can never drift into two dialects. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  return '{' + Object.keys(value).sort()
    .map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

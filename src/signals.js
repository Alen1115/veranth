// Minimal event -> signal pipeline (IMPROVEMENTS #4, smallest useful cut).
//
// The cold-start friction is "signals are yours to compute". This module
// is the manual-export path a small community can actually run:
//   export events (CSV or JSON) -> parse -> aggregate per account ->
//   add the one cross-account signal a flat export can support honestly
//   (shared hashed-network cluster size) -> account inputs for assessBatch.
//
// Honesty boundaries:
// - Identifiers in the export must already be hashed/minimized by the
//   platform (hashedNetworkId, templateId, targetId...). Never export raw
//   IP/device/email into this tool.
// - Signals a flat export cannot support (networkClustering, syncScore,
//   longWindowCoordination, templateFamilyScore, lifecycleSyncScore,
//   behaviorChangeScore, signalConflictScore) are OMITTED, which lowers
//   dataCompleteness/confidence. They are not filled with benign defaults
//   and not invented from weak proxies.
// - This is a batch/manual tool, not a feature store or stream processor.
import { aggregateEvents } from './events.js';
import {
  VeranthValidationError, errorCodeFor, EVENT_TYPES,
  validateEvent, isSafeIdentifier, snapshotObject, sanitizeErrorText
} from './validate.js';

export const EVENT_CSV_COLUMNS = Object.freeze([
  'type', 'accountId', 'timestamp', 'verificationLevel', 'hashedNetworkId',
  'templateId', 'targetId', 'beneficiaryId', 'syncGroupId', 'goalGroupId',
  'longWindowGroupId', 'inScope', 'reportUpheld', 'appealApproved'
]);
const METADATA_COLUMNS = EVENT_CSV_COLUMNS.slice(3);
const BOOLEAN_COLUMNS = new Set(['inScope', 'reportUpheld', 'appealApproved']);
export const MAX_SIGNAL_PIPELINE_EVENTS = 50000;
export const MAX_SIGNAL_PIPELINE_ACCOUNTS = 1000;
export const MAX_SIGNAL_PIPELINE_TEXT_BYTES = 32 * 1024 * 1024;
// Hard caps enforced DURING the CSV scan (audit round 3, written by
// Muse): a field can never legitimately exceed the longest valid
// value (256-char metadata id) plus padding, and a row can never
// have more fields than there are known columns. Without these, a
// 32MB text of commas/newlines amplified into tens of millions of
// row/field objects before the row-count check ever ran.
export const MAX_SIGNAL_PIPELINE_CSV_FIELD_CHARS = 4096;
export const MAX_SIGNAL_PIPELINE_CSV_FIELDS = EVENT_CSV_COLUMNS.length;

const err = (path, message) => ({ path, message, code: errorCodeFor(path, message) });

/** Stream CSV rows one at a time (generator), honoring double-quoted
 *  fields (embedded commas, newlines and "" escapes). Blank rows are
 *  skipped without being retained. Hard caps are enforced during the
 *  scan — field length and fields-per-row — so memory stays bounded
 *  by one row plus the caller's retained events, never by the raw
 *  comma/newline count of a hostile export (audit round 3, written
 *  by Muse). Throws VeranthValidationError on cap/quote violations. */
function* streamCsvRows(text) {
  let row = [];
  let field = '';
  let inQuotes = false;
  let fieldQuoted = false;
  const append = ch => {
    field += ch;
    if (field.length > MAX_SIGNAL_PIPELINE_CSV_FIELD_CHARS) {
      throw new VeranthValidationError([err('csv',
        `field must be at most ${MAX_SIGNAL_PIPELINE_CSV_FIELD_CHARS} characters; ` +
        'export hashed/minimized identifiers only')]);
    }
  };
  const endField = () => {
    row.push(field);
    field = '';
    fieldQuoted = false;
    if (row.length > MAX_SIGNAL_PIPELINE_CSV_FIELDS) {
      throw new VeranthValidationError([err('csv',
        `row must contain at most ${MAX_SIGNAL_PIPELINE_CSV_FIELDS} fields ` +
        `(allowed columns: ${EVENT_CSV_COLUMNS.join(',')})`)]);
    }
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { append('"'); i += 1; }
        else inQuotes = false;
      } else append(ch);
    } else if (ch === '"' && field.length === 0 && !fieldQuoted) {
      inQuotes = true; fieldQuoted = true;
    } else if (ch === ',') {
      endField();
    } else if ((ch === '\n' || ch === '\r')
        && row.length === 0 && field.length === 0 && !fieldQuoted) {
      // Blank-line fast path: a newline flood must not allocate a
      // row/field object per line (measured: 31MB of newlines).
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      endField();
      const done = row;
      row = [];
      if (!(done.length === 1 && done[0].trim() === '')) yield done;
    } else append(ch);
  }
  if (inQuotes) {
    throw new VeranthValidationError([err('csv', 'unterminated quoted field')]);
  }
  if (field.length > 0 || row.length > 0) {
    endField();
    if (!(row.length === 1 && row[0].trim() === '')) yield row;
  }
}

/**
 * Parse an events CSV export. Header row required; columns are the
 * EVENT_CSV_COLUMNS names (any order, unknown columns are an error so a
 * raw-IP column cannot slip through unnoticed). Empty cells mean
 * "not measured" and are omitted. Boolean columns accept true/false/1/0.
 * Returns event objects ready for eventsToAccounts()/aggregateEvents().
 */
export function parseEventsCsv(text) {
  if (typeof text !== 'string' || !/\S/.test(text)) {
    throw new VeranthValidationError([err('csv', 'must be a non-empty CSV string')]);
  }
  if (text.length > MAX_SIGNAL_PIPELINE_TEXT_BYTES) {
    throw new VeranthValidationError([err('csv',
      `must be at most ${MAX_SIGNAL_PIPELINE_TEXT_BYTES} characters; window the export first`)]);
  }
  // Streaming consumption (audit round 3): rows are validated and
  // converted one at a time; the full row table is never built, and
  // the event cap fires when the excess row arrives, not after the
  // whole export has been materialized.
  const rowStream = streamCsvRows(text.replace(/^\uFEFF/, ''));
  const first = rowStream.next();
  if (first.done) {
    throw new VeranthValidationError(
      [err('csv', 'must contain a header row and at least one event row')]);
  }
  const header = first.value.map(h => h.trim());
  if (new Set(header).size !== header.length) {
    // Duplicate columns would let the later value silently overwrite the
    // earlier one (type smuggling); reject the export instead.
    throw new VeranthValidationError(
      [err('csv.header', 'duplicate column in header row')]);
  }
  const errors = [];
  for (const col of header) {
    if (!EVENT_CSV_COLUMNS.includes(col)) {
      errors.push(err('csv.header',
        `unknown column "${col.slice(0, 64)}" (allowed: ${EVENT_CSV_COLUMNS.join(',')}); ` +
        'export hashed/minimized identifiers only'));
    }
  }
  for (const required of ['type', 'accountId', 'timestamp']) {
    if (!header.includes(required)) {
      errors.push(err('csv.header', `required column "${required}" is missing`));
    }
  }
  if (errors.length > 0) throw new VeranthValidationError(errors);
  const events = [];
  let i = 0;
  for (const fields of rowStream) {
    i += 1;
    if (i > MAX_SIGNAL_PIPELINE_EVENTS) {
      throw new VeranthValidationError([err('csv',
        `must contain at most ${MAX_SIGNAL_PIPELINE_EVENTS} event rows; window the export first`)]);
    }
    if (fields.length !== header.length) {
      throw new VeranthValidationError([err(`csv.row[${i}]`,
        `must have exactly ${header.length} fields`)]);
    }
    const row = Object.fromEntries(header.map((col, j) => [col, fields[j].trim()]));
    if (!EVENT_TYPES.includes(row.type)) {
      throw new VeranthValidationError([err(`csv.row[${i}].type`,
        `must be one of ${EVENT_TYPES.join('|')}`)]);
    }
    const metadata = {};
    for (const col of METADATA_COLUMNS) {
      const raw = row[col];
      if (raw === undefined || raw === '') continue;
      if (BOOLEAN_COLUMNS.has(col)) {
        if (['true', '1'].includes(raw.toLowerCase())) metadata[col] = true;
        else if (['false', '0'].includes(raw.toLowerCase())) metadata[col] = false;
        else {
          throw new VeranthValidationError([err(`csv.row[${i}].${col}`,
            'must be true/false/1/0 or empty')]);
        }
      } else {
        metadata[col] = raw;
      }
    }
    // Full event validation at parse time (not deferred downstream):
    // formula-leading metadata (=,+,-,@,|,%), control/invisible
    // characters, impossible calendar dates (2026-02-31 must not
    // silently normalize to Mar 3), bad verificationLevel values and
    // oversized ids are all rejected here, so a parsed export is
    // always safe to store, log, or re-export.
    const checked = validateEvent({
      type: row.type, accountId: row.accountId,
      timestamp: row.timestamp, metadata
    });
    if (!checked.ok) {
      throw new VeranthValidationError(checked.errors.map(e => {
        const path = e.path.startsWith('metadata.')
          ? `csv.row[${i}].${e.path.slice('metadata.'.length)}`
          : `csv.row[${i}].${e.path}`;
        // CSV-specific timestamp message (red-team M2 Low, written
        // by Muse): a CSV cell is always text, so the generic
        // "ISO-8601 string or epoch milliseconds" message misled
        // exporters into sending epoch-millisecond digits, which
        // this path rejects. Say what CSV actually accepts.
        if (e.path === 'timestamp') {
          return { path, code: 'invalid_value',
            message: 'must be an ISO-8601 timestamp string in CSV ' +
              '(e.g. 2026-01-01T00:00:00Z); epoch-millisecond ' +
              'numbers are only accepted in JSON/object input, ' +
              'not as CSV cell text' };
        }
        return { ...e, path };
      }));
    }
    events.push(checked.value);
  }
  if (events.length === 0) {
    throw new VeranthValidationError(
      [err('csv', 'must contain a header row and at least one event row')]);
  }
  return events;
}

/** Detect duplicate object keys anywhere in a JSON text. JSON.parse
 *  silently keeps the last value, so {"accountId":"a","accountId":"b"}
 *  would smuggle a second identity past a reviewer reading the first.
 *  Returns the duplicated key, or null. Malformed JSON returns null
 *  and lets JSON.parse produce the syntax error. Depth is capped so
 *  a deeply nested payload is rejected instead of recursing forever. */
function findDuplicateJsonKey(text) {
  let i = 0;
  const n = text.length;
  const skipWs = () => {
    while (i < n && (text[i] === ' ' || text[i] === '\t' ||
        text[i] === '\n' || text[i] === '\r')) i += 1;
  };
  const readString = () => {
    const start = i;
    i += 1; // opening quote
    while (i < n) {
      const ch = text[i];
      if (ch === '\\') { i += 2; continue; }
      if (ch === '"') {
        i += 1;
        try { return JSON.parse(text.slice(start, i)); } catch { return null; }
      }
      i += 1;
    }
    return null;
  };
  const walk = depth => {
    if (depth > 100) return '__too_deep__';
    skipWs();
    const ch = text[i];
    if (ch === '{') {
      i += 1;
      const keys = new Set();
      skipWs();
      if (text[i] === '}') { i += 1; return null; }
      for (;;) {
        skipWs();
        if (text[i] !== '"') return null;
        const key = readString();
        if (key === null) return null;
        if (keys.has(key)) return key;
        keys.add(key);
        skipWs();
        if (text[i] !== ':') return null;
        i += 1;
        const dup = walk(depth + 1);
        if (dup) return dup;
        skipWs();
        if (text[i] === ',') { i += 1; continue; }
        if (text[i] === '}') { i += 1; return null; }
        return null;
      }
    }
    if (ch === '[') {
      i += 1;
      skipWs();
      if (text[i] === ']') { i += 1; return null; }
      for (;;) {
        const dup = walk(depth + 1);
        if (dup) return dup;
        skipWs();
        if (text[i] === ',') { i += 1; continue; }
        if (text[i] === ']') { i += 1; return null; }
        return null;
      }
    }
    if (ch === '"') { readString(); return null; }
    // Number / true / false / null: consume up to a delimiter.
    while (i < n && !',}] \t\n\r'.includes(text[i])) i += 1;
    return null;
  };
  try { return walk(0); } catch { return '__too_deep__'; }
}

/** Parse an events JSON export: an array of event objects. Unknown
 *  metadata keys (rawIp and friends) are dropped by the validateEvent
 *  allowlist; known keys are type-checked; duplicate JSON keys and
 *  impossible calendar dates are rejected. */
export function parseEventsJson(text) {
  if (typeof text !== 'string' || text.length > MAX_SIGNAL_PIPELINE_TEXT_BYTES) {
    throw new VeranthValidationError([err('json',
      `must be a JSON string of at most ${MAX_SIGNAL_PIPELINE_TEXT_BYTES} characters`)]);
  }
  const dupKey = findDuplicateJsonKey(text);
  if (dupKey === '__too_deep__') {
    throw new VeranthValidationError(
      [err('json', 'nested too deeply (max 100 levels)')]);
  }
  if (dupKey !== null) {
    throw new VeranthValidationError([err('json',
      `duplicate key "${String(dupKey).slice(0, 64)}" in JSON object; ` +
      'duplicate keys are rejected instead of silently keeping the last value')]);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new VeranthValidationError([err('json', 'must be valid JSON')]);
  }
  if (!Array.isArray(data) || data.length === 0) {
    throw new VeranthValidationError([err('json', 'must be a non-empty array of events')]);
  }
  if (data.length > MAX_SIGNAL_PIPELINE_EVENTS) {
    throw new VeranthValidationError([err('json',
      `must contain at most ${MAX_SIGNAL_PIPELINE_EVENTS} events; window the export first`)]);
  }
  // Validate + normalize every event here: returning raw parsed data let
  // formula/control ids and unknown fields ride downstream unchecked.
  return data.map((event, i) => {
    const r = validateEvent(event);
    if (!r.ok) {
      throw new VeranthValidationError(
        r.errors.map(e => ({ ...e, path: `json[${i}].${e.path}` })));
    }
    return r.value;
  });
}

/**
 * Turn a multi-account event export into assessBatch-ready account inputs.
 * Per-account signals come from aggregateEvents(); the one cross-account
 * enrichment is sharedHashClusterSize = how many distinct accounts in the
 * export share the account's modal hashedNetworkId (1 when unique/absent
 * evidence is omitted, not assumed). Group ids pass through from
 * aggregateEvents so cluster detection can see template/goal/sync groups.
 * options.now: ISO string for age/freshness; defaults to the latest event.
 * Returns { accounts, report } where report lists per-account missing
 * signals so the operator sees what the export could not measure.
 * Per-account windowing (audit round 4): the pipeline accepts up to
 * MAX_SIGNAL_PIPELINE_EVENTS (50000) events total, but one
 * aggregateEvents call caps at 10000. An account with more than
 * 10000 events is windowed to its account.created event (when
 * present, so account age stays honest) plus its most recent
 * events up to 10000, instead of throwing mid-pipeline. Lifetime harm counts (reports/appeals) are summed over the
 * dropped events and share signals keep the strongest window, so
 * windowing cannot erase old evidence; cadence/age describe the
 * recent window; report.windowed / report.originalEventCount say so.
 */
export function eventsToAccounts(events, rawOptions = {}) {
  if (!rawOptions || typeof rawOptions !== 'object' || Array.isArray(rawOptions)) {
    throw new VeranthValidationError([err('options', 'must be an object')]);
  }
  let options;
  try { options = snapshotObject(rawOptions, 16, ['now']); } catch {
    throw new VeranthValidationError(
      [err('options', 'input could not be read (getter/proxy threw)')]);
  }
  if (!options) {
    throw new VeranthValidationError([err('options', 'too many fields')]);
  }
  for (const key of Object.keys(options)) {
    if (key !== 'now') {
      throw new VeranthValidationError(
        [err(`options.${sanitizeErrorText(String(key).slice(0, 64))}`, 'unknown option')]);
    }
  }
  let eventsLength;
  try { eventsLength = Array.isArray(events) ? events.length : -1; }
  catch { eventsLength = -1; }
  if (eventsLength <= 0) {
    throw new VeranthValidationError([err('events', 'must be a non-empty array')]);
  }
  if (eventsLength > MAX_SIGNAL_PIPELINE_EVENTS) {
    throw new VeranthValidationError([err('events',
      `must contain at most ${MAX_SIGNAL_PIPELINE_EVENTS} events; window the export first`)]);
  }
  let eventList;
  try { eventList = Array.from(events); } catch {
    throw new VeranthValidationError(
      [err('events', 'input could not be read (getter/proxy threw)')]);
  }
  const byAccount = new Map();
  eventList.forEach((event, i) => {
    let accountId;
    try { accountId = event?.accountId; } catch { accountId = undefined; }
    if (!event || typeof event !== 'object' || !isSafeIdentifier(accountId, 128)) {
      throw new VeranthValidationError(
        [err(`events[${i}].accountId`, 'required non-empty string')]);
    }
    if (!byAccount.has(accountId)) byAccount.set(accountId, []);
    byAccount.get(accountId).push(event);
  });
  if (byAccount.size > MAX_SIGNAL_PIPELINE_ACCOUNTS) {
    throw new VeranthValidationError([err('events',
      `must cover at most ${MAX_SIGNAL_PIPELINE_ACCOUNTS} accounts per run; split the export`)]);
  }
  const MAX_PER_ACCOUNT = 10000; // aggregateEvents cap
  const aggregated = new Map();
  const windowInfo = new Map();
  for (const [accountId, accountEvents] of byAccount) {
    let windowed = accountEvents;
    if (accountEvents.length > MAX_PER_ACCOUNT) {
      const tsOf = e => {
        try {
          const t = typeof e?.timestamp === 'number' ? e.timestamp
            : Date.parse(e?.timestamp);
          // Unparseable timestamps stay in the window so validation
          // rejects them loudly instead of windowing hiding them.
          return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
        } catch { return Number.POSITIVE_INFINITY; }
      };
      const sortedByTime = [...accountEvents]
        .sort((a, b) => tsOf(a) - tsOf(b));
      const created = sortedByTime.find(e => {
        try { return e?.type === 'account.created'; } catch { return false; }
      });
      const recent = sortedByTime.slice(-MAX_PER_ACCOUNT);
      windowed = created && !recent.includes(created)
        ? [created, ...recent.slice(-(MAX_PER_ACCOUNT - 1))]
        : recent;
      windowInfo.set(accountId, accountEvents.length);
    }
    const agg = aggregateEvents(windowed, options);
    if (windowInfo.has(accountId)) {
      // Audit 2027 (written by Muse): windowing must not erase old
      // harm/concentrated evidence. Aggregate the dropped events in
      // bounded chunks and merge: lifetime harm counts sum, share
      // signals keep the strongest window. Recent window still
      // governs cadence/age/groups.
      const kept = new Set(windowed);
      const dropped = accountEvents.filter(e => !kept.has(e));
      const SHARE_SIGNALS = ['contentSimilarity', 'goalCoordinationScore',
        'beneficiaryConcentration', 'scopeViolationScore'];
      for (let i = 0; i < dropped.length; i += MAX_PER_ACCOUNT) {
        const old = aggregateEvents(
          dropped.slice(i, i + MAX_PER_ACCOUNT), options);
        for (const k of ['reportsUpheld', 'appealsApproved']) {
          if (old.signals[k] !== undefined) {
            agg.signals[k] = (agg.signals[k] ?? 0) + old.signals[k];
            const idx = agg.missingSignals.indexOf(k);
            if (idx !== -1) agg.missingSignals.splice(idx, 1);
          }
        }
        for (const k of SHARE_SIGNALS) {
          if (old.signals[k] !== undefined &&
              (agg.signals[k] === undefined ||
               old.signals[k] > agg.signals[k])) {
            agg.signals[k] = old.signals[k];
            const idx = agg.missingSignals.indexOf(k);
            if (idx !== -1) agg.missingSignals.splice(idx, 1);
          }
        }
      }
    }
    aggregated.set(accountId, agg);
  }
  // Cross-account: distinct accounts per hashed network id.
  const networkAccounts = new Map();
  for (const [accountId, agg] of aggregated) {
    const hashGroup = agg.groups.hashGroup;
    if (!hashGroup) continue;
    if (!networkAccounts.has(hashGroup)) networkAccounts.set(hashGroup, new Set());
    networkAccounts.get(hashGroup).add(accountId);
  }
  const accounts = [];
  const report = [];
  for (const [accountId, agg] of aggregated) {
    const signals = { ...agg.signals };
    const missing = [...agg.missingSignals];
    if (agg.groups.hashGroup) {
      signals.sharedHashClusterSize = networkAccounts.get(agg.groups.hashGroup).size;
      const idx = missing.indexOf('sharedHashClusterSize');
      if (idx !== -1) missing.splice(idx, 1);
    }
    accounts.push({
      id: accountId,
      declaredType: 'unknown',
      signals,
      hashGroup: agg.groups.hashGroup,
      contentGroup: agg.groups.contentGroup,
      syncGroup: agg.groups.syncGroup,
      goalGroup: agg.groups.goalGroup,
      longWindowGroup: agg.groups.longWindowGroup
    });
    report.push({
      accountId,
      eventCount: agg.eventCount,
      missingSignals: missing,
      sharedHashClusterSize: signals.sharedHashClusterSize ?? null,
      windowed: windowInfo.has(accountId),
      originalEventCount: windowInfo.get(accountId) ?? agg.eventCount
    });
  }
  accounts.sort((a, b) => a.id.localeCompare(b.id));
  report.sort((a, b) => a.accountId.localeCompare(b.accountId));
  return {
    accounts,
    report,
    notes: [
      'Signals a flat export cannot measure are omitted (see report.missingSignals); omission lowers completeness/confidence, it is not evidence of innocence.',
      'sharedHashClusterSize counts distinct accounts sharing one hashedNetworkId in this export window only.',
      'Run the result in shadow mode first and compare against human decisions (recordFeedback) before enforcing anything.',
      ...(windowInfo.size > 0
        ? [`${windowInfo.size} account(s) exceeded 10000 events and were windowed to account.created + most recent events; see report.windowed/originalEventCount.`]
        : [])
    ]
  };
}

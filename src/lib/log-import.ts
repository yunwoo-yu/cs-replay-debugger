import { maskSensitiveText, sanitizeBody, stripSensitiveQuery } from '@replay-lens/sdk';
import { diffSnapshots } from './state-diff.ts';
import { sessionExportSchema, sessionSchema } from './types.ts';
import type { ConsoleLevel, Session, SessionEvent, UiSnapshot } from './types.ts';

/**
 * 외부 JSON 로그 임포트.
 *
 * 1) ReplayLens 세션 내보내기({ format: 'cs-replay-session', session }) → 그대로 복원
 * 2) Session 스키마와 동일한 객체 → 그대로 복원
 * 3) 일반 서비스 로그 배열([{ timestamp, level, message, method, url, status, durationMs }]) / NDJSON / pino 로그
 *    → 최선 노력 변환 (민감정보는 SDK 와 같은 규칙으로 마스킹)
 *    - 접근 로그(method+url)는 network 이벤트로, error/warn/info 는 console 이벤트로, Uncaught/Unhandled 는 error 이벤트로 옮긴다.
 */

export type ImportResult =
  | { ok: true; session: Session; kind: 'native' | 'generic'; summary: string }
  | { ok: false; error: string };

/** 상태 이벤트 1개를 포함해 스키마 상한 2000건을 넘지 않도록 하는 로그 이벤트 상한 */
export const MAX_IMPORTED_LOG_EVENTS = 1999;
const MIN_VALID_EPOCH_MS = Date.UTC(2000, 0, 1);
const MAX_VALID_EPOCH_MS = Date.UTC(2100, 0, 1);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampText(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

/** 초(10자리)·밀리초(13자리)·마이크로초(16자리)·나노초(19자리) epoch 를 ms 로 정규화하고 유효 범위로 제한 */
function normalizeEpoch(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const abs = Math.abs(value);
  let ms: number;
  if (abs >= 1e17) ms = value / 1e6; // nanoseconds
  else if (abs >= 1e14) ms = value / 1e3; // microseconds
  else if (abs >= 1e11) ms = value; // milliseconds
  else ms = value * 1000; // seconds
  if (!Number.isFinite(ms)) return null;
  const rounded = Math.round(ms);
  if (rounded < MIN_VALID_EPOCH_MS || rounded > MAX_VALID_EPOCH_MS) return null;
  return rounded;
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return normalizeEpoch(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return null;
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return normalizeEpoch(Number(trimmed));
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) return normalizeEpoch(parsed);
  }
  return null;
}

function pinoLevelName(level: number): string {
  if (level <= 10) return 'trace';
  if (level <= 20) return 'debug';
  if (level <= 30) return 'info';
  if (level <= 40) return 'warn';
  if (level <= 50) return 'error';
  return 'fatal';
}

/** 문자열 level 과 pino/bunyan 숫자 level(10~60) 을 소문자 이름으로 정규화 */
function normalizeLevel(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw === 'number' && Number.isFinite(raw)) return pinoLevelName(raw);
  const text = String(raw).trim().toLowerCase();
  if (/^\d+$/.test(text)) return pinoLevelName(Number(text));
  return text;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function pickFirst(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** 로컬 시간대 기준 표기 (예: 2026-12-19 10:00:00 (로컬 UTC+09:00)) */
function formatLocalDateTime(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '—';
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())} (로컬 UTC${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)})`;
}

type GenericConversion =
  | { ok: true; session: Session; omitted: number }
  | { ok: false; error: string };

function toSessionFromLogs(records: unknown[], label: string): GenericConversion {
  type EventDraft = { [K in SessionEvent['type']]: Omit<Extract<SessionEvent, { type: K }>, 'id'> }[SessionEvent['type']];
  interface Draft {
    abs: number;
    order: number;
    event: EventDraft;
  }
  const drafts: Draft[] = [];
  let invalidEntries = 0;
  let noTimestamp = 0;
  let noLevel = 0;
  let unsupportedLevel = 0;

  records.forEach((raw, index) => {
    if (!isRecord(raw)) {
      invalidEntries += 1;
      return;
    }
    const abs = parseTimestamp(pickFirst(raw, ['timestamp', 'ts', 'time', 'at', 'datetime', 'date']));
    if (abs === null) {
      noTimestamp += 1;
      return;
    }
    const level = normalizeLevel(pickFirst(raw, ['level', 'severity', 'logLevel']));
    const method = pickFirst(raw, ['method', 'httpMethod']);
    const url = pickFirst(raw, ['url', 'path', 'uri', 'endpoint']);
    const status = pickFirst(raw, ['status', 'statusCode', 'httpStatus']);
    const duration = pickFirst(raw, ['durationMs', 'duration', 'latency', 'elapsedMs', 'responseTime']);

    if (typeof method === 'string' && typeof url === 'string') {
      const statusNumber = toFiniteNumber(status);
      const durationNumber = toFiniteNumber(duration);
      drafts.push({
        abs,
        order: index,
        event: {
          t: 0,
          type: 'network',
          method: method.toUpperCase(),
          url: stripSensitiveQuery(url),
          status: statusNumber !== null ? statusNumber : null,
          durationMs: durationNumber !== null ? Math.max(0, durationNumber) : null,
          requestBody: typeof raw.requestBody === 'string' ? sanitizeBody(raw.requestBody) : null,
          responseBody: typeof raw.responseBody === 'string' ? sanitizeBody(raw.responseBody) : null,
          error: typeof raw.error === 'string' ? maskSensitiveText(raw.error) : null,
          transport: 'fetch',
        },
      });
      return;
    }

    const rawMessage = pickFirst(raw, ['message', 'msg', 'event', 'text']);
    let message: string;
    if (typeof rawMessage === 'string') message = maskSensitiveText(rawMessage);
    else {
      try {
        message = maskSensitiveText(JSON.stringify(raw));
      } catch {
        message = '[unserializable log]';
      }
    }

    if (level === 'error' || level === 'fatal' || level === 'critical' || level === 'err') {
      if (/uncaught/i.test(message)) {
        drafts.push({ abs, order: index, event: { t: 0, type: 'error', kind: 'uncaught', message } });
      } else if (/unhandled/i.test(message)) {
        drafts.push({ abs, order: index, event: { t: 0, type: 'error', kind: 'unhandledrejection', message } });
      } else {
        drafts.push({ abs, order: index, event: { t: 0, type: 'console', level: 'error', message } });
      }
    } else if (level === 'warn' || level === 'warning') {
      drafts.push({ abs, order: index, event: { t: 0, type: 'console', level: 'warn', message } });
    } else if (level === 'info' || level === 'notice' || level === 'information') {
      drafts.push({ abs, order: index, event: { t: 0, type: 'console', level: 'info' satisfies ConsoleLevel, message } });
    } else if (level === '') {
      noLevel += 1;
    } else {
      unsupportedLevel += 1;
    }
  });

  if (drafts.length === 0) {
    const reasons: string[] = [];
    if (invalidEntries > 0) reasons.push(`객체 아님 ${invalidEntries}건`);
    if (noTimestamp > 0) reasons.push(`timestamp 없음/범위 밖 ${noTimestamp}건`);
    if (noLevel > 0) reasons.push(`level 없음 ${noLevel}건`);
    if (unsupportedLevel > 0) reasons.push(`지원하지 않는 level ${unsupportedLevel}건`);
    return {
      ok: false,
      error: `로그 배열에서 변환할 항목을 찾지 못했습니다${reasons.length > 0 ? ` (${reasons.join(' · ')})` : ''}. 각 항목에 timestamp 와 level(또는 method+url)이 있어야 합니다.`,
    };
  }

  const skipped = invalidEntries + noTimestamp + noLevel + unsupportedLevel;
  const sorted = drafts.sort((a, b) => a.abs - b.abs || a.order - b.order);
  const omitted = Math.max(0, sorted.length - MAX_IMPORTED_LOG_EVENTS);
  const kept = omitted > 0 ? sorted.slice(-MAX_IMPORTED_LOG_EVENTS) : sorted;
  const events: SessionEvent[] = kept.map(
    (draft, index) =>
      ({ ...draft.event, id: `log-${String(index + 1).padStart(3, '0')}`, t: Math.max(0, draft.abs - kept[0]!.abs) }) as SessionEvent,
  );

  const minAbs = kept[0]!.abs;
  const maxAbs = kept[kept.length - 1]!.abs;
  let errorCount = 0;
  let networkCount = 0;
  let consoleCount = 0;
  for (const event of events) {
    if (event.type === 'network') {
      networkCount += 1;
    }
    if (event.type === 'console') {
      consoleCount += 1;
      if (event.level === 'error') errorCount += 1;
    }
    if (event.type === 'error') errorCount += 1;
  }

  const fields: Record<string, string> = {
    출처: label,
    '수집 구간': formatLocalDateTime(minAbs),
    '로그 항목': `${events.length}건 (네트워크 ${networkCount} · 콘솔 ${consoleCount} · 오류 ${errorCount})`,
  };
  if (skipped > 0) fields['제외 항목'] = `${skipped}건`;
  if (omitted > 0) fields['건수 상한'] = `최근 ${MAX_IMPORTED_LOG_EVENTS}건만 유지 (${omitted}건 생략)`;

  const initialState: UiSnapshot = {
    screen: '외부 로그',
    path: '/',
    fields,
    flags: [],
  };
  const startSnapshot: UiSnapshot = {
    ...initialState,
    fields: { ...initialState.fields, '임포트 상태': '외부 로그를 타임라인으로 변환했습니다' },
  };

  const stateEvent: SessionEvent = {
    id: 'log-state-1',
    t: 0,
    type: 'state',
    snapshot: startSnapshot,
    diff: diffSnapshots(null, startSnapshot),
  };

  const scenarioBase = `업로드한 외부 로그 파일(${label})을 타임라인으로 변환했습니다. 변환 ${events.length}건, 제외 ${skipped}건.`;
  const scenario = clampText(
    omitted > 0 ? `${scenarioBase} 이벤트 2000건 상한으로 최근 ${MAX_IMPORTED_LOG_EVENTS}건만 유지(${omitted}건 생략).` : scenarioBase,
    600,
  );

  const draftSession: Session = {
    id: `imported-log-${Date.now().toString(36)}`,
    title: clampText(`외부 로그 — ${label}`, 240),
    appName: '외부 서비스 로그',
    category: '로그 임포트',
    tags: ['imported', 'external-log'],
    scenario,
    startedAt: new Date(minAbs).toISOString(),
    durationMs: Math.max(0, maxAbs - minAbs),
    env: { url: '/', source: 'imported' },
    initialState,
    events: [stateEvent, ...events],
  };

  const parsed = sessionSchema.safeParse(draftSession);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error: `변환된 세션이 스키마와 맞지 않습니다${issue ? ` (${issue.path.join('.')}: ${issue.message})` : ''}.`,
    };
  }
  return { ok: true, session: parsed.data, omitted };
}

function tryParseNdjson(text: string): unknown[] | null {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (lines.length === 0) return null;
  const out: unknown[] = [];
  for (const line of lines) {
    try {
      out.push(JSON.parse(line) as unknown);
    } catch {
      return null;
    }
  }
  return out;
}

function importSessionFromJsonUnsafe(text: string, fileName: string): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text) as unknown;
  } catch {
    const ndjson = tryParseNdjson(text);
    if (!ndjson) {
      return { ok: false, error: 'JSON 파일을 해석할 수 없습니다. 형식이 올바른지 확인해 주세요(NDJSON 줄 단위 형식도 지원합니다).' };
    }
    data = ndjson;
  }

  // 1) 네이티브 내보내기 포맷
  const wrapped = sessionExportSchema.safeParse(data);
  if (wrapped.success) {
    return {
      ok: true,
      session: wrapped.data.session,
      kind: 'native',
      summary: `ReplayLens 세션 "${wrapped.data.session.title}"을(를) 불러왔습니다 (이벤트 ${wrapped.data.session.events.length}개).`,
    };
  }

  // 2) Session 객체 직접
  const direct = sessionSchema.safeParse(data);
  if (direct.success) {
    return {
      ok: true,
      session: direct.data,
      kind: 'native',
      summary: `세션 "${direct.data.title}"을(를) 불러왔습니다 (이벤트 ${direct.data.events.length}개).`,
    };
  }

  // 3) 일반 로그 배열 / { logs: [...] } / { events: [...] }
  let records: unknown[] | null = null;
  if (Array.isArray(data)) records = data;
  else if (isRecord(data)) {
    const candidate = data.logs ?? data.events ?? data.records ?? data.items;
    if (Array.isArray(candidate)) records = candidate;
  }
  if (records) {
    const converted = toSessionFromLogs(records, fileName);
    if (!converted.ok) return { ok: false, error: converted.error };
    const summary = `외부 로그 ${records.length}건을 세션으로 변환했습니다 (${converted.session.events.length - 1}개 이벤트).`;
    return { ok: true, session: converted.session, kind: 'generic', summary };
  }

  if (isRecord(data) && data.format === 'cs-replay-session') {
    const issues = wrapped.error?.issues?.[0];
    return {
      ok: false,
      error: `세션 파일 형식이 스키마와 맞지 않습니다${issues ? ` (${issues.path.join('.')}: ${issues.message})` : ''}.`,
    };
  }

  return {
    ok: false,
    error: 'ReplayLens 세션 파일이나 일반 JSON 로그 배열([{timestamp, level, message}, ...])이 아닙니다.',
  };
}

export function importSessionFromJson(text: string, fileName = 'uploaded.json'): ImportResult {
  try {
    return importSessionFromJsonUnsafe(text, fileName);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `로그를 변환하는 중 오류가 발생했습니다 (${detail}).` };
  }
}

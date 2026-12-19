/**
 * ReplayLens SDK — Zero-dependency browser session recorder.
 *
 * React·프레임워크·런타임 라이브러리에 의존하지 않는 순수 TypeScript 모듈이다.
 * `createSessionRecorder()`로 브라우저 세션을 기록하고, `exportSessionJson()` /
 * `downloadSessionJson()`으로 내보낸 JSON을 ReplayLens 뷰어에 올려 리플레이·진단한다.
 */
export { createRecorder, createSessionRecorder } from './recorder.ts';
export type { FetchLike, RecorderHandle, RecorderOptions } from './recorder.ts';

export {
  BEACON_MAX_BYTES,
  DEFAULT_AUTO_REPORT_COOLDOWN_MS,
  DEFAULT_AUTO_REPORT_TRIGGERS,
  PENDING_SESSIONS_KEY,
  PENDING_SESSIONS_MAX_BYTES,
  PENDING_SESSIONS_MAX_ENTRIES,
  clearPendingSessions,
  enqueuePendingSession,
  flushPendingSessions,
  readPendingSessions,
  sendSession,
} from './auto-report.ts';
export type {
  AutoReportOptions,
  AutoReportTrigger,
  FlushPendingOptions,
  PendingQueueOptions,
  PendingSessionEntry,
  SendSessionOptions,
  SessionSendError,
} from './auto-report.ts';

export {
  REDACTED,
  formatConsoleArgs,
  isSensitiveInputElement,
  isSensitiveKey,
  maskFormEncoded,
  maskSensitiveText,
  maskSensitiveValue,
  maskValue,
  sanitizeBody,
  stripSensitiveQuery,
} from './masking.ts';

export { diffSnapshots, flattenSnapshot, labelForStatePath } from './state-diff.ts';

export {
  buildSessionExport,
  downloadSessionJson,
  downloadTextWithFallback,
  exportSessionJson,
  exportSessionJsonCompact,
  isInAppBrowser,
  sessionFileName,
  slugifyForFilename,
} from './session-export.ts';
export type { DownloadResult } from './session-export.ts';

export type {
  ClickEvent,
  ConsoleEvent,
  ConsoleLevel,
  DiffKind,
  ErrorEvent,
  InputEvent,
  NetworkEvent,
  RouteEvent,
  Session,
  SessionEnv,
  SessionEvent,
  SessionExport,
  StateDiffEntry,
  StateEvent,
  UiSnapshot,
} from './types.ts';

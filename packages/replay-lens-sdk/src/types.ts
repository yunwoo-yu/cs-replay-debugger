/**
 * ReplayLens SDK 공용 타입.
 *
 * 런타임 의존성 없는 순수 TypeScript 타입만 정의한다. ReplayLens 앱의 Zod 스키마
 * (`src/lib/types.ts`)와 구조적으로 동일하며, `src/lib/types.ts`의 컴파일 타임 검사로
 * 두 정의가 어긋나지 않는지 보장한다.
 */

export interface UiSnapshot {
  /** 사람이 읽는 화면 이름 (예: "납부 결과 확인") */
  screen: string;
  /** SPA 라우트 경로 (예: "/donate/complete") */
  path?: string;
  /** 화면에 표시된 라벨 → 값 */
  fields: Record<string, string>;
  /** 'toast: ...', 'banner: ...', 'tab: ...' 같은 화면 상태 표식 */
  flags: string[];
}

export type DiffKind = 'added' | 'removed' | 'changed';

export interface StateDiffEntry {
  path: string;
  label: string;
  before: string | null;
  after: string | null;
  kind: DiffKind;
}

export type ConsoleLevel = 'error' | 'warn' | 'info' | 'log';

export interface ClickEvent {
  id: string;
  t: number;
  type: 'click';
  label: string;
  target?: string;
}

export interface InputEvent {
  id: string;
  t: number;
  type: 'input';
  field: string;
  label: string;
  value: string;
  sensitive: boolean;
}

export interface RouteEvent {
  id: string;
  t: number;
  type: 'route';
  path: string;
}

export interface NetworkEvent {
  id: string;
  t: number;
  type: 'network';
  method: string;
  url: string;
  /** null 이면 아직 진행 중(또는 중단됨) */
  status: number | null;
  durationMs: number | null;
  requestBody?: string | null;
  responseBody?: string | null;
  /** 기록 허용 목록에 포함된 요청 헤더 (민감 헤더 값은 마스킹) */
  requestHeaders?: Record<string, string> | null;
  error?: string | null;
  transport?: 'fetch' | 'xhr';
}

export interface ConsoleEvent {
  id: string;
  t: number;
  type: 'console';
  level: ConsoleLevel;
  message: string;
}

export interface ErrorEvent {
  id: string;
  t: number;
  type: 'error';
  kind: 'uncaught' | 'unhandledrejection';
  message: string;
  stack?: string;
}

export interface StateEvent {
  id: string;
  t: number;
  type: 'state';
  snapshot: UiSnapshot;
  diff: StateDiffEntry[];
}

export type SessionEvent = ClickEvent | InputEvent | RouteEvent | NetworkEvent | ConsoleEvent | ErrorEvent | StateEvent;

export interface SessionEnv {
  url: string;
  browser?: string;
  viewport?: string;
  device?: string;
  appVersion?: string;
  userId?: string;
  source?: 'prerecorded' | 'live' | 'imported';
}

export interface Session {
  id: string;
  title: string;
  appName: string;
  category: string;
  tags: string[];
  /** CS/운영팀이 실제로 받은 제보 문장 */
  scenario: string;
  startedAt: string;
  durationMs: number;
  env: SessionEnv;
  initialState: UiSnapshot;
  events: SessionEvent[];
}

/** 세션 JSON 내보내기/가져오기 래퍼 (외부 로그 파일과 구분하기 위한 식별자 포함) */
export interface SessionExport {
  format: 'cs-replay-session';
  version: 1;
  exportedAt: string;
  session: Session;
}

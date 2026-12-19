import { useMemo } from 'react';
import { detectFindings, summarizeFindings } from '../lib/detector.ts';
import { RULE_COLORS, formatClock } from '../lib/format.ts';
import type { ReceivedSessionItem } from '../lib/sessions-client.ts';
import type { FindingRule, Session } from '../lib/types.ts';
import { IconRecord, IconRestart, IconTerminal, IconUpload } from './icons.tsx';

interface LibraryViewProps {
  sessions: Session[];
  onOpen: (session: Session) => void;
  onStartSandbox: () => void;
  onUploadClick: () => void;
  onLoadSampleLog: () => void;
  loadingSample?: boolean;
  /** SDK autoReport.endpoint 로 POST /api/sessions 에 수신된 최근 세션 */
  receivedSessions?: ReceivedSessionItem[];
  onOpenReceived?: (session: Session) => void;
  onRefreshReceived?: () => void;
  refreshingReceived?: boolean;
}

const RULE_SHORT: Record<FindingRule, string> = {
  auth_failure: '401 인증 실패',
  server_error: '5xx 서버 오류',
  client_error: '4xx 요청 거절',
  duplicate_request: '중복 요청',
  network_delay: '응답 지연',
  state_mismatch: '상태 불일치',
  unhandled_error: 'Unhandled Error',
};

function formatStarted(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getMonth() + 1}월 ${date.getDate()}일 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function LibraryView({
  sessions,
  onOpen,
  onStartSandbox,
  onUploadClick,
  onLoadSampleLog,
  loadingSample,
  receivedSessions = [],
  onOpenReceived,
  onRefreshReceived,
  refreshingReceived = false,
}: LibraryViewProps) {
  const cards = useMemo(
    () =>
      sessions.map((session) => {
        const findings = detectFindings(session);
        const counts = summarizeFindings(findings);
        return { session, findings, counts };
      }),
    [sessions],
  );

  return (
    <div className="scroll-thin mx-auto h-full w-full max-w-[1120px] overflow-y-auto px-4 py-8 md:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight text-ink">장애 세션</h1>
          <p className="mt-1 text-[13px] text-muted">
            세션을 열면 타임라인 리플레이와 규칙 엔진·AI 진단이 바로 시작됩니다.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onStartSandbox}
            className="flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-accent-2"
          >
            <IconRecord size={10} />
            직접 장애 내보기
          </button>
          <button
            type="button"
            onClick={onUploadClick}
            className="flex items-center gap-1.5 rounded-md border border-line-2 bg-panel px-3 py-1.5 text-[12.5px] font-medium text-ink transition hover:border-ink"
          >
            <IconUpload size={13} />
            JSON 열기
          </button>
        </div>
      </header>

      <section className="mt-5">
        <div className="flex items-center justify-between px-1 pb-2 text-[11px] text-dim">
          <span>사전 녹화 세션 {sessions.length}종</span>
          <span className="hidden sm:inline">모든 업체명·계정·주문번호는 허구 · 민감값 [REDACTED] 마스킹</span>
        </div>
        <div className="border-t border-line">
          {cards.map(({ session, findings, counts }) => {
            const ruleEntries = Object.entries(counts) as Array<[FindingRule, number]>;
            return (
              <button
                key={session.id}
                type="button"
                onClick={() => onOpen(session)}
                aria-label={`세션 열기: ${session.title}`}
                className="group flex w-full flex-col gap-2 border-b border-line bg-panel px-4 py-4 text-left transition hover:bg-panel-2 sm:flex-row sm:items-start sm:gap-6"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-dim">
                    <span className="font-medium text-muted">{session.appName}</span>
                    <span>·</span>
                    <span>{session.category}</span>
                    <span>·</span>
                    <span>사전 녹화</span>
                  </div>
                  <h3 className="mt-1 text-[14px] font-semibold leading-snug text-ink">{session.title}</h3>
                  <p className="mt-1 line-clamp-1 text-[12px] text-muted">“{session.scenario}”</p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 sm:w-[300px] sm:flex-col sm:items-end">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 sm:justify-end">
                    {ruleEntries.map(([rule, count]) => (
                      <span
                        key={rule}
                        className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                          rule === 'client_error' || rule === 'network_delay' ? 'text-warn' : 'text-danger'
                        }`}
                      >
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: RULE_COLORS[rule] }} />
                        {RULE_SHORT[rule]} {count}
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-dim sm:justify-end">
                    <span>탐지 {findings.length}건</span>
                    <span>·</span>
                    <span className="font-mono">{formatClock(session.durationMs)}</span>
                    <span>·</span>
                    <span>이벤트 {session.events.length}개</span>
                    <span>·</span>
                    <span>{formatStarted(session.startedAt)}</span>
                    <span className="ml-1 font-medium text-ink opacity-0 transition group-hover:opacity-100">열기 →</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className="mt-8 border-t border-line pt-5" data-testid="received-sessions">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[13px] font-semibold text-ink">서버로 수신된 세션</h2>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              SDK <code className="rounded bg-panel-2 px-1 font-mono text-[10.5px] text-ink">autoReport.endpoint: '/api/sessions'</code> 로
              자동 전송된 최근 세션입니다(서버 메모리에 최대 10건 보관).
            </p>
          </div>
          {onRefreshReceived && (
            <button
              type="button"
              data-testid="refresh-received-sessions"
              onClick={onRefreshReceived}
              disabled={refreshingReceived}
              className="flex items-center gap-1.5 rounded-md border border-line-2 bg-panel px-2.5 py-1.5 text-[11.5px] font-medium text-ink transition hover:border-ink disabled:opacity-50"
            >
              <IconRestart size={12} /> {refreshingReceived ? '불러오는 중…' : '새로고침'}
            </button>
          )}
        </div>
        {receivedSessions.length === 0 ? (
          <p className="mt-3 border border-dashed border-line-2 px-3 py-2.5 text-[11.5px] text-dim">
            아직 수신된 세션이 없습니다. 내 앱에 SDK를 붙이고 장애가 발생하면 이 목록에 자동으로 나타납니다.
          </p>
        ) : (
          <div className="mt-3 border-t border-line">
            {receivedSessions.map((item, index) => {
              const { session } = item;
              const findings = detectFindings(session);
              const counts = summarizeFindings(findings);
              const ruleEntries = Object.entries(counts) as Array<[FindingRule, number]>;
              return (
                <button
                  key={`${session.id}-${item.receivedAt}-${index}`}
                  type="button"
                  data-testid="received-session-card"
                  onClick={() => (onOpenReceived ?? onOpen)(session)}
                  aria-label={`수신 세션 열기: ${session.title}`}
                  className="group flex w-full items-center gap-3 border-b border-line bg-panel px-4 py-3 text-left transition hover:bg-panel-2"
                >
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-[13px] font-semibold text-ink">{session.title}</h3>
                    <p className="mt-0.5 truncate text-[11px] text-muted">
                      {session.appName} · 이벤트 {session.events.length}개 · {formatClock(session.durationMs)} · 수신{' '}
                      {item.receivedAt ? formatStarted(item.receivedAt) : '—'}
                    </p>
                  </div>
                  <div className="hidden shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 sm:flex">
                    {ruleEntries.map(([rule, count]) => (
                      <span
                        key={rule}
                        className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                          rule === 'client_error' || rule === 'network_delay' ? 'text-warn' : 'text-danger'
                        }`}
                      >
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: RULE_COLORS[rule] }} />
                        {RULE_SHORT[rule]} {count}
                      </span>
                    ))}
                  </div>
                  <span className="shrink-0 text-[11px] font-medium text-ink opacity-0 transition group-hover:opacity-100">열기 →</span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section className="mt-8 border-t border-line pt-5">
        <h2 className="text-[13px] font-semibold text-ink">내 로그로 진단해 보기</h2>
        <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-muted">
          ReplayLens 세션 JSON뿐 아니라{' '}
          <code className="rounded bg-panel-2 px-1 font-mono text-[11px] text-ink">[{'{"timestamp","level","message"}'}]</code> 형태의 일반 서비스
          로그 배열도 타임라인 세션으로 변환해 같은 규칙 엔진·AI 진단을 적용합니다. 또는 JSON 파일을 화면 아무 곳에나 드래그&amp;드롭하세요.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onUploadClick}
            className="flex items-center gap-1.5 rounded-md border border-line-2 bg-panel px-2.5 py-1.5 text-[12px] font-medium text-ink transition hover:border-ink"
          >
            <IconUpload size={13} /> 파일 선택
          </button>
          <button
            type="button"
            onClick={onLoadSampleLog}
            disabled={loadingSample}
            className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium text-muted transition hover:bg-panel-2 hover:text-ink disabled:opacity-50"
          >
            <IconTerminal size={13} /> {loadingSample ? '불러오는 중…' : '외부 로그 예시 열기'}
          </button>
        </div>
      </section>

      <p className="mt-8 border-t border-line pt-4 text-[11px] leading-relaxed text-dim">
        세션은 브라우저 안에서만 처리되며 서버에 저장하지 않습니다 · Gemini API 키가 없어도 규칙 엔진 기반 결정론적 진단으로 동작합니다.
      </p>
    </div>
  );
}

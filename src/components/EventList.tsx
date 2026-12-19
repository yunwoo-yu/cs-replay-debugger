import { useEffect, useRef } from 'react';
import { RULE_LABELS, describeEvent, eventTone, formatClock, formatDuration, shortUrl, stateEventSummary } from '../lib/format.ts';
import type { Finding, NetworkEvent, Session, SessionEvent } from '../lib/types.ts';

interface EventListProps {
  session: Session;
  time: number;
  selectedEventId: string | null;
  findings: Finding[];
  onSelect: (event: SessionEvent) => void;
}

function prettyBody(body: string | null | undefined): string {
  if (!body) return '—';
  try {
    return JSON.stringify(JSON.parse(body) as unknown, null, 2);
  } catch {
    return body;
  }
}

function StatusPill({ event }: { event: NetworkEvent }) {
  const tone = event.status === null ? 'pending' : event.status === 0 || event.status >= 500 ? 'bad' : event.status >= 400 ? 'warn' : 'ok';
  const label = event.status === null ? '진행 중' : event.status === 0 ? 'ERR' : String(event.status);
  const classes =
    tone === 'ok'
      ? 'text-muted'
      : tone === 'warn'
        ? 'text-warn'
        : tone === 'bad'
          ? 'text-danger'
          : 'text-dim';
  return <span className={`font-mono text-[10px] font-semibold ${classes}`}>{label}</span>;
}

function EventDetail({ event }: { event: SessionEvent }) {
  if (event.type === 'network') {
    return (
      <div className="mt-1.5 border-l-2 border-line-2 pl-3 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[10.5px] font-semibold text-muted">{event.method}</span>
          <span className="break-all font-mono text-[11px] text-ink">{event.url}</span>
        </div>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[10.5px] text-muted">
          <span>상태 <strong className="text-ink">{event.status === null ? '진행 중' : event.status === 0 ? '오류' : event.status}</strong></span>
          <span>소요 <strong className="text-ink">{formatDuration(event.durationMs)}</strong></span>
          <span>시작 <strong className="text-ink">{formatClock(event.t)}</strong></span>
          {event.transport && <span>전송 <strong className="text-ink">{event.transport.toUpperCase()}</strong></span>}
          {event.error && <span className="text-danger">오류: {event.error}</span>}
        </div>
        {event.requestBody && (
          <div className="mt-2">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-dim">Request Body</p>
            <pre className="scroll-thin max-h-28 overflow-auto whitespace-pre-wrap break-all border border-line bg-panel-2 p-2 font-mono text-[10.5px] leading-relaxed text-ink">
              {prettyBody(event.requestBody)}
            </pre>
          </div>
        )}
        {event.responseBody && (
          <div className="mt-2">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-dim">Response Body</p>
            <pre className="scroll-thin max-h-36 overflow-auto whitespace-pre-wrap break-all border border-line bg-panel-2 p-2 font-mono text-[10.5px] leading-relaxed text-ink">
              {prettyBody(event.responseBody)}
            </pre>
          </div>
        )}
        {[event.requestBody, event.responseBody].some((body) => /\[REDACTED\]|%5BREDACTED%5D/i.test(body ?? '')) && (
          <p className="mt-1.5 text-[10px] text-ok">● 민감정보는 리코더 단계에서 [REDACTED] 로 마스킹되어 저장되었습니다.</p>
        )}
      </div>
    );
  }
  if (event.type === 'error') {
    return (
      <div className="mt-1.5 border-l-2 border-danger pl-3 text-[11px]">
        <p className="font-semibold text-danger">
          {event.kind === 'uncaught' ? 'Uncaught Error' : 'Unhandled Promise Rejection'}
        </p>
        <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed text-ink">{event.message}</pre>
        {event.stack && (
          <pre className="scroll-thin mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-all border border-line bg-panel-2 p-2 font-mono text-[10px] text-muted">
            {event.stack}
          </pre>
        )}
      </div>
    );
  }
  if (event.type === 'state') {
    return (
      <div className="mt-1.5 border-l-2 border-line-2 pl-3 text-[11px]">
        <p className="text-[10.5px] text-muted">
          화면 <strong className="text-ink">{event.snapshot.screen}</strong>
          {event.snapshot.path ? <span className="font-mono text-dim"> · {event.snapshot.path}</span> : null}
        </p>
        {event.diff.length > 0 ? (
          <div className="mt-1.5 space-y-1">
            {event.diff.map((entry) => (
              <div key={`${entry.path}-${entry.kind}`} className="flex flex-wrap items-baseline gap-1.5 text-[11px]">
                <span className="text-muted">{entry.label}</span>
                {entry.before !== null && <span className="text-danger/75 line-through">{entry.before || '(빈 값)'}</span>}
                {entry.after !== null && <span className="font-medium text-ink">→ {entry.after || '(빈 값)'}</span>}
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-[10.5px] text-dim">초기 스냅샷 (변경 없음)</p>
        )}
        <dl className="mt-2 grid grid-cols-1 gap-x-4 border-t border-line pt-1.5 sm:grid-cols-2">
          {Object.entries(event.snapshot.fields).map(([key, value]) => (
            <div key={key} className="flex gap-1 py-0.5 text-[10.5px]">
              <dt className="text-dim">{key}:</dt>
              <dd className="text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        {event.snapshot.flags.length > 0 && <p className="mt-1 break-all text-[10.5px] text-warn">flags · {event.snapshot.flags.join(' / ')}</p>}
      </div>
    );
  }
  if (event.type === 'console') {
    return (
      <div className="mt-1.5 border-l-2 border-line-2 pl-3 text-[11px]">
        <pre className="whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed text-ink">{event.message}</pre>
      </div>
    );
  }
  if (event.type === 'click') {
    return (
      <div className="mt-1.5 border-l-2 border-line-2 pl-3 text-[11px] text-muted">
        대상 요소 <code className="font-mono text-[10.5px] text-ink">{event.target ?? event.label}</code>
      </div>
    );
  }
  if (event.type === 'input') {
    return (
      <div className="mt-1.5 border-l-2 border-line-2 pl-3 text-[11px] text-muted">
        필드 <code className="font-mono text-[10.5px] text-ink">{event.field}</code> · 값{' '}
        <code className="font-mono text-[10.5px] text-ink">{event.value}</code>
        {event.sensitive && <span className="ml-2 text-ok">민감 필드 자동 마스킹</span>}
      </div>
    );
  }
  return (
    <div className="mt-1.5 border-l-2 border-line-2 pl-3 text-[11px] text-muted">
      라우트 <code className="font-mono text-[10.5px] text-ink">{event.path}</code>
    </div>
  );
}

export function EventList({ session, time, selectedEventId, findings, onSelect }: EventListProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const findingsByEvent = new Map<string, Finding[]>();
  for (const finding of findings) {
    const list = findingsByEvent.get(finding.eventId) ?? [];
    list.push(finding);
    findingsByEvent.set(finding.eventId, list);
  }

  useEffect(() => {
    if (!selectedEventId) return;
    const el = document.getElementById(`event-row-${selectedEventId}`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }, [selectedEventId]);

  const pastCount = session.events.filter((event) => event.t <= time).length;

  return (
    <section className="flex max-h-[400px] min-h-[220px] flex-1 flex-col overflow-hidden bg-panel xl:max-h-none">
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="text-[12px] font-semibold text-ink">이벤트 타임라인</span>
        <span className="ml-auto text-[10.5px] text-dim">
          현재 시점까지 {pastCount} / 전체 {session.events.length}개
        </span>
      </header>
      <div ref={listRef} className="scroll-thin min-h-0 flex-1 overflow-y-auto" data-testid="event-list">
        {session.events.map((event) => {
          const future = event.t > time;
          const selected = event.id === selectedEventId;
          const eventFindings = findingsByEvent.get(event.id) ?? [];
          const isNetwork = event.type === 'network';
          return (
            <div key={event.id} id={`event-row-${event.id}`} className={`border-b border-line ${selected ? 'bg-panel-2' : ''}`}>
              <button
                type="button"
                onClick={() => onSelect(event)}
                aria-expanded={selected}
                className={`flex w-full items-start gap-2 px-3 py-1.5 text-left transition hover:bg-panel-2 ${future ? 'opacity-40' : ''} ${
                  selected ? 'bg-panel-2' : ''
                }`}
              >
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: eventTone(event) }} />
                <span className="w-10 shrink-0 pt-px font-mono text-[10.5px] tabular-nums text-dim">{formatClock(event.t)}</span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-[12px] ${event.type === 'error' ? 'font-medium text-danger' : 'text-ink'}`}>
                    {describeEvent(event)}
                  </span>
                  {isNetwork && (
                    <span className="mt-0.5 block truncate font-mono text-[10px] text-dim">
                      {event.method} {shortUrl(event.url)} · {formatDuration(event.durationMs)}
                    </span>
                  )}
                  {event.type === 'state' && event.diff.length > 0 && (
                    <span className="mt-0.5 block truncate text-[10px] text-dim">{stateEventSummary(event)}</span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 pt-px">
                  {eventFindings.slice(0, 2).map((finding) => (
                    <span key={finding.id} title={`${RULE_LABELS[finding.rule]}: ${finding.title}`} className="text-[10px] font-bold text-danger">
                      !
                    </span>
                  ))}
                  {isNetwork && <StatusPill event={event} />}
                  {event.type === 'console' && (
                    <span className={`text-[9.5px] font-semibold ${event.level === 'error' ? 'text-danger' : 'text-warn'}`}>{event.level}</span>
                  )}
                </span>
              </button>
              {selected && (
                <div className="px-3 pb-3 pl-[52px]">
                  <EventDetail event={event} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

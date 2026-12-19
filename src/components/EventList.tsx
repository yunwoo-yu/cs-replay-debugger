import { useEffect, useRef } from 'react';
import { RULE_COLORS, RULE_LABELS, describeEvent, eventTone, formatClock, formatDuration, shortUrl, stateEventSummary } from '../lib/format.ts';
import type { Finding, NetworkEvent, Session, SessionEvent } from '../lib/types.ts';
import { IconTerminal } from './icons.tsx';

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
      ? 'border-sky-400/30 bg-sky-400/10 text-sky-300'
      : tone === 'warn'
        ? 'border-amber-400/30 bg-amber-400/10 text-amber-300'
        : tone === 'bad'
          ? 'border-rose-400/40 bg-rose-400/10 text-rose-300'
          : 'border-line-2 bg-panel-2 text-dim';
  return <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${classes}`}>{label}</span>;
}

function EventDetail({ event }: { event: SessionEvent }) {
  if (event.type === 'network') {
    return (
      <div className="mt-1.5 space-y-2 rounded-lg border border-line bg-canvas/70 p-2.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-sky-300">{event.method}</span>
          <span className="break-all font-mono text-[11px] text-ink">{event.url}</span>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10.5px] text-muted">
          <span>상태 <strong className="text-ink">{event.status === null ? '진행 중' : event.status === 0 ? '오류' : event.status}</strong></span>
          <span>소요 <strong className="text-ink">{formatDuration(event.durationMs)}</strong></span>
          <span>시작 <strong className="text-ink">{formatClock(event.t)}</strong></span>
          {event.transport && <span>전송 <strong className="text-ink">{event.transport.toUpperCase()}</strong></span>}
          {event.error && <span className="text-rose-300">오류: {event.error}</span>}
        </div>
        {event.requestBody && (
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-dim">Request Body</p>
            <pre className="scroll-thin max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line bg-panel p-2 font-mono text-[10.5px] leading-relaxed text-slate-200">
              {prettyBody(event.requestBody)}
            </pre>
          </div>
        )}
        {event.responseBody && (
          <div>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-dim">Response Body</p>
            <pre className="scroll-thin max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line bg-panel p-2 font-mono text-[10.5px] leading-relaxed text-slate-200">
              {prettyBody(event.responseBody)}
            </pre>
          </div>
        )}
        {(event.requestBody ?? event.responseBody ?? '').includes('[REDACTED]') && (
          <p className="text-[10px] text-emerald-300/80">● 민감정보는 리코더 단계에서 [REDACTED] 로 마스킹되어 저장되었습니다.</p>
        )}
      </div>
    );
  }
  if (event.type === 'error') {
    return (
      <div className="mt-1.5 space-y-1 rounded-lg border border-rose-400/30 bg-rose-950/30 p-2.5 text-[11px]">
        <p className="font-semibold text-rose-200">
          {event.kind === 'uncaught' ? 'Uncaught Error' : 'Unhandled Promise Rejection'}
        </p>
        <pre className="whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed text-rose-100/90">{event.message}</pre>
        {event.stack && (
          <pre className="scroll-thin max-h-24 overflow-auto whitespace-pre-wrap break-all rounded border border-rose-400/20 bg-canvas/60 p-2 font-mono text-[10px] text-rose-100/70">
            {event.stack}
          </pre>
        )}
      </div>
    );
  }
  if (event.type === 'state') {
    return (
      <div className="mt-1.5 space-y-2 rounded-lg border border-line bg-canvas/70 p-2.5 text-[11px]">
        <p className="text-[10.5px] text-muted">
          화면 <strong className="text-ink">{event.snapshot.screen}</strong>
          {event.snapshot.path ? <span className="font-mono text-dim"> · {event.snapshot.path}</span> : null}
        </p>
        {event.diff.length > 0 ? (
          <div className="space-y-1">
            {event.diff.map((entry) => (
              <div key={`${entry.path}-${entry.kind}`} className="flex flex-wrap items-baseline gap-1.5 text-[11px]">
                <span className="text-muted">{entry.label}</span>
                {entry.before !== null && <span className="text-rose-300/80 line-through">{entry.before || '(빈 값)'}</span>}
                {entry.after !== null && <span className="font-medium text-emerald-300">→ {entry.after || '(빈 값)'}</span>}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[10.5px] text-dim">초기 스냅샷 (변경 없음)</p>
        )}
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          {Object.entries(event.snapshot.fields).map(([key, value]) => (
            <div key={key} className="rounded border border-line/70 bg-panel/60 px-2 py-1 text-[10.5px]">
              <span className="text-dim">{key}: </span>
              <span className="text-ink">{value}</span>
            </div>
          ))}
        </div>
        {event.snapshot.flags.length > 0 && <p className="break-all text-[10.5px] text-amber-200/80">flags · {event.snapshot.flags.join(' / ')}</p>}
      </div>
    );
  }
  if (event.type === 'console') {
    return (
      <div className="mt-1.5 rounded-lg border border-line bg-canvas/70 p-2.5 text-[11px]">
        <pre className="whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed text-slate-200">{event.message}</pre>
      </div>
    );
  }
  if (event.type === 'click') {
    return (
      <div className="mt-1.5 rounded-lg border border-line bg-canvas/70 p-2.5 text-[11px] text-muted">
        대상 요소 <code className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[10.5px] text-sky-300">{event.target ?? event.label}</code>
      </div>
    );
  }
  if (event.type === 'input') {
    return (
      <div className="mt-1.5 rounded-lg border border-line bg-canvas/70 p-2.5 text-[11px] text-muted">
        필드 <code className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[10.5px] text-sky-300">{event.field}</code> · 값{' '}
        <code className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[10.5px] text-ink">{event.value}</code>
        {event.sensitive && <span className="ml-2 text-emerald-300">민감 필드 자동 마스킹</span>}
      </div>
    );
  }
  return (
    <div className="mt-1.5 rounded-lg border border-line bg-canvas/70 p-2.5 text-[11px] text-muted">
      라우트 <code className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[10.5px] text-violet-300">{event.path}</code>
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
    <section className="flex max-h-[440px] min-h-[260px] flex-1 flex-col overflow-hidden rounded-xl border border-line bg-panel xl:max-h-none">
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
          <IconTerminal size={13} className="text-emerald-400" />
          이벤트 타임라인
        </span>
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
            <div key={event.id} id={`event-row-${event.id}`} className={`border-b border-line/60 ${selected ? 'bg-panel-2' : ''}`}>
              <button
                type="button"
                onClick={() => onSelect(event)}
                aria-expanded={selected}
                className={`flex w-full items-start gap-2 px-3 py-1.5 text-left transition hover:bg-panel-2 ${future ? 'opacity-45' : ''} ${
                  selected ? 'bg-panel-2' : ''
                }`}
              >
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: eventTone(event) }} />
                <span className="w-10 shrink-0 pt-px font-mono text-[10.5px] tabular-nums text-dim">{formatClock(event.t)}</span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-[12px] ${event.type === 'error' ? 'font-medium text-rose-300' : 'text-ink'}`}>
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
                <span className="flex shrink-0 items-center gap-1 pt-px">
                  {eventFindings.slice(0, 2).map((finding) => (
                    <span
                      key={finding.id}
                      title={`${RULE_LABELS[finding.rule]}: ${finding.title}`}
                      className="rounded px-1 py-px text-[9.5px] font-bold"
                      style={{ backgroundColor: `${RULE_COLORS[finding.rule]}22`, color: RULE_COLORS[finding.rule] }}
                    >
                      !
                    </span>
                  ))}
                  {isNetwork && <StatusPill event={event} />}
                  {event.type === 'console' && (
                    <span className={`rounded px-1 py-px text-[9.5px] font-semibold ${event.level === 'error' ? 'bg-orange-400/15 text-orange-300' : 'bg-amber-400/15 text-amber-300'}`}>
                      {event.level}
                    </span>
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

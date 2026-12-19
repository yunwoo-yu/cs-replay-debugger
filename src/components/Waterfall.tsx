import { formatClock, formatDuration, pathnameOf, statusTone } from '../lib/format.ts';
import type { NetworkEvent, Session } from '../lib/types.ts';

interface WaterfallProps {
  session: Session;
  time: number;
  networks: NetworkEvent[];
  selectedEventId: string | null;
  onSelect: (event: NetworkEvent) => void;
}

const TONE_COLOR: Record<ReturnType<typeof statusTone>, string> = {
  ok: '#a1a1aa',
  redirect: '#a1a1aa',
  client: '#b54708',
  server: '#b42318',
  pending: '#d4d4d8',
};

export function Waterfall({ session, time, networks, selectedEventId, onSelect }: WaterfallProps) {
  const duration = Math.max(1, session.durationMs);
  const playheadPct = Math.min(100, Math.max(0, (time / duration) * 100));

  return (
    <section className="flex h-[190px] shrink-0 flex-col overflow-hidden bg-panel">
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="text-[12px] font-semibold text-ink">네트워크 워터폴</span>
        <span className="text-[10.5px] text-dim">{networks.length}개 요청</span>
        <div className="ml-auto hidden items-center gap-2.5 text-[10px] text-dim sm:flex">
          <span className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: TONE_COLOR.ok }} />2xx</span>
          <span className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: TONE_COLOR.client }} />4xx</span>
          <span className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: TONE_COLOR.server }} />5xx</span>
        </div>
      </header>

      <div className="flex items-center gap-2 border-b border-line px-3 py-1 text-[9.5px] text-dim">
        <span className="w-[46%] shrink-0">요청</span>
        <div className="relative flex flex-1 justify-between font-mono">
          <span>0s</span>
          <span>{formatClock(duration / 4)}</span>
          <span>{formatClock(duration / 2)}</span>
          <span>{formatClock(duration * 0.75)}</span>
          <span>{formatClock(duration)}</span>
        </div>
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 py-1">
        {networks.length === 0 && <p className="py-4 text-center text-[11px] text-dim">기록된 네트워크 요청이 없습니다.</p>}
        {networks.map((net) => {
          const tone = statusTone(net.status, net.error);
          const color = TONE_COLOR[tone];
          const left = Math.min(99, Math.max(0, (net.t / duration) * 100));
          const widthMs = Math.max(net.durationMs ?? 60, duration * 0.012);
          const width = Math.min(100 - left, Math.max(1.2, (widthMs / duration) * 100));
          const active = selectedEventId === net.id;
          const statusText = net.status === null ? '…' : net.status === 0 ? 'ERR' : String(net.status);
          return (
            <button
              key={net.id}
              type="button"
              onClick={() => onSelect(net)}
              title={`${net.method} ${pathnameOf(net.url)} → ${statusText} (${formatDuration(net.durationMs)})`}
              className={`flex h-[22px] w-full items-center gap-2 rounded-sm text-left text-[10.5px] transition hover:bg-panel-2 ${active ? 'bg-panel-2' : ''}`}
            >
              <span className="flex w-[46%] shrink-0 items-center gap-1 truncate font-mono text-muted">
                <span className="w-8 shrink-0 text-[9px] font-semibold text-dim">{net.method}</span>
                <span className="truncate text-ink">{pathnameOf(net.url)}</span>
              </span>
              <span className="relative h-[14px] flex-1 rounded-sm bg-panel-2">
                <span
                  className="absolute top-[2px] h-[10px] rounded-sm"
                  style={{ left: `${left}%`, width: `${width}%`, backgroundColor: color }}
                />
                <span className="pointer-events-none absolute inset-y-0 z-10 w-px bg-ink/60" style={{ left: `${playheadPct}%` }} />
              </span>
              <span className="w-8 shrink-0 text-right font-mono text-[10px]" style={{ color }}>
                {statusText}
              </span>
              <span className="w-11 shrink-0 text-right font-mono text-[9.5px] text-dim">{formatDuration(net.durationMs)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

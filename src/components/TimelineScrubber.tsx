import { RULE_COLORS, RULE_LABELS, eventTone, formatClock } from '../lib/format.ts';
import type { Finding, Session } from '../lib/types.ts';
import { IconNext, IconPause, IconPlay, IconPrev, IconRestart } from './icons.tsx';

interface TimelineScrubberProps {
  session: Session;
  time: number;
  playing: boolean;
  speed: number;
  findings: Finding[];
  activeFindingId: string | null;
  onTogglePlay: () => void;
  onSeek: (ms: number) => void;
  onSpeed: (speed: number) => void;
  onSelectFinding: (finding: Finding) => void;
  onRestart: () => void;
}

const SPEEDS = [1, 2, 4] as const;

export function TimelineScrubber({
  session,
  time,
  playing,
  speed,
  findings,
  activeFindingId,
  onTogglePlay,
  onSeek,
  onSpeed,
  onSelectFinding,
  onRestart,
}: TimelineScrubberProps) {
  const duration = Math.max(1, session.durationMs);
  const pct = Math.min(100, Math.max(0, (time / duration) * 100));
  const prevFinding = [...findings].reverse().find((finding) => finding.t < time - 30) ?? null;
  const nextFinding = findings.find((finding) => finding.t > time + 30) ?? null;

  // 마커가 시간상 가까우면 서로 겹쳐 클릭을 가로채므로, 가로 간격이 좁은 마커는 아래 레인으로 내려 배치한다
  const LANE_MIN_GAP_PCT = 4.2;
  const LANE_STEP = 16;
  const laneLastPct: number[] = [];
  const positionedMarkers = [...findings]
    .sort((a, b) => a.t - b.t)
    .map((finding) => {
      const markerPct = Math.min(100, Math.max(0, (finding.t / duration) * 100));
      let lane = laneLastPct.findIndex((last) => markerPct - last >= LANE_MIN_GAP_PCT);
      if (lane === -1) {
        lane = laneLastPct.length;
        laneLastPct.push(-Infinity);
      }
      laneLastPct[lane] = markerPct;
      return { finding, markerPct, lane };
    });
  const laneCount = Math.max(1, laneLastPct.length);

  return (
    <section className="shrink-0 bg-panel px-3 py-2.5">
      {/* 컨트롤 */}
      <div className="mb-2 flex items-center gap-2">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={playing ? '일시정지' : '재생'}
          className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-white transition hover:bg-accent-2"
        >
          {playing ? <IconPause size={13} /> : <IconPlay size={13} />}
        </button>
        <button
          type="button"
          onClick={onRestart}
          aria-label="처음으로"
          className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition hover:bg-panel-2 hover:text-ink"
        >
          <IconRestart size={13} />
        </button>

        <div className="ml-1 flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => prevFinding && onSelectFinding(prevFinding)}
            disabled={!prevFinding}
            aria-label="이전 장애 마커"
            title={prevFinding ? `이전 마커: ${prevFinding.title}` : '이전 마커 없음'}
            className="flex h-6 w-6 items-center justify-center rounded text-muted transition hover:bg-panel-2 hover:text-ink disabled:opacity-30"
          >
            <IconPrev size={13} />
          </button>
          <span className="px-1 text-[10.5px] font-medium text-muted">마커 {findings.length}</span>
          <button
            type="button"
            onClick={() => nextFinding && onSelectFinding(nextFinding)}
            disabled={!nextFinding}
            aria-label="다음 장애 마커"
            title={nextFinding ? `다음 마커: ${nextFinding.title}` : '다음 마커 없음'}
            className="flex h-6 w-6 items-center justify-center rounded text-muted transition hover:bg-panel-2 hover:text-ink disabled:opacity-30"
          >
            <IconNext size={13} />
          </button>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <span className="font-mono text-[12px] tabular-nums text-ink" data-testid="scrubber-time">
            <span>{formatClock(time)}</span>
            <span className="text-dim"> / {formatClock(session.durationMs)}</span>
          </span>
          <div className="flex items-center gap-0.5">
            {SPEEDS.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => onSpeed(value)}
                aria-pressed={speed === value}
                className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] font-medium transition ${
                  speed === value ? 'bg-ink text-white' : 'text-dim hover:bg-panel-2 hover:text-ink'
                }`}
              >
                {value}x
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 마커 트랙 */}
      <div className="relative mb-1" style={{ height: laneCount * LANE_STEP + 2 }}>
        {positionedMarkers.map(({ finding, markerPct, lane }) => (
          <button
            key={finding.id}
            type="button"
            onClick={() => onSelectFinding(finding)}
            aria-label={`마커: ${finding.title}`}
            title={`${formatClock(finding.t)} · ${finding.title}`}
            style={{ left: `${markerPct}%`, top: lane * LANE_STEP, backgroundColor: RULE_COLORS[finding.rule] }}
            className={`absolute flex h-3.5 w-3.5 -translate-x-1/2 items-center justify-center rounded-full text-[8px] font-black text-white transition hover:z-10 hover:scale-125 ${
              activeFindingId === finding.id ? 'z-10 scale-110 ring-2 ring-ink ring-offset-1' : 'ring-2 ring-panel'
            }`}
          >
            !
          </button>
        ))}
      </div>

      {/* 스크러버 */}
      <div className="relative">
        <div className="pointer-events-none absolute inset-x-0 top-1/2 flex h-2 -translate-y-1/2 items-center overflow-hidden rounded-full">
          {session.events.map((event) => (
            <span
              key={event.id}
              style={{ left: `${Math.min(100, Math.max(0, (event.t / duration) * 100))}%`, backgroundColor: eventTone(event) }}
              className="absolute h-2 w-[2px] rounded-full opacity-70"
            />
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={session.durationMs}
          step={10}
          value={Math.min(session.durationMs, Math.round(time))}
          onChange={(event) => onSeek(Number(event.target.value))}
          aria-label="타임라인 위치"
          className="scrubber relative z-10"
          style={{
            background: `linear-gradient(to right, #18181b 0%, #18181b ${pct}%, #e4e4e7 ${pct}%, #e4e4e7 100%)`,
          }}
        />
      </div>

      {/* 탐지 신호 목록 */}
      <div className="scroll-thin mt-2 flex max-h-[48px] flex-wrap gap-x-3 gap-y-1 overflow-y-auto">
        {findings.length === 0 ? (
          <span className="text-[10.5px] text-dim">규칙 엔진이 감지한 장애 신호가 없습니다.</span>
        ) : (
          findings.map((finding) => (
            <button
              key={finding.id}
              type="button"
              onClick={() => onSelectFinding(finding)}
              className={`inline-flex items-center gap-1 border-b-2 px-0.5 py-0.5 text-[10.5px] font-medium transition ${
                activeFindingId === finding.id ? 'border-ink text-ink' : 'border-transparent text-muted hover:text-ink'
              }`}
              title={finding.title}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: RULE_COLORS[finding.rule] }} />
              <span className="font-mono text-dim">{formatClock(finding.t)}</span>
              <span>{RULE_LABELS[finding.rule]}</span>
            </button>
          ))
        )}
      </div>
    </section>
  );
}

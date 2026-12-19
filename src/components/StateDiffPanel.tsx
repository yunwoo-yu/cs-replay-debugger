import { formatClock } from '../lib/format.ts';
import type { StateEvent, UiSnapshot } from '../lib/types.ts';
import { IconLayers } from './icons.tsx';

interface StateDiffPanelProps {
  snapshot: UiSnapshot;
  lastState: StateEvent | null;
  previousSnapshot: UiSnapshot | null;
}

function DiffRow({ label, before, after, kind }: { label: string; before: string | null; after: string | null; kind: 'added' | 'removed' | 'changed' }) {
  return (
    <div className="rounded-lg border border-line bg-canvas/40 px-2.5 py-2">
      <div className="mb-1 flex items-center gap-1.5">
        <span className="text-[10.5px] font-medium text-muted">{label}</span>
        <span
          className={`rounded px-1 py-px text-[9.5px] font-semibold uppercase tracking-wide ${
            kind === 'added'
              ? 'bg-emerald-400/15 text-emerald-300'
              : kind === 'removed'
                ? 'bg-rose-400/15 text-rose-300'
                : 'bg-sky-400/15 text-sky-300'
          }`}
        >
          {kind === 'added' ? '추가' : kind === 'removed' ? '제거' : '변경'}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-snug">
        {before !== null && before !== '' && (
          <span className={`break-all text-rose-300/80 ${kind !== 'removed' ? 'line-through decoration-rose-400/50' : ''}`}>{before}</span>
        )}
        {kind === 'changed' && <span className="text-dim">→</span>}
        {after !== null && after !== '' && <span className="break-all font-medium text-emerald-300">{after}</span>}
        {after === '' && kind !== 'removed' && <span className="text-dim">(빈 값)</span>}
      </div>
    </div>
  );
}

export function StateDiffPanel({ snapshot, lastState, previousSnapshot }: StateDiffPanelProps) {
  const hasDiff = Boolean(lastState && lastState.diff.length > 0);

  return (
    <section className="flex min-h-[220px] flex-1 flex-col overflow-hidden rounded-xl border border-line bg-panel">
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
          <IconLayers size={13} className="text-violet-400" />
          상태 Diff
        </span>
        <span className="ml-auto rounded-md border border-line-2 bg-panel-2 px-1.5 py-0.5 font-mono text-[10.5px] text-violet-300">
          {lastState ? `${formatClock(lastState.t)} 시점 변경${lastState.diff.length ? ` · ${lastState.diff.length}건` : ''}` : '초기 상태'}
        </span>
      </header>

      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5">
        {!lastState || !hasDiff ? (
          <>
            <p className="rounded-lg border border-dashed border-line-2 bg-canvas/30 px-2.5 py-2 text-[11px] leading-relaxed text-dim">
              {lastState ? '이 시점까지 직전 스냅샷과 달라진 필드가 없습니다.' : '아직 상태 변경 이벤트가 없어 초기 스냅샷을 표시합니다.'}
            </p>
            {Object.entries(snapshot.fields).map(([key, value]) => (
              <div key={key} className="flex items-center justify-between gap-2 rounded-md border border-line/70 bg-canvas/30 px-2.5 py-1.5">
                <span className="text-[11px] text-muted">{key}</span>
                <span className="text-right text-[12px] font-medium text-ink">{value}</span>
              </div>
            ))}
          </>
        ) : (
          lastState.diff.map((entry) => (
            <DiffRow key={`${entry.path}-${entry.kind}`} label={entry.label} before={entry.before} after={entry.after} kind={entry.kind} />
          ))
        )}
      </div>

      <footer className="border-t border-line px-3 py-1.5 text-[10.5px] text-dim">
        {previousSnapshot ? '이전 스냅샷' : '초기 스냅샷'} → 현재 화면 · 필드 {Object.keys(snapshot.fields).length}개
      </footer>
    </section>
  );
}

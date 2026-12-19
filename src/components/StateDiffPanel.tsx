import { formatClock } from '../lib/format.ts';
import type { StateEvent, UiSnapshot } from '../lib/types.ts';

interface StateDiffPanelProps {
  snapshot: UiSnapshot;
  lastState: StateEvent | null;
  previousSnapshot: UiSnapshot | null;
}

function DiffRow({ label, before, after, kind }: { label: string; before: string | null; after: string | null; kind: 'added' | 'removed' | 'changed' }) {
  return (
    <div className="px-3 py-2">
      <div className="mb-1 flex items-center gap-1.5">
        <span className="text-[11px] font-medium text-muted">{label}</span>
        <span className={`text-[10px] font-medium ${kind === 'added' ? 'text-ok' : kind === 'removed' ? 'text-danger' : 'text-dim'}`}>
          {kind === 'added' ? '추가' : kind === 'removed' ? '제거' : '변경'}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-snug">
        {before !== null && before !== '' && (
          <span className={`break-all text-danger/75 ${kind !== 'removed' ? 'line-through decoration-danger/40' : ''}`}>{before}</span>
        )}
        {kind === 'changed' && <span className="text-dim">→</span>}
        {after !== null && after !== '' && <span className="break-all font-medium text-ink">{after}</span>}
        {after === '' && kind !== 'removed' && <span className="text-dim">(빈 값)</span>}
      </div>
    </div>
  );
}

export function StateDiffPanel({ snapshot, lastState, previousSnapshot }: StateDiffPanelProps) {
  const hasDiff = Boolean(lastState && lastState.diff.length > 0);

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-panel">
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="text-[12px] font-semibold text-ink">상태 Diff</span>
        <span className="ml-auto font-mono text-[10.5px] text-dim">
          {lastState ? `${formatClock(lastState.t)} 시점${lastState.diff.length ? ` · ${lastState.diff.length}건` : ''}` : '초기 상태'}
        </span>
      </header>

      <div className="scroll-thin flex min-h-0 flex-1 flex-col overflow-y-auto">
        {!lastState || !hasDiff ? (
          <>
            <p className="border-b border-line px-3 py-2 text-[11px] leading-relaxed text-dim">
              {lastState ? '이 시점까지 직전 스냅샷과 달라진 필드가 없습니다.' : '아직 상태 변경 이벤트가 없어 초기 스냅샷을 표시합니다.'}
            </p>
            <dl className="divide-y divide-line">
              {Object.entries(snapshot.fields).map(([key, value]) => (
                <div key={key} className="flex items-center justify-between gap-2 px-3 py-1.5">
                  <dt className="text-[11px] text-muted">{key}</dt>
                  <dd className="text-right text-[12px] font-medium text-ink">{value}</dd>
                </div>
              ))}
            </dl>
          </>
        ) : (
          <div className="divide-y divide-line">
            {lastState.diff.map((entry) => (
              <DiffRow key={`${entry.path}-${entry.kind}`} label={entry.label} before={entry.before} after={entry.after} kind={entry.kind} />
            ))}
          </div>
        )}
      </div>

      <footer className="border-t border-line px-3 py-1.5 text-[10.5px] text-dim">
        {previousSnapshot ? '이전 스냅샷' : '초기 스냅샷'} → 현재 화면 · 필드 {Object.keys(snapshot.fields).length}개
      </footer>
    </section>
  );
}

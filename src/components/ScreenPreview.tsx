import { classifyStatusValue, isStatusKey } from '../lib/detector.ts';
import { formatClock, hostOf } from '../lib/format.ts';
import type { Session, StateEvent, UiSnapshot } from '../lib/types.ts';
import { IconClock } from './icons.tsx';

interface ScreenPreviewProps {
  session: Session;
  time: number;
  snapshot: UiSnapshot;
  lastState: StateEvent | null;
}

function statusToneClass(key: string, value: string): string {
  if (!isStatusKey(key)) return 'text-ink';
  const cls = classifyStatusValue(value);
  if (cls === 'success') return 'text-emerald-300';
  if (cls === 'pending') return 'text-amber-300';
  if (cls === 'failure') return 'text-rose-300';
  return 'text-ink';
}

function stripPrefix(flag: string): string {
  const index = flag.indexOf(':');
  return index === -1 ? flag : flag.slice(index + 1).trim();
}

export function ScreenPreview({ session, time, snapshot, lastState }: ScreenPreviewProps) {
  const changedLabels = new Set<string>(
    (lastState?.diff ?? []).filter((entry) => entry.path.startsWith('fields.')).map((entry) => entry.path.slice('fields.'.length)),
  );
  const showChanged = Boolean(lastState);
  const banners = snapshot.flags.filter((flag) => flag.startsWith('banner:'));
  const tabs = snapshot.flags.filter((flag) => flag.startsWith('tab:'));
  const toasts = snapshot.flags.filter((flag) => flag.startsWith('toast:'));
  const otherFlags = snapshot.flags.filter((flag) => !/^(banner|tab|toast):/.test(flag));
  const fields = Object.entries(snapshot.fields);

  return (
    <section className="flex h-[360px] shrink-0 flex-col overflow-hidden rounded-xl border border-line bg-panel">
      <header className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
          <IconClock size={13} className="text-sky-400" />
          당시 화면
        </span>
        <span className="rounded-md border border-line-2 bg-panel-2 px-1.5 py-0.5 font-mono text-[10.5px] text-sky-300">
          t = {formatClock(time)}
        </span>
        <span className="ml-auto truncate text-[10.5px] text-dim">상태 스냅샷 재현</span>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col p-2.5">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line-2 bg-panel-2 shadow-inner">
          {/* 브라우저 크롬 */}
          <div className="flex items-center gap-1.5 border-b border-line bg-canvas/70 px-2.5 py-1.5">
            <span className="h-2 w-2 rounded-full bg-rose-400/70" />
            <span className="h-2 w-2 rounded-full bg-amber-400/70" />
            <span className="h-2 w-2 rounded-full bg-emerald-400/70" />
            <span className="ml-2 flex-1 truncate rounded bg-panel px-2 py-0.5 font-mono text-[10px] text-muted">
              {hostOf(session.env.url)}
              <span className="text-sky-300">{snapshot.path ?? '/'}</span>
            </span>
          </div>

          {/* 앱 화면 */}
          <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2.5">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-[10.5px] font-medium text-dim">{session.appName}</p>
                <h3 className="truncate text-[14px] font-semibold text-ink">{snapshot.screen}</h3>
              </div>
              {tabs.map((flag) => (
                <span key={flag} className="max-w-[45%] truncate rounded-full border border-violet-400/30 bg-violet-400/10 px-2 py-0.5 text-[10px] text-violet-200">
                  {stripPrefix(flag)}
                </span>
              ))}
            </div>

            {banners.map((flag) => (
              <div key={flag} className="rounded-md border border-amber-400/30 bg-amber-400/10 px-2.5 py-1.5 text-[11px] leading-snug text-amber-200">
                {stripPrefix(flag)}
              </div>
            ))}

            {fields.length === 0 ? (
              <p className="rounded-md border border-dashed border-line-2 px-2.5 py-2 text-[11px] text-dim">표시할 화면 필드가 없습니다.</p>
            ) : (
              <dl className="flex flex-col gap-1">
                {fields.map(([key, value]) => {
                  const changed = showChanged && changedLabels.has(key);
                  return (
                    <div
                      key={key}
                      className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 transition-colors ${
                        changed ? 'border-sky-400/50 bg-sky-400/10' : 'border-line/70 bg-panel/60'
                      }`}
                    >
                      <dt className="flex items-center gap-1.5 text-[11px] text-muted">
                        {changed && <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />}
                        {key}
                      </dt>
                      <dd className={`min-w-0 max-w-[62%] break-keep text-right text-[12px] font-medium ${statusToneClass(key, value)}`}>{value}</dd>
                    </div>
                  );
                })}
              </dl>
            )}

            {otherFlags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {otherFlags.map((flag) => (
                  <span key={flag} className="rounded-md bg-panel px-1.5 py-0.5 text-[10px] text-muted">
                    {flag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {toasts.length > 0 && (
          <div className="pointer-events-none absolute bottom-4 left-1/2 flex w-[86%] -translate-x-1/2 flex-col gap-1">
            {toasts.map((flag) => {
              const text = stripPrefix(flag);
              const danger = /실패|만료|오류|다시/.test(text);
              return (
                <div
                  key={flag}
                  className={`truncate rounded-lg border px-3 py-1.5 text-center text-[11px] font-medium shadow-lg ${
                    danger ? 'border-rose-400/40 bg-rose-950/90 text-rose-100' : 'border-emerald-400/40 bg-emerald-950/90 text-emerald-100'
                  }`}
                >
                  {text}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

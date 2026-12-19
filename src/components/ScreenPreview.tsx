import { classifyStatusValue, isStatusKey } from '../lib/detector.ts';
import { formatClock, hostOf } from '../lib/format.ts';
import type { Session, StateEvent, UiSnapshot } from '../lib/types.ts';

interface ScreenPreviewProps {
  session: Session;
  time: number;
  snapshot: UiSnapshot;
  lastState: StateEvent | null;
}

function statusToneClass(key: string, value: string): string {
  if (!isStatusKey(key)) return 'text-ink';
  const cls = classifyStatusValue(value);
  if (cls === 'success') return 'text-ok';
  if (cls === 'pending') return 'text-warn';
  if (cls === 'failure') return 'text-danger';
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
  // captureState() 를 한 번도 호출하지 않은 외부 세션은 화면 스냅샷이 없다
  const hasCaptureState = session.events.some((event) => event.type === 'state');
  let routePath: string | null = null;
  for (const event of session.events) {
    if (event.type === 'route' && event.t <= time) routePath = event.path;
  }
  let envPath: string | null = null;
  try {
    const envUrl = new URL(session.env.url, 'https://placeholder.invalid');
    envPath = `${envUrl.pathname}${envUrl.search}` || '/';
  } catch {
    envPath = null;
  }
  const fallbackPath = routePath ?? envPath ?? snapshot.path ?? '/';
  const displayPath = !hasCaptureState ? fallbackPath : (snapshot.path ?? fallbackPath);
  const noSnapshot = !hasCaptureState;
  const screenTitle = noSnapshot && (snapshot.screen === '(초기화 전)' || snapshot.screen.trim() === '') ? '화면 스냅샷 미수집' : snapshot.screen;

  return (
    <section className="flex h-[340px] shrink-0 flex-col bg-panel">
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="text-[12px] font-semibold text-ink">당시 화면</span>
        <span className="font-mono text-[10.5px] text-muted">t = {formatClock(time)}</span>
        <span className="ml-auto text-[10.5px] text-dim">상태 스냅샷 재현</span>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col p-3">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border border-line bg-panel">
          {/* 브라우저 크롬 */}
          <div className="flex items-center gap-1.5 border-b border-line bg-panel-2 px-2.5 py-1.5">
            <span className="h-2 w-2 rounded-full bg-line-2" />
            <span className="h-2 w-2 rounded-full bg-line-2" />
            <span className="h-2 w-2 rounded-full bg-line-2" />
            <span className="ml-2 flex-1 truncate rounded bg-panel px-2 py-0.5 font-mono text-[10px] text-muted">
              {hostOf(session.env.url)}
              <span className="text-ink">{displayPath}</span>
            </span>
          </div>

          {/* 앱 화면 */}
          <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2.5">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-[10.5px] text-dim">{session.appName}</p>
                <h3 className="truncate text-[14px] font-semibold text-ink">{screenTitle}</h3>
              </div>
              {tabs.map((flag) => (
                <span key={flag} className="max-w-[45%] truncate text-[10px] text-muted">
                  {stripPrefix(flag)}
                </span>
              ))}
            </div>

            {banners.map((flag) => (
              <div key={flag} className="border-l-2 border-warn bg-warn-soft px-2.5 py-1.5 text-[11px] leading-snug text-warn">
                {stripPrefix(flag)}
              </div>
            ))}

            {noSnapshot && (
              <p
                data-testid="screen-preview-no-snapshot"
                className="border border-dashed border-line-2 px-2.5 py-2 text-[11px] leading-relaxed text-muted"
              >
                이 세션은 화면 스냅샷(<code className="font-mono text-[10px] text-ink">captureState</code>)을 기록하지 않았습니다. SDK에서{' '}
                <code className="font-mono text-[10px] text-ink">captureState(&#123; screen, fields &#125;)</code>를 호출하면 당시 화면과 상태 Diff가
                표시됩니다. 경로는 route 이벤트 기준으로 표시합니다.
              </p>
            )}

            {fields.length === 0 ? (
              !noSnapshot && <p className="border border-dashed border-line-2 px-2.5 py-2 text-[11px] text-dim">표시할 화면 필드가 없습니다.</p>
            ) : (
              <dl className="divide-y divide-line border-y border-line">
                {fields.map(([key, value]) => {
                  const changed = showChanged && changedLabels.has(key);
                  return (
                    <div
                      key={key}
                      className={`flex items-center justify-between gap-2 px-2 py-1.5 transition-colors ${
                        changed ? 'bg-panel-2' : 'bg-panel'
                      }`}
                    >
                      <dt className="flex items-center gap-1.5 text-[11px] text-muted">
                        {changed && <span className="h-1.5 w-1.5 rounded-full bg-ink" />}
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
                  <span key={flag} className="text-[10px] text-dim">
                    {flag}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {toasts.length > 0 && (
          <div className="pointer-events-none absolute bottom-6 left-1/2 flex w-[86%] -translate-x-1/2 flex-col gap-1">
            {toasts.map((flag) => {
              const text = stripPrefix(flag);
              const danger = /실패|만료|오류|다시/.test(text);
              return (
                <div
                  key={flag}
                  className={`truncate border px-3 py-1.5 text-center text-[11px] font-medium shadow-sm ${
                    danger ? 'border-danger-line bg-danger-soft text-danger' : 'border-ok-line bg-ok-soft text-ok'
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

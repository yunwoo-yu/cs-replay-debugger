import { useCallback, useEffect, useMemo, useState } from 'react';
import { detectFindings } from '../lib/detector.ts';
import { formatClock, formatDuration, lastStateEventAt, previousSnapshotBefore, snapshotAt } from '../lib/format.ts';
import type { Finding, NetworkEvent, Session, SessionEvent } from '../lib/types.ts';
import { useReplayClock } from '../state/use-replay-clock.ts';
import { DiagnosisPanel, type DiagnosisState } from './DiagnosisPanel.tsx';
import { EventList } from './EventList.tsx';
import { IconArrowLeft, IconDownload } from './icons.tsx';
import { ScreenPreview } from './ScreenPreview.tsx';
import { StateDiffPanel } from './StateDiffPanel.tsx';
import { TimelineScrubber } from './TimelineScrubber.tsx';
import { Waterfall } from './Waterfall.tsx';

interface ReplayWorkspaceProps {
  session: Session;
  origin: 'prerecorded' | 'live' | 'imported';
  diagnosis: DiagnosisState;
  onRerunDiagnosis: () => void;
  onBack: () => void;
  onExportMarkdown: () => void;
  onExportJson: () => void;
  onExportSession: () => void;
}

const ORIGIN_LABEL: Record<ReplayWorkspaceProps['origin'], string> = {
  prerecorded: '사전 녹화 세션',
  live: '라이브 녹화 세션 (SDK 실시간 수집)',
  imported: '외부 로그 임포트',
};

export function ReplayWorkspace({
  session,
  origin,
  diagnosis,
  onRerunDiagnosis,
  onBack,
  onExportMarkdown,
  onExportJson,
  onExportSession,
}: ReplayWorkspaceProps) {
  const clock = useReplayClock(session.durationMs);
  const findings = useMemo(() => detectFindings(session), [session]);
  const networks = useMemo(
    () => session.events.filter((event): event is NetworkEvent => event.type === 'network').sort((a, b) => a.t - b.t),
    [session],
  );
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);

  const time = clock.time;
  const snapshot = snapshotAt(session, time);
  const lastState = lastStateEventAt(session, time);
  const previousSnapshot = previousSnapshotBefore(session, time);
  const activeFinding = findings.find((finding) => finding.eventId === selectedEventId) ?? null;

  const selectEvent = useCallback(
    (event: SessionEvent) => {
      setSelectedEventId(event.id);
      clock.seek(event.t);
    },
    [clock],
  );

  const selectFinding = useCallback(
    (finding: Finding) => {
      clock.pause();
      setSelectedEventId(finding.eventId);
      clock.seek(finding.t);
    },
    [clock],
  );

  const seekEventById = useCallback(
    (eventId: string) => {
      const event = session.events.find((item) => item.id === eventId);
      if (!event) return;
      clock.pause();
      setSelectedEventId(event.id);
      clock.seek(event.t);
    },
    [clock, session.events],
  );

  const selectNetwork = useCallback(
    (event: NetworkEvent) => {
      setSelectedEventId(event.id);
      clock.seek(event.t);
    },
    [clock],
  );

  // 키보드 단축키: Space 재생/일시정지, ←/→ 1초 이동 (입력 요소에서는 무시)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || target?.isContentEditable) return;
      if (event.code === 'Space') {
        event.preventDefault();
        clock.toggle();
      } else if (event.code === 'ArrowLeft') {
        event.preventDefault();
        clock.seek(clock.time - (event.shiftKey ? 5000 : 1000));
      } else if (event.code === 'ArrowRight') {
        event.preventDefault();
        clock.seek(clock.time + (event.shiftKey ? 5000 : 1000));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clock]);

  return (
    <div
      data-testid="replay-workspace"
      className="scroll-thin mx-auto flex w-full max-w-[1640px] flex-col gap-3 p-3 xl:h-full xl:overflow-hidden"
    >
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 xl:grid-cols-[320px_minmax(0,1fr)_430px]">
        {/* 왼쪽: 화면 재현 + 상태 Diff */}
        <div className="flex min-h-0 flex-col gap-3">
          <ScreenPreview session={session} time={time} snapshot={snapshot} lastState={lastState} />
          <StateDiffPanel snapshot={snapshot} lastState={lastState} previousSnapshot={previousSnapshot} />
        </div>

        {/* 가운데: 세션 헤더 + 타임라인 + 이벤트 + 워터폴 */}
        <div className="flex min-h-0 flex-col gap-3">
          <div className="shrink-0 rounded-xl border border-line bg-panel px-3 py-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onBack}
                className="flex shrink-0 items-center gap-1 rounded-md border border-line-2 bg-panel-2 px-2 py-1 text-[11px] font-medium text-muted transition hover:text-ink"
              >
                <IconArrowLeft size={12} /> 라이브러리
              </button>
              <span className="rounded-full border border-line-2 bg-panel-2 px-2 py-0.5 text-[10px] font-medium text-sky-300">{ORIGIN_LABEL[origin]}</span>
              <span className="hidden rounded-full bg-canvas px-2 py-0.5 text-[10px] text-dim sm:inline">{session.category}</span>
              <button
                type="button"
                onClick={onExportSession}
                className="ml-auto flex shrink-0 items-center gap-1 rounded-md border border-line-2 bg-panel-2 px-2 py-1 text-[10.5px] font-medium text-muted transition hover:text-ink"
                title="이 세션을 JSON 파일로 저장 (다시 업로드해 열 수 있음)"
              >
                <IconDownload size={12} /> 세션 JSON
              </button>
            </div>
            <h1 className="mt-1.5 text-[14px] font-bold leading-snug text-ink" data-testid="session-title">
              {session.title}
            </h1>
            <p className="mt-1 line-clamp-1 text-[11px] text-muted">
              <span className="font-medium text-slate-300">{session.appName}</span> · “{session.scenario}”
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10.5px] text-dim">
              <span>세션 {session.id}</span>
              <span>·</span>
              <span>{formatDuration(session.durationMs)}</span>
              <span>·</span>
              <span>이벤트 {session.events.length}개</span>
              <span>·</span>
              <span>탐지 신호 {findings.length}건</span>
              {session.env.device && (
                <>
                  <span className="hidden md:inline">·</span>
                  <span className="hidden md:inline">{session.env.device}</span>
                </>
              )}
              <span className="ml-auto font-mono">{formatClock(session.durationMs)}</span>
            </div>
          </div>

          <TimelineScrubber
            session={session}
            time={time}
            playing={clock.playing}
            speed={clock.speed}
            findings={findings}
            activeFindingId={activeFinding?.id ?? null}
            onTogglePlay={clock.toggle}
            onSeek={clock.seek}
            onSpeed={clock.setSpeed}
            onSelectFinding={selectFinding}
            onRestart={() => {
              clock.pause();
              clock.seek(0);
              setSelectedEventId(null);
            }}
          />

          <EventList
            session={session}
            time={time}
            selectedEventId={selectedEventId}
            findings={findings}
            onSelect={selectEvent}
          />

          <Waterfall
            session={session}
            time={time}
            networks={networks}
            selectedEventId={selectedEventId}
            onSelect={selectNetwork}
          />
        </div>

        {/* 오른쪽: AI 진단 */}
        <div className="flex min-h-0 flex-col">
          <DiagnosisPanel
            session={session}
            findings={findings}
            state={diagnosis}
            onRerun={onRerunDiagnosis}
            onExportMarkdown={onExportMarkdown}
            onExportJson={onExportJson}
            onSeekEvent={seekEventById}
          />
        </div>
      </div>
    </div>
  );
}

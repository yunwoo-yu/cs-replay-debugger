import { useCallback, useEffect, useMemo, useState } from 'react';
import { detectFindings } from '../lib/detector.ts';
import { formatDuration, lastStateEventAt, previousSnapshotBefore, snapshotAt } from '../lib/format.ts';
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
      className="scroll-thin mx-auto flex h-full w-full max-w-[1680px] flex-col overflow-y-auto xl:overflow-hidden"
    >
      {/* 세션 헤더 (슬림 1줄 메타 + 제목) */}
      <div className="shrink-0 border-b border-line bg-panel">
        <div className="flex items-center gap-2 px-3 py-2 md:px-4">
          <button
            type="button"
            onClick={onBack}
            className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[12px] font-medium text-muted transition hover:bg-panel-2 hover:text-ink"
          >
            <IconArrowLeft size={12} /> 세션 목록
          </button>
          <span className="text-line-2">/</span>
          <span className="truncate text-[12px] font-medium text-ink">{session.appName}</span>
          <span className="hidden rounded bg-panel-2 px-1.5 py-0.5 text-[10.5px] text-muted sm:inline">{ORIGIN_LABEL[origin]}</span>
          <span className="hidden text-[10.5px] text-dim lg:inline">
            {formatDuration(session.durationMs)} · 이벤트 {session.events.length}개 · 탐지 신호 {findings.length}건 · 세션 {session.id}
          </span>
          <button
            type="button"
            onClick={onExportSession}
            className="ml-auto flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-muted transition hover:bg-panel-2 hover:text-ink"
            title="이 세션을 JSON 파일로 저장 (다시 업로드해 열 수 있음)"
          >
            <IconDownload size={12} /> 세션 JSON
          </button>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 pb-2.5 md:px-4">
          <h1 className="min-w-0 text-[14px] font-semibold leading-snug text-ink" data-testid="session-title">
            {session.title}
          </h1>
          <p className="min-w-0 line-clamp-1 text-[11.5px] text-muted">“{session.scenario}”</p>
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-line xl:min-h-0 xl:flex-1 xl:grid-cols-[320px_minmax(0,1fr)_440px] xl:divide-x xl:divide-y-0">
        {/* 왼쪽: 화면 재현 + 상태 Diff */}
        <div className="flex flex-col divide-y divide-line xl:min-h-0 xl:overflow-hidden">
          <ScreenPreview session={session} time={time} snapshot={snapshot} lastState={lastState} />
          <StateDiffPanel snapshot={snapshot} lastState={lastState} previousSnapshot={previousSnapshot} />
        </div>

        {/* 가운데: 타임라인 + 이벤트 + 워터폴 */}
        <div className="flex flex-col divide-y divide-line xl:min-h-0 xl:overflow-hidden">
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
        <div className="flex flex-col xl:min-h-0 xl:overflow-hidden">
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

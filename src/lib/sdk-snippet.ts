/**
 * "내 앱에 SDK 붙이기" UI 와 README 가 함께 사용하는 연동 코드 스니펫.
 * 기본은 자동 캡처·전송 모드, 수동 다운로드 방식은 보조 옵션으로 둔다.
 */
export const SDK_PACKAGE_NAME = 'replay-lens-sdk';

export const SDK_BUILD_COMMAND = 'npm run build:sdk && npm install ./packages/replay-lens-sdk';

export const SDK_SNIPPET = `import { createSessionRecorder } from 'replay-lens-sdk';

const recorder = createSessionRecorder({
  appName: 'My App',
  maxEvents: 200,                          // 최근 200개 이벤트만 링 버퍼로 유지
  autoReport: {
    on: ['error', '5xx', '401'],            // 장애 순간 자동 캡처
    endpoint: '/api/sessions',              // compact JSON 자동 전송(이탈 시 sendBeacon, 평시 fetch)
    cooldownMs: 10000,
    onCapture: (session) => console.info('자동 캡처됨', session.id),
  },
});
recorder.start();                          // 클릭·입력·fetch/XHR·콘솔·라우트·오류 수집`;

export const SDK_MANUAL_SNIPPET = `import { createSessionRecorder, downloadSessionJson } from 'replay-lens-sdk';

const recorder = createSessionRecorder({ appName: 'My App' });
recorder.start();
// ... 문제 상황 재현 ...
downloadSessionJson(recorder.stop());      // 수동 다운로드 → ReplayLens에 업로드`;

export const SDK_OPTIONAL_SNIPPET = `// import { sendSession, exportSessionJson } from 'replay-lens-sdk';
// 화면 상태 Diff·오류를 세션에 남기고 싶다면
recorder.captureState({
  screen: '결제 결과', path: '/checkout/complete',
  fields: { '주문번호': 'ORD-20261220-0001', '상태': '완료 확인 중...' },
  flags: ['toast: 인증이 만료되었습니다'],
});
recorder.recordError({ kind: 'uncaught', message: 'TypeError: boom' });

// 캡처된 세션을 직접 보내거나 문자열로 다룰 때
await sendSession(recorder.snapshot(), '/api/sessions');
const json = exportSessionJson(recorder.stop());`;

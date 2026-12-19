/**
 * "내 앱에 SDK 붙이기" UI 와 README 가 함께 사용하는 연동 코드 스니펫.
 * (3줄 연동: start → stop → download JSON)
 */
export const SDK_PACKAGE_NAME = 'replay-lens-sdk';

export const SDK_BUILD_COMMAND = 'npm run build:sdk && npm install ./packages/replay-lens-sdk';

export const SDK_SNIPPET = `import { createSessionRecorder, downloadSessionJson } from 'replay-lens-sdk';

const recorder = createSessionRecorder({ appName: 'My App' });
recorder.start();                       // 1) 녹화 시작 — 클릭·입력·fetch/XHR·콘솔·라우트·오류 수집
// ... 문제 상황 재현 ...
downloadSessionJson(recorder.stop());   // 2) stop() 후 JSON 다운로드 → 3) ReplayLens에 업로드`;

export const SDK_OPTIONAL_SNIPPET = `// import { exportSessionJson } from 'replay-lens-sdk';
// 화면 상태 Diff·오류를 세션에 남기고 싶다면
recorder.captureState({
  screen: '결제 결과', path: '/checkout/complete',
  fields: { '주문번호': 'ORD-20261220-0001', '상태': '완료 확인 중...' },
  flags: ['toast: 인증이 만료되었습니다'],
});
recorder.recordError({ kind: 'uncaught', message: 'TypeError: boom' });

// 서버로 바로 보내거나 문자열로 다룰 때
const json = exportSessionJson(recorder.stop());`;

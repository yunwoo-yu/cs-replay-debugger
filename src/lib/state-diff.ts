/**
 * 상태 Diff 유틸은 독립 SDK 패키지의 구현을 그대로 재사용한다.
 * (앱·SDK 가 같은 diffSnapshots 함수를 사용해야 리플레이 UI 와 리코더 기록이 어긋나지 않는다)
 */
export { diffSnapshots, flattenSnapshot, labelForStatePath } from '@replay-lens/sdk';

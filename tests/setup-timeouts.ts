import { vi } from 'vitest';

/**
 * 로컬(Windows) 전체 실행에서 앱 로딩 같은 jsdom UI 대기가 기본 1초를 넘겨 무작위로 실패하던 것을 막는다.
 * `vi.waitFor` 의 기본 대기만 10초로 늘린다(테스트가 직접 timeout 을 주면 그 값을 쓴다).
 */
const waitFor = vi.waitFor.bind(vi);
vi.waitFor = ((callback, options) =>
  waitFor(callback, typeof options === 'number' ? options : { timeout: 10_000, ...options })) as typeof vi.waitFor;

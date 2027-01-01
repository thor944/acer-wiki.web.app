import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: { host: '127.0.0.1' },
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup-timeouts.ts'],
    environment: 'node',
    api: false,
    pool: 'forks',
    reporters: ['default'],
    // 로컬(Windows) 전체 실행 때 jsdom UI 테스트가 부하로 기본 5초를 넘기는 일이 있어 넉넉히 둔다.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});

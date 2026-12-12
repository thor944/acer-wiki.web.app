import { defineConfig } from 'vite';

// Capacitor 는 webDir 를 정적 파일로 읽는다. 상대 경로 base 로 APK 안에서도 열린다.
export default defineConfig({
  base: './',
  build: { outDir: 'dist', target: 'es2022', sourcemap: true },
  server: { host: '127.0.0.1', port: 5173 },
});

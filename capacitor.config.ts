import type { CapacitorConfig } from '@capacitor/cli';

// 싱글모드 오프라인 게임: 서버 URL 이 없다. 앱 번들(dist)만 로드한다.
const config: CapacitorConfig = {
  appId: 'kr.acres.game',
  appName: '아사달 연대기',
  webDir: 'dist',
  bundledWebRuntime: false,
  android: {
    allowMixedContent: false,
    backgroundColor: '#182234',
  },
  plugins: {
    // 앱 아이콘·스플래시 원본은 assets/ (tools/make_app_assets.py 로 생성, docs/STORE.md 참고)
    SplashScreen: {
      launchShowDuration: 1200,
      launchAutoHide: true,
      backgroundColor: '#182234',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true,
    },
    Preferences: {
      group: 'AcresGameStore',
    },
  },
};

export default config;

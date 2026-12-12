import type { CapacitorConfig } from '@capacitor/cli';

// 싱글모드 오프라인 게임: 서버 URL 이 없다. 앱 번들(dist)만 로드한다.
const config: CapacitorConfig = {
  appId: 'kr.acres.game',
  appName: '영지 쟁탈: 9만 에이커',
  webDir: 'dist',
  bundledWebRuntime: false,
  android: {
    allowMixedContent: false,
    backgroundColor: '#101418',
  },
  plugins: {
    Preferences: {
      group: 'AcresGameStore',
    },
  },
};

export default config;

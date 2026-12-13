import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * M5 스토어 준비: 앱 아이콘·스플래시 리소스와 스토어 문서가 규격대로 있는지 확인한다.
 * 리소스는 `python3 tools/make_app_assets.py` 로 다시 만든다(자체 픽셀 아트, 원작 이미지 미사용).
 */

const root = process.cwd();

function pngSize(path: string): { width: number; height: number } {
  const buf = readFileSync(join(root, path));
  expect(buf.subarray(1, 4).toString('latin1'), path).toBe('PNG');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe('앱 아이콘·스플래시', () => {
  it('@capacitor/assets 원본 규격(assets/)', () => {
    expect(pngSize('assets/icon-only.png')).toEqual({ width: 1024, height: 1024 });
    expect(pngSize('assets/icon-foreground.png')).toEqual({ width: 1024, height: 1024 });
    expect(pngSize('assets/icon-background.png')).toEqual({ width: 1024, height: 1024 });
    expect(pngSize('assets/splash.png')).toEqual({ width: 2732, height: 2732 });
    expect(pngSize('assets/splash-dark.png')).toEqual({ width: 2732, height: 2732 });
    expect(pngSize('public/icon-512.png')).toEqual({ width: 512, height: 512 });
  });

  it('안드로이드 런처 아이콘 5밀도·적응형 전경·스플래시 세로/가로', () => {
    const densities: Record<string, number> = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
    for (const [density, size] of Object.entries(densities)) {
      const res = `android/app/src/main/res/mipmap-${density}`;
      expect(pngSize(`${res}/ic_launcher.png`)).toEqual({ width: size, height: size });
      expect(pngSize(`${res}/ic_launcher_round.png`)).toEqual({ width: size, height: size });
      const fg = (size * 108) / 48;
      expect(pngSize(`${res}/ic_launcher_foreground.png`)).toEqual({ width: fg, height: fg });
    }
    const splash: Record<string, [number, number]> = { mdpi: [320, 480], hdpi: [480, 800], xhdpi: [720, 1280], xxhdpi: [960, 1600], xxxhdpi: [1280, 1920] };
    for (const [density, [w, h]] of Object.entries(splash)) {
      expect(pngSize(`android/app/src/main/res/drawable-port-${density}/splash.png`)).toEqual({ width: w, height: h });
      expect(pngSize(`android/app/src/main/res/drawable-land-${density}/splash.png`)).toEqual({ width: h, height: w });
    }
    const bg = readFileSync(join(root, 'android/app/src/main/res/values/ic_launcher_background.xml'), 'utf8');
    expect(bg).toContain('#23324A');
  });

  it('Capacitor 설정: 앱 이름·스플래시 플러그인·배경색', () => {
    const config = readFileSync(join(root, 'capacitor.config.ts'), 'utf8');
    expect(config).toContain("appName: '아사달 연대기'");
    expect(config).toContain('SplashScreen');
    expect(config).toContain("backgroundColor: '#182234'");
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['@capacitor/splash-screen']).toBeTruthy();
    const html = readFileSync(join(root, 'index.html'), 'utf8');
    expect(html).toContain('user-scalable=no');
    expect(html).toContain('icon-512.png');
  });

  it('스토어 문서(소개 문구·스크린샷 가이드)가 있다', () => {
    expect(existsSync(join(root, 'docs/STORE.md'))).toBe(true);
    const doc = readFileSync(join(root, 'docs/STORE.md'), 'utf8');
    for (const word of ['짧은 설명', '전체 설명', '스크린샷', '1080', '그래픽 이미지', '개인정보']) expect(doc).toContain(word);
    // 스토어 문구에도 원작 게임 이름·원작 명칭을 쓰지 않는다
    for (const word of ['9만', '에이커', 'Acres']) expect(doc.includes(word), word).toBe(false);
  });
});

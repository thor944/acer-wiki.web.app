import { AppV2 } from './ui-v2';

const root = document.getElementById('app');
if (!root) throw new Error('#app not found');
const app = new AppV2(root);
void app.start();
// `?debug` 로 열었을 때만: 콘솔·스크린샷 스크립트가 화면 상태를 볼 수 있게 노출한다.
if (new URLSearchParams(globalThis.location?.search ?? '').has('debug')) (globalThis as { __asadal?: AppV2 }).__asadal = app;

/**
 * CI/컨테이너에는 /etc/passwd 항목이 없어 os.userInfo() 가 ENOENT 로 죽는다.
 * Capacitor CLI 가 사용자 홈을 찾을 때만 쓰므로 최소 스텁을 주입한다.
 */
const os = require('os');
try {
  os.userInfo();
} catch {
  os.userInfo = () => ({
    uid: Number(process.env.UID || 1000),
    gid: Number(process.env.GID || 1000),
    username: process.env.USER || 'builder',
    homedir: process.env.HOME || '/workspace',
    shell: '/bin/sh',
  });
}

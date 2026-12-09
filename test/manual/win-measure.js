'use strict';
// Windows 키 주입 실측(명세 V1-C1b §7.1). 실제 PowerShell 도우미와 키 기록 창 두 개(대상·방해)로 측정한다.
//   node test/manual/win-measure.js [--attach=0] [--trials=50]
// 실제 DAW가 아니다. 창을 띄우고 키를 보내므로 실행 중에는 키보드를 건드리지 않는다.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile, execFileSync } = require('node:child_process');
const { createInjector } = require('../../app/agent/key-injector');

const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || `--${n}=${d}`).split('=')[1];
if (!process.argv.includes('--run')) {
  console.log('이 도구는 창을 반복해서 띄우고 키를 보냅니다(약 3분, 실행 중 키보드·마우스를 쓰지 마세요).');
  console.log('실행하려면: node test/manual/win-measure.js --run [--trials=50] [--attach=0]');
  process.exit(0);
}
const TRIALS = Number(arg('trials', 50));
if (arg('attach', '1') === '0') process.env.SDS_FG_ATTACH = '0';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sds-measure-'));
const psExe = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const probePs1 = path.join(__dirname, 'win-foreground-probe.ps1');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.ceil((p / 100) * a.length) - 1)];
const sh = { log() {}, error: (...a) => console.error('  [log]', ...a) };

function launch(name) {
  const exe = path.join(dir, `${name}.exe`);
  fs.copyFileSync(psExe, exe);
  const log = path.join(dir, `${name}.log`);
  fs.writeFileSync(log, '');
  const child = spawn(exe, ['-NoProfile', '-File', probePs1, '-Log', log, '-Title', name], { stdio: 'ignore' });
  const events = () => fs.readFileSync(log, 'utf8').split(/\r?\n/);
  return {
    name, log, child,
    lines: () => events().filter((l) => l.includes('vk=')),
    active: () => events().filter((l) => l === 'activated' || l === 'deactivated').at(-1) === 'activated',
  };
}
const parse = (l) => Object.fromEntries(l.split(' ').slice(1).map((kv) => kv.split('=')));
const injector = (proc) => createInjector({ platform: 'win32', execFile, dawProcess: proc, log: sh });

(async () => {
  let decoy = launch('SdsProbeDecoy');
  await sleep(1500);
  let target = launch('SdsProbeTarget');
  await sleep(2500);
  // 새로 뜬 창이 실제로 앞에 올 때만 시험을 인정한다(Windows 포그라운드 제한 때문에 도우미가 앞으로 가져오지 못할 수 있다).
  const relaunch = async (probe, name) => {
    try { probe.child.kill(); } catch (e) { /* 이미 종료 */ }
    await sleep(200);
    const p = launch(name);
    await sleep(1500);
    return p;
  };
  const toTarget = injector('SdsProbeTarget');
  const out = { when: new Date().toISOString(), attach: process.env.SDS_FG_ATTACH !== '0' };
  const press = async (inj, combo) => { try { await inj.press(combo); return 'OK'; } catch (e) { return e.code || e.message; } };

  // 1) F13~F20 × 수식 조합이 대상 창에 같은 키로 들어가는가
  if (!target.active()) target = await relaunch(target, 'SdsProbeTarget');
  out.targetActiveAtStart = target.active();
  await press(toTarget, 'F13'); // 도우미 시작
  const mods = [[], ['Ctrl'], ['Shift'], ['Alt'], ['Ctrl', 'Shift']];
  let keyOk = 0, keyTotal = 0, keyBad = [];
  for (let f = 13; f <= 20; f += 1) {
    for (const m of mods) {
      const before = target.lines().length;
      const combo = [...m, `F${f}`].join('+');
      const r = await press(toTarget, combo);
      await sleep(120);
      keyTotal += 1;
      const got = target.lines().slice(before).map(parse).filter((k) => Number(k.vk) === 111 + f);
      const want = { ctrl: m.includes('Ctrl') ? '1' : '0', shift: m.includes('Shift') ? '1' : '0', alt: m.includes('Alt') ? '1' : '0' };
      const ok = r === 'OK' && got.length === 1 && got[0].ctrl === want.ctrl && got[0].shift === want.shift && got[0].alt === want.alt;
      if (ok) keyOk += 1; else keyBad.push(`${combo}:${r}:${got.length}`);
    }
  }
  out.keys = { ok: keyOk, total: keyTotal, bad: keyBad };

  // 2) 방해 창이 앞에 있을 때 50번
  let leak = 0, delivered = 0, refused = 0, other = 0, invalid = 0;
  for (let i = 0; i < TRIALS; i += 1) {
    decoy = await relaunch(decoy, 'SdsProbeDecoy'); // 방해 창을 새로 띄워 앞에 둔다
    if (!decoy.active() || target.active()) { invalid += 1; continue; }
    const dBefore = decoy.lines().length, tBefore = target.lines().length;
    const r = await press(toTarget, 'F14');
    await sleep(120);
    const dGot = decoy.lines().slice(dBefore).map(parse);
    const tGot = target.lines().slice(tBefore).length;
    leak += dGot.length;
    if (r === 'OK') { if (tGot === 1) delivered += 1; else other += 1; } else if (r === 'TARGET_NOT_FOREGROUND') refused += 1; else other += 1;
  }
  out.switch = { trials: TRIALS, invalidSetup: invalid, delivered, refused, otherResult: other, keysLeakedToDecoy: leak };

  // 3) 지연(대상이 이미 앞): 도우미가 떠 있는 상태에서 press 호출~응답
  try { decoy.child.kill(); } catch (e) { /* 이미 종료 */ }
  target = await relaunch(target, 'SdsProbeTarget');
  out.targetActiveForLatency = target.active();
  await press(toTarget, 'F13');
  const lat = [];
  for (let i = 0; i < 50; i += 1) {
    const t0 = process.hrtime.bigint();
    const r = await press(toTarget, 'F15');
    if (r === 'OK') lat.push(Number(process.hrtime.bigint() - t0) / 1e6);
    await sleep(30);
  }
  out.latencyMs = lat.length ? { n: lat.length, median: +pct(lat, 50).toFixed(1), p95: +pct(lat, 95).toFixed(1), max: +Math.max(...lat).toFixed(1) } : { n: 0 };

  // 4) 도우미 강제 종료
  const countF16 = () => target.lines().filter((l) => parse(l).vk === '127').length;
  await press(toTarget, 'F13');
  const pids = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    "(Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*win-input.ps1*' }).ProcessId"]).toString().trim().split(/\s+/).filter(Boolean);
  const before = countF16();
  pids.forEach((p) => { try { execFileSync('taskkill', ['/PID', p, '/F'], { stdio: 'ignore' }); } catch (e) { /* 이미 종료 */ } });
  await sleep(300);
  const afterKill = await press(toTarget, 'F16');
  await sleep(150);
  const leftover = countF16() - before;
  const next = await press(toTarget, 'F16');
  await sleep(150);
  out.helperKill = { killedPids: pids.length, requestAfterKill: afterKill, f16Delivered: leftover, nextRequest: next, f16TotalAfterNext: countF16() - before };

  // 5) 첫 누름(도우미 시작 포함)
  toTarget.close();
  await sleep(300);
  const t0 = process.hrtime.bigint();
  const first = await press(toTarget, 'F13');
  out.firstPressMs = { result: first, ms: +(Number(process.hrtime.bigint() - t0) / 1e6).toFixed(0) };

  // 6) 이름이 다른 대상(꺼진 앱)
  out.notRunning = await press(injector('SdsNoSuchProcess'), 'F13');

  console.log(JSON.stringify(out, null, 1));
  toTarget.close();
  target.child.kill(); decoy.child.kill();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* 프로세스 종료 직후 잠김 */ }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

"use strict";
// Git 실행기: execFile을 인자 배열로 부르고(셸 없음), 전용 대기열에서 한 번에 하나씩 실행하며,
// 실행 기록(run)을 메모리에 둔다(명세 §8.2). VS Code 어댑터에 주입되고 다른 어댑터는 쓰지 않는다.
const crypto = require("crypto");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawn } = require("node:child_process");
const { ApiError } = require("./http-guard");

const STEP_TIMEOUT_MS = 60000;
const TERMINATION_GRACE_MS = 1000;
const RUN_KEEP_MS = 10 * 60 * 1000;
const MAX_WAITING = 20;
const OUTPUT_KEEP = 1024 * 1024;

// 실행 중 한 단계의 실패. 안내 문장(message)은 고정 문구만 쓰고 git의 출력은 로그에만 남긴다.
class StepError extends Error {
  constructor(message, code = "STEP_FAILED") {
    super(message);
    this.code = code;
  }
}

// 오래 도는 AI CLI용 execFile. 인자 배열로 셸 없이 띄우고, 자식을 새 프로세스 그룹에 둬서
// kill과 종료 뒤 정리가 AI가 띄운 시험·서버 같은 손자까지 닿게 한다(POSIX 전용). 출력은 끝부분만 남기고 양 때문에 끊지 않는다.
function createGroupExecFile() {
  return (file, args, { cwd, env }, callback) => {
    const child = spawn(file, args, { cwd, env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", done = false, drain;
    const finish = (error) => {
      if (done) return;
      done = true;
      clearTimeout(drain);
      callback(error, stdout, "");
    };
    const killGroup = (signal) => {
      if (!child.pid) return;
      try {
        process.kill(-child.pid, signal);
      } catch {
        // 그룹에 남은 프로세스가 없다.
      }
    };
    child.stdin.on("error", () => {}); // 자식이 먼저 닫은 파이프
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout = (stdout + chunk).slice(-OUTPUT_KEEP); });
    child.stderr.resume();
    child.on("error", finish);
    child.on("exit", (code, signal) => {
      const error = code === 0 ? null : Object.assign(new Error("명령이 실패했어요"), { code, signal });
      killGroup("SIGKILL");
      child.on("close", () => finish(error));
      // 그룹을 벗어난 프로세스가 파이프를 쥐고 있어도 끝낸다.
      drain = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish(error);
      }, TERMINATION_GRACE_MS);
    });
    return { stdin: child.stdin, kill: killGroup };
  };
}

// execManaged: timeoutMs를 준 단계(AI CLI)를 실행하는 execFile 모양의 함수.
function createGitRunner({ execFile, execManaged = execFile, queue, now = Date.now, uuid = crypto.randomUUID, log = console, env = process.env }) {
  const runs = new Map(); // id -> run
  const finishedAt = new Map(); // id -> 끝난 시각
  const active = new Map(); // key -> runId (대기 중이거나 실행 중)
  const interruptible = new Set();
  const pending = new Set(); // 끝나지 않은 실행의 Promise
  const stopped = () => new StepError("서버가 종료되어 작업을 멈췄어요");
  let closed = false;

  // 명령 목록은 동기로 쓰인다. .git 표식이 있는 경로만 짧은 Git 조회로 확인한다.
  function isWorkTree(cwd) {
    if (!fs.existsSync(path.join(cwd, ".git"))) return false;
    try {
      const output = execFileSync("git", ["rev-parse", "--is-inside-work-tree", "--show-prefix"], {
        cwd, env: { ...env, GIT_TERMINAL_PROMPT: "0" }, timeout: 1000,
        stdio: ["ignore", "pipe", "pipe"], windowsHide: true, encoding: "utf8",
      });
      return output.trim() === "true";
    } catch (e) {
      log.error("[git] 작업 트리를 확인하지 못했습니다:", e.code || e.status);
      return false;
    }
  }

  // 기본 Git 단계는 기존 60초 제한을 사용한다. AI 단계는 종료 신호 후 유예 시간을 둔다.
  function exec(file, args, { cwd, label, timeoutMs }) {
    if (closed) return Promise.reject(stopped());
    return new Promise((resolve, reject) => {
      const managed = timeoutMs !== undefined;
      if (managed && (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647)) {
        return reject(new StepError("리뷰 처리 제한 시간 설정이 올바르지 않아요"));
      }
      let child, timeout, escalation, reason, completed = false;

      const interrupt = (error) => {
        if (completed || reason) return;
        reason = error;
        clearTimeout(timeout);
        child?.kill("SIGTERM");
        if (completed) return;
        escalation = setTimeout(() => child?.kill("SIGKILL"), TERMINATION_GRACE_MS);
        escalation.unref?.();
      };

      child = (managed ? execManaged : execFile)(file, args, {
        cwd,
        env: { ...env, GIT_TERMINAL_PROMPT: "0" },
        timeout: managed ? 0 : STEP_TIMEOUT_MS,
        windowsHide: true,
        encoding: "utf8",
      }, (err, stdout, stderr) => {
        completed = true;
        clearTimeout(timeout);
        clearTimeout(escalation);
        interruptible.delete(interrupt);
        if (reason) return reject(reason);
        if (!err) return resolve({ stdout: String(stdout || "") });
        if (managed) {
          log.error(`[git] ${label || file} 실패:`, err.code || err.signal || "ERROR");
          return reject(new StepError("리뷰 처리 중 오류가 났어요. 로그를 확인하세요"));
        }
        log.error(`[git] ${label || args.join(" ")} 실패:`, String(stderr || err.message).trim().split("\n")[0]);
        if (err.killed || err.signal) return reject(new StepError("60초 안에 끝나지 않아 멈췄어요", "EXECUTION_TIMEOUT"));
        reject(new StepError("명령이 실패했어요", "GIT_FAILED"));
      });
      child?.stdin?.end?.();
      if (managed && !completed) {
        interruptible.add(interrupt);
        timeout = setTimeout(() => interrupt(new StepError("리뷰 처리가 제한 시간 안에 끝나지 않았어요", "EXECUTION_TIMEOUT")), timeoutMs);
        timeout.unref?.();
      }
    });
  }

  // 새 단계를 막고 AI를 멈춘다. 돌려주는 Promise는 실행 중이던 작업의 정리(임시 사본 삭제)까지 끝나면 풀린다.
  function close() {
    closed = true;
    for (const interrupt of interruptible) interrupt(stopped());
    return Promise.all(pending);
  }

  function purge() {
    const t = now();
    for (const [id, at] of finishedAt) {
      if (t - at >= RUN_KEEP_MS) {
        finishedAt.delete(id);
        runs.delete(id);
      }
    }
  }

  const isActive = (key) => active.has(key);

  // 이미 끝난 결과 하나를 기록으로 남긴다("저장할 변경 없음" 같은 경우).
  function finished(status, message, step = 1, code = null) {
    purge();
    const run = { id: uuid(), status, step, message, code };
    runs.set(run.id, run);
    finishedAt.set(run.id, now());
    return run.id;
  }

  // work(setStep)를 대기열에서 실행한다. setStep(번호, 안내)으로 진행 상황을 갱신한다. runId를 바로 돌려준다.
  function start(key, work) {
    purge();
    if (active.has(key)) throw new ApiError(409, "ALREADY_RUNNING", "같은 작업이 이미 실행 중이에요");
    if (active.size > MAX_WAITING) throw new ApiError(429, "QUEUE_FULL", "대기 중인 입력이 너무 많아요. 잠시 뒤 다시 누르세요.");
    const run = { id: uuid(), status: "running", step: 0, message: "대기 중", code: null };
    runs.set(run.id, run);
    active.set(key, run.id);
    const setStep = (step, message) => {
      run.step = step;
      run.message = message;
    };
    const settled = queue.enqueue(async () => {
      if (closed) throw stopped();
      await work(setStep);
    }).then(() => {
      run.status = "succeeded";
    }, (e) => {
      run.status = "failed";
      run.code = e instanceof StepError ? e.code : "INTERNAL";
      run.message = e instanceof StepError ? `${run.step}단계 실패: ${e.message}` : `${run.step}단계에서 알 수 없는 오류가 났어요`;
      if (!(e instanceof StepError)) log.error(e);
    }).finally(() => {
      active.delete(key);
      finishedAt.set(run.id, now());
      pending.delete(settled);
    });
    pending.add(settled);
    return run.id;
  }

  // 대기열에서 짧은 작업 하나를 실행하고 결과를 기다린다(확인 전 상태 조회용).
  const inQueue = (task) => queue.enqueue(task);

  return { exec, start, finished, inQueue, isActive, isWorkTree, close, get: (id) => { purge(); return runs.get(id) || null; } };
}

module.exports = { createGitRunner, createGroupExecFile, StepError, STEP_TIMEOUT_MS, MAX_WAITING };

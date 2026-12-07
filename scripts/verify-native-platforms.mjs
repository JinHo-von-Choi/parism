#!/usr/bin/env node
/**
 * 게시된 네이티브 정규식 엔진 플랫폼 패키지를 **그 판본 그대로** 받아 검증한다.
 *
 * ## 왜 필요한가
 *
 * 메인 패키지가 `optionalDependencies` 로 참조하는 순간, 설치가 안 되는 플랫폼 패키지는
 * 그 호스트에서 엔진을 조용히 사라지게 만든다. 게시 전에 실제 tarball 과 바이너리를 확인한다.
 *
 * ## 검사
 *
 *   1. 8종 모두 그 판본이 레지스트리에 있다
 *   2. 받은 tarball 의 `package.json` 판본이 요청한 판본과 같다
 *   3. `bin/parism-regex` (Windows 는 `.exe`) 가 들어 있다
 *   4. 이 호스트의 플랫폼 패키지는 실제로 설치되고, 바이너리가 고정 요청에 기대한 매칭을 돌려준다
 *
 * ## 쓰기
 *
 *   node scripts/verify-native-platforms.mjs <판본>
 *
 * 하나라도 실패하면 종료 코드 1.
 *
 * 작성자: 최진호
 * 작성일: 2026-12-07
 */

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { NATIVE_PLATFORMS, scopedName } from "./native-platforms.mjs";

const version = process.argv[2];
if (!version) {
  console.error("사용법: node scripts/verify-native-platforms.mjs <판본>");
  process.exit(2);
}

/** 이 호스트의 libc. glibc 런타임이 없으면 musl 로 본다. */
function hostLibc() {
  const report = process.report?.getReport?.();
  return report?.header?.glibcVersionRuntime ? "glibc" : "musl";
}

/** 이 호스트에 설치되는 플랫폼 패키지. */
function hostPlatform() {
  return NATIVE_PLATFORMS.find((p) => {
    if (!p.os.includes(process.platform)) return false;
    if (!p.cpu.includes(process.arch)) return false;
    if (p.libc === undefined) return true;
    return process.platform !== "linux" ? p.libc.includes("msvc") : p.libc.includes(hostLibc());
  });
}

/** 고정 요청 — `a+` 를 `aaa` 에 적용하면 매칭은 `[0, 3)` 하나다. */
const PROBE_OP_FIND_ALL = 3;
const PROBE_ID          = 1;
const PROBE_PATTERN     = "a+";
const PROBE_TEXT        = "aaa";
const PROBE_EXPECTED    = [[0, 3]];

/** 길이 프레이밍 요청을 만든다. */
function encodeProbeRequest() {
  const chunks = [];
  const head   = Buffer.alloc(9);
  head.writeUInt8(PROBE_OP_FIND_ALL, 0);
  head.writeUInt32LE(PROBE_ID, 1);
  head.writeUInt32LE(1, 5);
  chunks.push(head);
  for (const value of [PROBE_PATTERN, PROBE_TEXT, ""]) {
    const bytes = Buffer.from(value, "utf8");
    const len   = Buffer.alloc(4);
    len.writeUInt32LE(bytes.length, 0);
    chunks.push(len, bytes);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

/**
 * 바이너리에 고정 요청을 보내고 첫 응답 프레임이 기대한 매칭인지 본다.
 *
 * 엔진은 표준 입력 EOF 에서 종료하지 않는다 — 빈 프레임을 계속 쓴다. 종료 코드를 기다리면
 * 정상 바이너리도 통과하지 못하고, 아무것도 하지 않는 바이너리는 통과한다.
 * 그래서 첫 프레임만 읽고 바로 끝낸다.
 *
 * @param {string} binary
 * @returns {Promise<{ ok: true } | { ok: false, reason: string }>}
 */
function probeEngine(binary) {
  return new Promise((resolve) => {
    const child = spawn(binary, [], { stdio: ["pipe", "pipe", "pipe"] });
    let buffer  = Buffer.alloc(0);
    let settled = false;
    /** @type {NodeJS.Timeout} */
    let timer;

    /** 한 번만 끝낸다 — 프레임을 읽은 뒤에는 엔진을 바로 죽인다. */
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout.removeAllListeners("data");
      child.kill("SIGKILL");
      resolve(result);
    };

    timer = setTimeout(() => finish({ ok: false, reason: "5초 안에 응답이 오지 않았다" }), 5000);

    child.on("error", (err) => finish({ ok: false, reason: `실행하지 못했다 (${err.message})` }));
    child.on("exit", (code) => finish({ ok: false, reason: `응답 프레임을 받기 전에 끝났다 (code=${code})` }));
    /** 표준 오류는 버리지 않고 비운다 — 파이프가 차면 엔진이 멈춘다. */
    child.stderr.on("data", () => {});
    /** 이미 끝난 바이너리에 쓰면 EPIPE 가 난다 — 예외로 올리지 않고 실패로 돌린다. */
    child.stdin.on("error", (err) => finish({ ok: false, reason: `요청을 쓰지 못했다 (${err.message})` }));

    child.stdout.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 4) return;
      const total = buffer.readUInt32LE(0);
      if (buffer.length < 4 + total) return;

      const body = buffer.subarray(4, 4 + total);
      if (body.length < 10) return finish({ ok: false, reason: `응답 프레임이 잘렸다 (${body.length}바이트)` });

      const status = body.readUInt8(0);
      const id     = body.readUInt32LE(1);
      const kind   = body.readUInt8(5);
      const msgLen = body.readUInt32LE(6);
      if (status !== 0 || kind !== 0) {
        const message = body.subarray(10, 10 + msgLen).toString("utf8");
        return finish({ ok: false, reason: `요청을 처리하지 못했다 (status=${status}, kind=${kind}, ${message})` });
      }
      if (id !== PROBE_ID) return finish({ ok: false, reason: `응답 id 가 ${id} 이다 (기대 ${PROBE_ID})` });

      const rest = body.subarray(10 + msgLen);
      if (rest.length < 4) return finish({ ok: false, reason: "매칭 개수를 읽을 수 없다" });

      const count   = rest.readUInt32LE(0);
      const matches = [];
      for (let i = 0; i < count; i++) {
        const offset = 4 + i * 8;
        if (rest.length < offset + 8) return finish({ ok: false, reason: "매칭 좌표가 잘렸다" });
        matches.push([rest.readUInt32LE(offset), rest.readUInt32LE(offset + 4)]);
      }

      const expected = JSON.stringify(PROBE_EXPECTED);
      if (JSON.stringify(matches) !== expected) {
        return finish({ ok: false, reason: `매칭이 ${JSON.stringify(matches)} 이다 (기대 ${expected})` });
      }
      finish({ ok: true });
    });

    child.stdin.write(encodeProbeRequest());
    child.stdin.end();
  });
}

const work = mkdtempSync(path.join(tmpdir(), "parism-native-"));
/** @type {string[]} */
const failures = [];

try {
  for (const platform of NATIVE_PLATFORMS) {
    const name = scopedName(platform);
    const dir  = path.join(work, platform.package);
    try {
      execFileSync("npm", ["pack", `${name}@${version}`, "--pack-destination", dir, "--silent"], { stdio: ["ignore", "pipe", "pipe"] });
      const tarball = execFileSync("sh", ["-c", `ls ${dir}/*.tgz`], { encoding: "utf8" }).trim();
      const unpack  = path.join(dir, "unpacked");
      execFileSync("sh", ["-c", `mkdir -p ${unpack} && tar -xzf ${tarball} -C ${unpack}`]);

      const manifest = JSON.parse(readFileSync(path.join(unpack, "package", "package.json"), "utf8"));
      if (manifest.version !== version) failures.push(`${name}: tarball 판본 ${manifest.version} != 요청 ${version}`);

      /** 파일 이름은 그 패키지의 플랫폼이 정한다 — 이 호스트가 아니다. */
      const binaryName = platform.os.includes("win32") ? "parism-regex.exe" : "parism-regex";
      const binary = path.join(unpack, "package", "bin", binaryName);
      if (!existsSync(binary)) failures.push(`${name}: bin/${binaryName} 가 없다`);
      else console.log(`${name}@${version}: tarball 확인`);
    } catch (err) {
      failures.push(`${name}@${version}: 받을 수 없다 (${err instanceof Error ? err.message : String(err)})`);
    }
  }

  /** 이 호스트의 플랫폼 패키지는 실제로 설치해서 바이너리를 돌려 본다. */
  const host = hostPlatform();
  if (!host) {
    failures.push(`이 호스트(${process.platform}-${process.arch}, libc=${hostLibc()})에 맞는 플랫폼 패키지가 목록에 없다`);
  } else {
    try {
      const project = path.join(work, "host-install");
      execFileSync("sh", ["-c", `mkdir -p ${project} && cd ${project} && npm init -y >/dev/null`], { stdio: "inherit" });
      execFileSync("npm", ["install", `${scopedName(host)}@${version}`, "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: project, stdio: "inherit" });

      const binary = path.join(project, "node_modules", "@nerdvana", host.package, "bin", process.platform === "win32" ? "parism-regex.exe" : "parism-regex");
      if (!existsSync(binary)) {
        failures.push(`${scopedName(host)}: 설치했는데 bin/parism-regex 가 없다`);
      } else {
        const probe = await probeEngine(binary);
        if (probe.ok) console.log(`${scopedName(host)}@${version}: 설치와 실행 확인`);
        else failures.push(`${scopedName(host)}: 바이너리가 고정 요청에 답하지 않는다 (${probe.reason})`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message.split("\n")[0] : String(err);
      failures.push(`${scopedName(host)}@${version}: 설치하지 못했다 (${message})`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (failures.length > 0) {
  for (const f of failures) console.error(`[parism] ${f}`);
  process.exit(1);
}
console.log("플랫폼 패키지 8종 확인 완료");

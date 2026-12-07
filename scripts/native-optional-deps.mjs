#!/usr/bin/env node
/**
 * 메인 패키지에 네이티브 정규식 엔진 플랫폼 패키지를 붙이거나, 붙일 수 있는지 확인한다.
 *
 * ## 왜 스크립트인가
 *
 * 플랫폼 패키지 8종은 메인 패키지보다 **먼저** 레지스트리에 있어야 한다. 없는데
 * `optionalDependencies` 에 적으면 `npm ci` 가 lock 파일과 어긋났다고 실패한다.
 * 그래서 붙이는 일을 한 곳에 모으고, 게시 시점에만 실행한다.
 *
 * ## 쓰기
 *
 *   node scripts/native-optional-deps.mjs --check --version 3.0.4
 *   node scripts/native-optional-deps.mjs --apply --version 3.0.4
 *
 * `--check` 는 8종이 모두 그 버전으로 레지스트리에 있는지 본다.
 *   - 8종 모두 있으면 `available=true`
 *   - 하나도 없으면 `available=false` (엔진 없이 게시)
 *   - 일부만 있으면 실패한다 — 일부만 실린 메인 패키지는 어떤 호스트에서 엔진이 조용히 사라진다
 *
 * `--apply` 는 `package.json` 의 `optionalDependencies` 에 8종을 그 버전으로 적는다.
 *
 * `GITHUB_OUTPUT` 이 있으면 `available=<값>` 을 붙인다.
 *
 * 작성자: 최진호
 * 작성일: 2026-12-07
 */

import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { NATIVE_PLATFORMS, scopedName } from "./native-platforms.mjs";

const here     = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");

const args = process.argv.slice(2);

/** `--name <값>` */
function flagValue(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

const version = flagValue("--version");
const mode    = args.includes("--apply") ? "apply" : args.includes("--check") ? "check" : undefined;

if (!version || !mode) {
  console.error("사용법: node scripts/native-optional-deps.mjs (--check | --apply) --version <판본>");
  process.exit(2);
}

/**
 * 레지스트리에 그 판본이 있는지.
 *
 * 조회 자체가 실패한 것은 "없음"이 아니다. 네트워크 오류나 레지스트리 장애를 없음으로 보면
 * 8종이 전부 없는 것으로 계산되어 엔진 참조가 조용히 빠진 채 게시된다.
 * 그래서 404만 없음으로 보고, 그 밖의 실패는 호출한 쪽에 알린다.
 */
function published(name) {
  const result = spawnSync("npm", ["view", `${name}@${version}`, "version", "--json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) throw new Error(`${name}: npm 을 실행하지 못했다 (${result.error.message})`);

  if (result.status === 0) {
    try {
      return JSON.parse(result.stdout) === version;
    } catch {
      throw new Error(`${name}: npm view 응답을 읽지 못했다 (${result.stdout.trim().slice(0, 120)})`);
    }
  }

  const stderr = result.stderr ?? "";
  if (/E404|404 Not Found/.test(stderr)) return false;
  const lines  = stderr.split("\n").map((line) => line.trim()).filter(Boolean);
  const reason = lines.find((line) => /npm error (code|network)/.test(line)) ?? lines.at(-1) ?? `종료 코드 ${result.status}`;
  throw new Error(`${name}: 레지스트리 조회에 실패했다 (${reason})`);
}

if (mode === "check") {
  const names = NATIVE_PLATFORMS.map(scopedName);
  /** @type {string[]} */
  const present = [];
  for (const name of names) {
    try {
      if (published(name)) present.push(name);
    } catch (err) {
      console.error(`플랫폼 패키지 확인에 실패했다: ${err instanceof Error ? err.message : String(err)}`);
      console.error("조회 오류를 '없음'으로 계산하면 엔진 참조가 빠진 채 게시된다. 게시하지 않는다.");
      process.exit(1);
    }
  }
  const missing = names.filter((name) => !present.includes(name));

  let available;
  if (present.length === names.length) {
    available = "true";
  } else if (present.length === 0) {
    available = "false";
  } else {
    console.error(`플랫폼 패키지가 일부만 게시되어 있다 (${present.length}/${names.length}).`);
    console.error(`없는 것: ${missing.join(", ")}`);
    console.error("8종이 모두 있거나 모두 없어야 한다 — 일부만 실으면 호스트에 따라 엔진이 조용히 사라진다.");
    process.exit(1);
  }

  console.log(`available=${available}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `available=${available}\n`);
  }
  process.exit(0);
}

/** `--apply` — package.json 에 8종을 그 판본으로 적는다. */
const manifestPath = join(repoRoot, "package.json");
const manifest     = JSON.parse(readFileSync(manifestPath, "utf8"));
manifest.optionalDependencies = Object.fromEntries(NATIVE_PLATFORMS.map((p) => [scopedName(p), version]));
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(`optionalDependencies 8종을 ${version} 으로 적었다`);

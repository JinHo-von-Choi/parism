#!/usr/bin/env node
/**
 * 후보 tarball을 **빈 소비자 프로젝트**에 설치해 검증한다.
 *
 * 저장소의 `package-lock.json`은 배포물에 실리지 않는다. 그래서 저장소 감사만으로는
 * 소비자가 받는 의존성 트리를 보장할 수 없다. 이 스크립트는 그 트리를 직접 만든다.
 *
 *   node scripts/verify-consumer.mjs <tarball>
 *
 * 검사:
 *   1. 설치한 트리의 감사 결과가 0건 (`npm audit --json`의 metadata.vulnerabilities.total)
 *   2. CLI가 뜨고 버전을 말한다
 *   3. SDK와 엔진 진입점을 import할 수 있다
 *
 * 하나라도 실패하면 종료 코드 1.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const tarball = process.argv[2];
if (!tarball) {
  console.error("usage: node scripts/verify-consumer.mjs <tarball>");
  process.exit(2);
}
const tarballPath = path.resolve(tarball);
const project = mkdtempSync(path.join(tmpdir(), "parism-consumer-"));
/** @type {string[]} */
const failures = [];

try {
  execFileSync("npm", ["init", "-y"], { cwd: project, stdio: "ignore" });
  execFileSync("npm", ["install", tarballPath, "--ignore-scripts", "--no-fund", "--no-audit"], { cwd: project, stdio: "inherit" });

  /** 1. 감사 0건 */
  let auditJson = "";
  try {
    auditJson = execFileSync("npm", ["audit", "--json"], { cwd: project, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    /** npm audit는 취약점이 있으면 0이 아닌 종료 코드를 낸다. stdout의 JSON을 그대로 쓴다. */
    auditJson = String(/** @type {{ stdout?: string }} */ (err).stdout ?? "");
  }
  const audit = JSON.parse(auditJson);
  const total = audit?.metadata?.vulnerabilities?.total ?? -1;
  if (total !== 0) failures.push(`consumer audit reported ${total} vulnerabilities (expected 0)`);
  else console.log("consumer audit: 0 vulnerabilities");

  /** 2. CLI */
  const pkgDir = path.join(project, "node_modules", "@nerdvana", "parism");
  const pkg = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8"));
  const cli = path.join(pkgDir, pkg.bin?.parism ?? "dist/index.js");
  const version = execFileSync(process.execPath, [cli, "--version"], { encoding: "utf8" }).trim();
  if (version !== pkg.version) failures.push(`CLI reported version ${version} but package.json says ${pkg.version}`);
  else console.log(`CLI: ${version}`);

  /** 3. SDK와 엔진 진입점 */
  const sdk = await import(pathToFileURL(path.join(pkgDir, "dist", "sdk", "index.js")).href);
  if (typeof sdk.sh !== "object" || sdk.sh === null) failures.push("SDK entry point does not export sh");
  const engine = await import(pathToFileURL(path.join(pkgDir, "dist", "facade", "engine.js")).href);
  if (typeof engine.createEngine !== "function") failures.push("engine entry point does not export createEngine");
  if (failures.length === 0) console.log("SDK and engine entry points import");
} catch (err) {
  failures.push(`verification failed: ${err instanceof Error ? err.message : String(err)}`);
} finally {
  rmSync(project, { recursive: true, force: true });
}

if (failures.length > 0) {
  for (const f of failures) console.error(`[parism] ${f}`);
  process.exit(1);
}

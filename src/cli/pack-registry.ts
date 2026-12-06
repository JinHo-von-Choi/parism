/**
 * 외부 파서 팩 레지스트리(`~/.parism/registry.json`).
 *
 * 항목에는 실행 방식과 호스트가 승인한 내용 해시가 함께 들어간다.
 * 승인이 없거나 승인 뒤 내용이 바뀐 팩은 어떤 진입점에서도 로드하지 않는다.
 */

import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomBytes }                                        from "node:crypto";
import path                                                   from "node:path";
import { packDigest, packHasSymlink }                         from "../parsers/external/digest.js";
import { withFileLock }                                       from "../utils/file-lock.js";

/** 호스트가 승인한 팩 내용 */
export interface PackApproval {
  /** 승인한 시점의 팩 내용 해시 */
  sha256: string;
  /** 승인 시각(ISO 8601) */
  at:     string;
}

export interface PackRegistryEntry {
  path:       string;
  addedAt?:   string;
  /** 실행 방식. worker는 결함 격리, sandbox는 보안 경계다. */
  isolation?: "worker" | "sandbox";
  approved?:  PackApproval;
}

export type PackRegistry = Record<string, PackRegistryEntry>;

export function registryPath(home: string): string {
  return path.join(home, "registry.json");
}

/** 레지스트리를 읽는다. 없거나 깨졌으면 빈 객체. */
export function readPackRegistry(home: string): PackRegistry {
  const file = registryPath(home);
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as unknown;
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as PackRegistry : {};
  } catch {
    return {};
  }
}

/** 레지스트리를 잠금 안에서 읽어 고친 뒤 원자적으로 교체한다. */
export function updatePackRegistry(home: string, mutate: (registry: PackRegistry) => void): PackRegistry {
  const file = registryPath(home);
  return withFileLock(`${file}.lock`, () => {
    const registry = readPackRegistry(home);
    mutate(registry);
    const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
    writeFileSync(tmp, JSON.stringify(registry, null, 2), { mode: 0o600 });
    try {
      renameSync(tmp, file);
    } catch (err) {
      try { unlinkSync(tmp); } catch { /** 이미 없다. */ }
      throw err;
    }
    return registry;
  });
}

/**
 * 항목이 지금 실행해도 되는 상태인지 확인한다.
 * 승인이 없거나, 승인한 내용과 지금 내용이 다르면 이유와 함께 거절한다.
 */
export function verifyPackApproval(entry: PackRegistryEntry): { ok: true; sha256: string } | { ok: false; reason: string } {
  if (!entry.approved || typeof entry.approved.sha256 !== "string") {
    return { ok: false, reason: "not approved: run `parism add <dir> --approve` to trust this pack" };
  }
  if (!existsSync(entry.path)) {
    return { ok: false, reason: `the pack directory ${entry.path} does not exist` };
  }
  if (packHasSymlink(entry.path)) {
    return { ok: false, reason: "the pack contains a symbolic link, so its content cannot be pinned" };
  }
  const now = packDigest(entry.path);
  if (now !== entry.approved.sha256) {
    return { ok: false, reason: `the pack changed since it was approved (approved ${entry.approved.sha256.slice(0, 12)}, now ${now.slice(0, 12)}); run \`parism add <dir> --approve\` again` };
  }
  return { ok: true, sha256: now };
}

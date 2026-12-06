import { cpSync, mkdirSync, rmSync } from "node:fs";
import { resolve }                   from "node:path";
import { loadIsolatedPack }          from "../parsers/external/host.js";
import { isSandboxPack }             from "../parsers/external/sandboxed.js";
import { resolveSandboxBinary }      from "../parsers/external/sandbox.js";
import { packDigest, packHasSymlink } from "../parsers/external/digest.js";
import { EXTERNAL_PARSER_DEFAULTS }  from "../config/loader.js";
import { ensureParismDirs, isValidPackName, invalidPackNameMessage, packInstallDir } from "./paths.js";
import { updatePackRegistry }        from "./pack-registry.js";

export interface AddResult {
  name:        string;
  installedTo: string;
  /** 호스트가 승인한 팩 내용 해시 */
  sha256:      string;
  /** 실행 방식. worker는 결함 격리, sandbox는 보안 경계다. */
  isolation:   "worker" | "sandbox";
}

export interface AddOptions {
  /** 팩 내용을 신뢰하고 등록한다. 주지 않으면 팩을 읽지 않고 거절한다. */
  approve?: boolean;
}

/**
 * 팩을 워커에서 읽어 이름을 확인한다. 팩 모듈은 이 스레드에서 실행하지 않는다.
 * 승인이 끝난 뒤에만 부른다.
 */
async function readPackName(packDir: string): Promise<string> {
  const pack = loadIsolatedPack(packDir, {
    timeLimitMs:   EXTERNAL_PARSER_DEFAULTS.external_time_limit_ms,
    memoryLimitMb: EXTERNAL_PARSER_DEFAULTS.external_memory_limit_mb,
  });
  await pack.close();
  return pack.name;
}

/**
 * 파서 팩을 ~/.parism/parsers/에 복사하고 registry.json에 등록한다.
 *
 * 순서: 내용 해시 → 승인 확인 → 격리 실행으로 이름 확인 → 설치 → 설치본 해시 대조 → 등록.
 * 승인이 없으면 팩 모듈을 **읽지 않는다**. 설치본 해시가 승인한 해시와 다르면 설치본을 지우고 등록하지 않는다.
 */
export async function addParserPack(
  sourcePath: string,
  parismHome?: string,
  options:    AddOptions = {},
): Promise<AddResult> {
  const source = resolve(sourcePath);
  if (packHasSymlink(source)) {
    throw new Error(`parser pack ${source} contains a symbolic link, so its content cannot be pinned; remove the link first`);
  }
  const sha256 = packDigest(source);
  if (options.approve !== true) {
    throw new Error(
      `parser pack ${source} is not approved (sha256 ${sha256}). `
      + "Re-run with --approve to trust this content; the pack is not loaded before approval.",
    );
  }
  const isolation: AddResult["isolation"] = isSandboxPack(source) ? "sandbox" : "worker";
  if (isolation === "sandbox" && resolveSandboxBinary() === undefined) {
    throw new Error(
      `parser pack ${source} has parser.wasm but the sandbox binary is not available; `
      + "set PARISM_SANDBOX_BIN or build crates/parism-sandbox",
    );
  }

  const name = await readPackName(source);
  if (!isValidPackName(name)) throw new Error(invalidPackNameMessage(name));
  const home    = ensureParismDirs(parismHome);
  const destDir = packInstallDir(home, name);

  mkdirSync(destDir, { recursive: true });
  cpSync(source, destDir, { recursive: true });
  const installed = packDigest(destDir);
  if (installed !== sha256) {
    rmSync(destDir, { recursive: true, force: true });
    throw new Error(`the installed pack does not match the approved content (approved ${sha256}, installed ${installed}); nothing was registered`);
  }

  const at = new Date().toISOString();
  updatePackRegistry(home, registry => {
    registry[name] = { path: destDir, addedAt: at, isolation, approved: { sha256, at } };
  });

  return { name, installedTo: destDir, sha256, isolation };
}

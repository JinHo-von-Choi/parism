/**
 * 실행 영수증.
 *
 * 영수증은 "이 명령이 이 작업 공간 상태에서 이 결과로 끝났다"는 기록이다.
 * 하네스(Stop 훅, CI)가 `parism receipts check`로 완료 보고를 확인하는 데 쓴다.
 *
 * 영수증이 말하지 않는 것:
 * - 시험이 요구를 제대로 검사하는지
 * - .gitignore로 제외된 파일과 저장소 밖의 변화
 * 영수증마다 바로 앞 줄의 SHA-256(prev)을 싣는다. 줄을 고치거나 중간 줄을 지우면 체인이 끊긴다.
 * 서명 키가 있으면 prev까지 포함해 HMAC-SHA256으로 서명한다. 키는 key_file을 쓰고, 없으면
 * Parism 홈에 만든 키를 쓴다. 서명은 Parism을 거치지 않고는 키 파일을 읽을 수 없는 환경에서만 위조를 막는다.
 *
 * 작성자: 최진호
 * 작성일: 2026-11-11
 */

import { spawn }                                        from "node:child_process";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, createReadStream, lstatSync, mkdirSync, openSync, readFileSync, readlinkSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path                                             from "node:path";
import { buildExecArgs }                                from "./policy.js";
import { realPathOf }                                   from "../utils/fs-path.js";

/** 영수증에 싣는 결과 요약. 파서가 시험·진단 보고서를 낸 실행에만 있다. */
export type ReceiptSummary =
  | { kind: "test";        passed: number; failed: number; skipped: number; files_failed: number }
  | { kind: "diagnostics"; errors: number; warnings: number };

/** 실행이 끝난 시점의 작업 공간 상태 */
export interface WorkspaceState {
  /** git 저장소 최상위 경로 */
  root:         string;
  git_head:     string;
  /** 작업 트리에 있는 파일의 경로와 내용을 묶은 해시. HEAD와 스테이징 여부는 들어가지 않는다. */
  state_digest: string;
  /** state_digest에 들어간 범위 */
  covers:       ("tracked" | "staged" | "untracked_names" | "untracked_content")[];
  /** 추적되지 않는 파일이 한도를 넘어 내용 해시를 뺐을 때만 있다 */
  untracked_skipped?: { files: number; reason: string };
}

export interface Receipt {
  id:              string;
  cmd:             string;
  /** 실제로 실행한 인자 */
  args:            string[];
  /** 호출자가 준 인자. 실행 전 인자 변환(machine_format)으로 달라졌을 때만 있다. */
  args_requested?: string[];
  cwd:             string;
  exit_code:       number;
  started_at:      string;
  duration_ms:     number;
  summary?:        ReceiptSummary;
  /** 파싱한 출력(표준 출력, 또는 러너가 쓴 보고서)의 SHA-256 */
  output_sha256:   string;
  /** 출력이 수집 상한에서 잘렸을 때만 있다 */
  truncated?:      true;
  /** 실행 실패 사유(timeout, cancelled, spawn_failed 등). 정상 종료와 0이 아닌 종료 코드에는 없다. */
  failure_reason?: string;
  /** 실행이 시작될 때의 작업 공간 상태. 실행 도중 상태가 바뀌었는지 판정하는 데 쓴다. */
  workspace_before?: WorkspaceState;
  /** 실행이 끝난 시점의 작업 공간 상태 */
  workspace?:      WorkspaceState;
  /** 바로 앞 영수증 줄의 SHA-256. 파일의 첫 영수증은 "genesis"다. */
  prev?:           string;
  /** HMAC-SHA256 서명. 서명 키가 있을 때만 있다. */
  sig?:            string;
}

export interface WorkspaceLimits {
  untrackedMaxFiles: number;
  untrackedMaxBytes: number;
}

/** 파싱 결과에서 영수증 요약을 꺼낸다. 시험·진단 보고서가 아니면 undefined. */
export function summarize(parsed: unknown): ReceiptSummary | undefined {
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const r = parsed as Record<string, unknown>;
  const n = (key: string): number | undefined => typeof r[key] === "number" ? r[key] as number : undefined;
  if (r.kind === "test" && n("passed") !== undefined && n("failed") !== undefined) {
    return { kind: "test", passed: n("passed")!, failed: n("failed")!, skipped: n("skipped") ?? 0, files_failed: n("files_failed") ?? 0 };
  }
  if (r.kind === "diagnostics" && n("errors") !== undefined) {
    return { kind: "diagnostics", errors: n("errors")!, warnings: n("warnings") ?? 0 };
  }
  return undefined;
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function newReceiptId(): string {
  return `rcp_${randomBytes(9).toString("base64url")}`;
}

// ── 작업 공간 상태 ─────────────────────────────────────────────────────────

/** git을 실행해 표준 출력의 해시와 앞부분 텍스트를 얻는다. 저장소 설정의 외부 프로그램은 실행하지 않는다. */
function runGit(args: string[], cwd: string, keepText: boolean): Promise<{ ok: boolean; sha: string; text: string }> {
  return new Promise(resolve => {
    const hash   = createHash("sha256");
    const chunks: Buffer[] = [];
    let child;
    try {
      child = spawn("git", buildExecArgs("git", args), {
        cwd, windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, LC_ALL: "C", LANG: "C", GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
      });
    } catch {
      resolve({ ok: false, sha: "", text: "" });
      return;
    }
    child.stdout.on("data", (chunk: Buffer) => {
      hash.update(chunk);
      if (keepText) chunks.push(chunk);
    });
    child.on("error", () => resolve({ ok: false, sha: "", text: "" }));
    child.on("close", code => resolve({
      ok: code === 0, sha: hash.digest("hex"), text: keepText ? Buffer.concat(chunks).toString("utf8") : "",
    }));
  });
}

function hashFile(file: string): Promise<string | null> {
  return new Promise(resolve => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", chunk => hash.update(chunk))
      .on("error", () => resolve(null))
      .on("end", () => resolve(hash.digest("hex")));
  });
}

/** `git status --porcelain=v2 -z`에서 읽은 작업 트리의 변경 */
interface StatusScan {
  /** 작업 트리의 내용이 인덱스와 다른 추적 파일(충돌 중인 파일 포함) */
  changed:   string[];
  /** 작업 트리에서 지워진 추적 파일 */
  deleted:   string[];
  untracked: string[];
}

function scanStatus(statusZ: string): StatusScan {
  const scan: StatusScan = { changed: [], deleted: [], untracked: [] };
  const records = statusZ.split("\0");
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!;
    const kind   = record.slice(0, 2);
    if (kind === "? ") { scan.untracked.push(record.slice(2)); continue; }
    if (kind === "u ") { scan.changed.push(record.split(" ").slice(10).join(" ")); continue; }
    if (kind !== "1 " && kind !== "2 ") continue;
    const parts    = record.split(" ");
    const worktree = parts[1]![1];
    const file     = parts.slice(kind === "1 " ? 8 : 9).join(" ");
    /** 이름 변경 항목은 원래 경로가 다음 레코드로 온다. */
    if (kind === "2 ") i++;
    /** 서브모듈 안의 변경은 다루지 않는다. 인덱스의 커밋 id를 그대로 쓴다. */
    if (parts[2]![0] === "S" || worktree === ".") continue;
    (worktree === "D" ? scan.deleted : scan.changed).push(file);
  }
  scan.untracked.sort();
  return scan;
}

/** `git ls-files -s -z`에서 경로별 모드와 blob id를 읽는다. 충돌 중인 경로(스테이지 1~3)는 넣지 않는다. */
function indexEntries(listZ: string): Map<string, { mode: string; blob: string }> {
  const entries = new Map<string, { mode: string; blob: string }>();
  for (const record of listZ.split("\0")) {
    const tab = record.indexOf("\t");
    if (tab < 0) continue;
    const [mode, blob, stage] = record.slice(0, tab).split(" ");
    if (stage === "0") entries.set(record.slice(tab + 1), { mode: mode!, blob: blob! });
  }
  return entries;
}

/** hash-object 한 번에 넘기는 경로 수와 인자 길이 상한 */
const HASH_BATCH_FILES = 200;
const HASH_BATCH_BYTES = 64 * 1024;

/**
 * 작업 트리 파일의 git blob id를 구한다. git이 커밋할 때 쓰는 id와 같아서,
 * 같은 내용이면 커밋 전과 후의 값이 같다. git이 읽지 못한 파일은 파일 내용의 SHA-256으로 대신한다.
 */
async function blobIds(root: string, files: readonly string[]): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (let start = 0; start < files.length;) {
    let end   = start;
    let bytes = 0;
    while (end < files.length && end - start < HASH_BATCH_FILES && (end === start || bytes + files[end]!.length < HASH_BATCH_BYTES)) {
      bytes += files[end]!.length + 1;
      end++;
    }
    const batch  = files.slice(start, end);
    const hashed = await runGit(["hash-object", "--", ...batch], root, true);
    const lines  = hashed.ok ? hashed.text.split("\n").filter(Boolean) : [];
    if (lines.length === batch.length) {
      batch.forEach((file, i) => ids.set(file, lines[i]!));
    } else {
      for (const file of batch) ids.set(file, `sha256:${await hashFile(path.join(root, file)) ?? "unreadable"}`);
    }
    start = end;
  }
  return ids;
}

/** 심볼릭 링크는 가리키는 경로로 식별한다. 링크가 아니거나 읽지 못하면 undefined. */
function linkTarget(file: string): string | undefined {
  try {
    return lstatSync(file).isSymbolicLink() ? `link:${readlinkSync(file)}` : undefined;
  } catch {
    return undefined;
  }
}

/**
 * cwd가 속한 git 저장소의 현재 상태를 계산한다. git 저장소가 아니거나 git을 실행할 수 없으면 undefined.
 *
 * state_digest는 작업 트리에 있는 파일의 경로와 내용으로 만든다. 추적 파일과 추적되지 않는 파일을 구분하지 않고,
 * HEAD와 스테이징 여부도 넣지 않는다. 그래서 내용이 같으면 스테이징하거나 커밋한 뒤에도 값이 같다.
 *
 * 포함하지 않는 것: .gitignore로 제외된 파일, 서브모듈 안의 변경, 실행 권한 비트, 저장소 밖.
 */
export async function workspaceState(cwd: string, limits: WorkspaceLimits): Promise<WorkspaceState | undefined> {
  const top = await runGit(["rev-parse", "--show-toplevel"], cwd, true);
  if (!top.ok) return undefined;
  const root = top.text.trim();
  if (root === "") return undefined;

  const head   = await runGit(["rev-parse", "--verify", "HEAD"], root, true);
  const status = await runGit(["status", "--porcelain=v2", "--untracked-files=all", "-z"], root, true);
  const listed = await runGit(["ls-files", "-s", "-z"], root, true);
  if (!status.ok || !listed.ok) return undefined;

  const scan    = scanStatus(status.text);
  const entries = indexEntries(listed.text);
  /** 경로 → 내용 식별자 */
  const content = new Map<string, string>();
  for (const [file, entry] of entries) {
    content.set(file, entry.mode === "120000" ? linkTarget(path.join(root, file)) ?? entry.blob : entry.blob);
  }
  for (const file of scan.deleted) content.delete(file);

  const covers: WorkspaceState["covers"] = ["tracked", "staged", "untracked_names"];
  let   skipped: WorkspaceState["untracked_skipped"];
  if (scan.untracked.length > limits.untrackedMaxFiles) {
    skipped = { files: scan.untracked.length, reason: `more than ${limits.untrackedMaxFiles} untracked files` };
  } else {
    let total = 0;
    for (const rel of scan.untracked) {
      try {
        const info = lstatSync(path.join(root, rel));
        if (info.isFile()) total += info.size;
      } catch {
        continue;
      }
      if (total > limits.untrackedMaxBytes) {
        skipped = { files: scan.untracked.length, reason: `untracked files exceed ${limits.untrackedMaxBytes} bytes` };
        break;
      }
    }
  }
  if (!skipped) covers.push("untracked_content");

  /** 내용을 읽을 파일. 추적되지 않는 파일이 한도를 넘으면 이름만 넣는다. */
  const toHash: string[] = [];
  for (const file of [...scan.changed, ...(skipped ? [] : scan.untracked)]) {
    const full = path.join(root, file);
    const link = linkTarget(full);
    if (link !== undefined) { content.set(file, link); continue; }
    let isFile = false;
    try { isFile = statSync(full).isFile(); } catch { /* 계산하는 사이에 지워진 파일 */ }
    if (isFile) toHash.push(file);
    else content.delete(file);
  }
  for (const [file, id] of await blobIds(root, toHash)) content.set(file, id);
  if (skipped) for (const file of scan.untracked) content.set(file, "untracked");

  const digest = createHash("sha256");
  for (const file of [...content.keys()].sort()) digest.update(`${file}\0${content.get(file)!}\0`);

  return {
    root,
    git_head:     head.ok ? head.text.trim().slice(0, 12) : "",
    state_digest: digest.digest("hex"),
    covers,
    ...(skipped && { untracked_skipped: skipped }),
  };
}

// ── 서명 ───────────────────────────────────────────────────────────────────

/** 서명 대상 문자열. sig를 뺀 영수증을 기록된 키 순서 그대로 직렬화한다. */
function signedBody(receipt: Receipt): string {
  const body: Partial<Receipt> = { ...receipt };
  delete body.sig;
  return JSON.stringify(body);
}

export function signReceipt(receipt: Receipt, key: Buffer): Receipt {
  return { ...receipt, sig: createHmac("sha256", key).update(signedBody(receipt)).digest("hex") };
}

export function signatureValid(receipt: Receipt, key: Buffer): boolean {
  if (typeof receipt.sig !== "string") return false;
  const expected = createHmac("sha256", key).update(signedBody(receipt)).digest();
  const given    = Buffer.from(receipt.sig, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * 서명 키를 읽는다. 키 파일이 가드가 읽기를 허용한 경로 안에 있으면 쓰지 않는다.
 * 그 위치의 키는 Parism 명령으로 읽을 수 있어 서명이 의미를 잃는다.
 */
export function loadSigningKey(
  keyFile: string | undefined, allowedPaths: readonly string[], autoKeyFile?: string,
): { key?: Buffer; warning?: string; file?: string; created?: boolean } {
  if (!keyFile) return autoKeyFile ? loadAutoKey(autoKeyFile, allowedPaths) : {};
  let real: string;
  try {
    real = realPathOf(keyFile);
  } catch {
    return { warning: `receipts.key_file ${keyFile} cannot be resolved; receipts are not signed` };
  }
  const inside = allowedPaths.some(root => {
    const base = realPathOf(root);
    return real === base || real.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
  });
  if (inside || allowedPaths.length === 0) {
    return { warning: "receipts.key_file is inside guard.allowed_paths (or paths are unrestricted), so commands could read it; receipts are not signed" };
  }
  try {
    const key = readFileSync(real);
    if (key.length < 16) return { warning: "receipts.key_file is shorter than 16 bytes; receipts are not signed" };
    return { key };
  } catch (err) {
    return { warning: `receipts.key_file cannot be read (${(err as Error).message}); receipts are not signed` };
  }
}

/** 경로가 허용 경로 안에 있는지. 허용 경로가 비어 있으면(제한 없음) 안에 있는 것으로 본다. */
function insideAllowed(file: string, allowedPaths: readonly string[]): boolean {
  if (allowedPaths.length === 0) return true;
  const real = realPathOf(file);
  return allowedPaths.some(root => {
    const base = realPathOf(root);
    return real === base || real.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
  });
}

/**
 * key_file을 정하지 않았을 때 쓰는 서명 키. 없으면 32바이트 난수로 만들고(권한 0600) 그 뒤로는 같은 키를 쓴다.
 * 키 파일이 가드가 읽기를 허용한 경로 안에 놓이면 쓰지 않는다.
 *
 * 만들 때는 임시 파일에 쓴 뒤 rename으로 게시한다. 읽는 쪽은 완성된 값만 본다.
 * 두 프로세스가 동시에 만들어도 마지막에 게시된 값을 다시 읽어 같은 키를 쓴다.
 */
function loadAutoKey(file: string, allowedPaths: readonly string[]): { key?: Buffer; warning?: string; file?: string; created?: boolean } {
  if (insideAllowed(file, allowedPaths)) {
    return { warning: `the receipt signing key ${file} would be inside guard.allowed_paths, so commands could read it; receipts are not signed. Set receipts.key_file outside allowed_paths` };
  }
  try {
    const key = readFileSync(file);
    return key.length >= 16 ? { key, file } : { warning: `${file} is shorter than 16 bytes; receipts are not signed` };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      return { warning: `the receipt signing key ${file} cannot be used (${(err as Error).message}); receipts are not signed` };
    }
  }
  try {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const key = randomBytes(32);
    const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
    try {
      writeFileSync(tmp, key, { mode: 0o600, flag: "wx" });
      renameSync(tmp, file);
    } finally {
      try { unlinkSync(tmp); } catch { /** 이미 옮겨졌다. */ }
    }
    /** 다른 프로세스가 먼저 게시했을 수 있다. 게시된 값을 다시 읽어 그 키를 쓴다. */
    const published = readFileSync(file);
    if (published.length < 16) return { warning: `${file} is shorter than 16 bytes; receipts are not signed` };
    return { key: published, file, ...(published.equals(key) && { created: true }) };
  } catch (err) {
    return { warning: `the receipt signing key ${file} cannot be used (${(err as Error).message}); receipts are not signed` };
  }
}

// ── 보관 ───────────────────────────────────────────────────────────────────

export interface ReceiptRetention {
  maxEntries: number;
  maxAgeDays: number;
}

/** 체인의 첫 영수증이 prev에 싣는 값 */
export const CHAIN_GENESIS = "genesis";

/**
 * 영수증 파일 밖에 두는 신뢰 위치. 파일만으로는 끝부분 삭제를 알 수 없어서 따로 남긴다.
 * head_prev는 지금 파일의 첫 줄이 싣는 prev, tail_sha256은 마지막 줄의 해시다.
 */
export interface ChainAnchor {
  version:     1;
  entries:     number;
  head_prev:   string;
  tail_sha256: string;
  tail_id:     string;
}

/** 한 번에 읽은 영수증 파일 상태. 판정과 체인 검사가 같은 줄을 본다. */
export interface ReceiptSnapshot {
  lines:    string[];
  receipts: Receipt[];
  chain:    ChainReport;
  anchor?:  ChainAnchor;
}

/** 이 시간이 넘게 남은 잠금은 낡은 것으로 보고 가져온다. */
const LOCK_STALE_MS = 5_000;
/** 잠금을 기다리는 최대 시간. */
const LOCK_WAIT_MS = 2_000;

/** 동기 대기. 잠금을 기다리는 동안만 쓴다. */
const SLEEP_SLOT = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
function sleepSync(ms: number): void {
  Atomics.wait(SLEEP_SLOT, 0, 0, ms);
}

/** 줄 단위 JSON 파일에 영수증을 남긴다. 결과 본문은 남기지 않는다. */
export class ReceiptStore {
  readonly file: string;
  private readonly lockFile:   string;
  private readonly anchorFile: string;

  constructor(dir: string, private readonly retention: ReceiptRetention) {
    this.file       = path.join(dir, "receipts.jsonl");
    this.lockFile   = `${this.file}.lock`;
    this.anchorFile = `${this.file}.anchor.json`;
  }

  /**
   * 영수증을 남긴다. 바로 앞 줄의 해시를 prev에 넣은 뒤 서명 함수가 있으면 서명한다.
   * 읽기·쓰기·보관 정리를 잠금 안에서 한 번에 하고, 파일은 임시 파일에 쓴 뒤 rename으로 교체한다.
   * 실제로 남긴 영수증(prev와 sig 포함)을 돌려준다.
   */
  append(receipt: Receipt, sign?: (r: Receipt) => Receipt): Receipt {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    return this.withLock(() => {
      const lines   = this.rawLines();
      const last    = lines.at(-1);
      const chained: Receipt = { ...receipt, prev: last === undefined ? CHAIN_GENESIS : sha256(last) };
      const final   = sign ? sign(chained) : chained;
      this.writeLines(this.pruneLines([...lines, JSON.stringify(final)]));
      return final;
    });
  }

  /** 파일의 줄을 그대로 읽는다. 빈 줄은 뺀다. */
  rawLines(): string[] {
    try {
      return readFileSync(this.file, "utf8").split("\n").filter(line => line.trim() !== "");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  /** 기록된 영수증을 오래된 순서로 읽는다. 읽을 수 없는 줄은 건너뛴다. */
  list(): Receipt[] {
    const out: Receipt[] = [];
    for (const line of this.rawLines()) {
      const value = parseReceiptLine(line);
      if (value) out.push(value);
    }
    return out;
  }

  /** 파일을 한 번 읽어 판정에 쓸 영수증과 체인 검사 결과를 함께 돌려준다. */
  snapshot(key?: Buffer): ReceiptSnapshot {
    const lines  = this.rawLines();
    const anchor = this.readAnchor();
    const receipts: Receipt[] = [];
    for (const line of lines) {
      const value = parseReceiptLine(line);
      if (value) receipts.push(value);
    }
    return { lines, receipts, chain: verifyChain(lines, key, anchor), ...(anchor && { anchor }) };
  }

  /**
   * 보관 기간이 지났거나 개수를 넘은 영수증을 지운다.
   * 파일 앞부분에서 연속으로만 지운다 — 중간 줄을 지우면 뒤 줄의 prev가 깨진다.
   * 실행이 역순으로 끝나면 앞 줄이 더 최신일 수 있는데, 그 경우에도 앞부분만 지우므로 체인은 유지된다.
   */
  private pruneLines(lines: readonly string[]): string[] {
    const cutoff  = Date.now() - this.retention.maxAgeDays * 86_400_000;
    let   ageDrop = 0;
    while (ageDrop < lines.length) {
      const started = parseReceiptLine(lines[ageDrop]!)?.started_at;
      if (started === undefined || !(Date.parse(started) < cutoff)) break;
      ageDrop++;
    }
    const countDrop = Math.max(0, lines.length - this.retention.maxEntries);
    return lines.slice(Math.min(lines.length, Math.max(ageDrop, countDrop)));
  }

  /** 줄을 임시 파일에 쓴 뒤 rename으로 교체하고, 신뢰 위치를 갱신한다. */
  private writeLines(lines: readonly string[]): void {
    const body = lines.length > 0 ? `${lines.join("\n")}\n` : "";
    const tmp  = `${this.file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
    writeFileSync(tmp, body, { mode: 0o600 });
    try {
      renameSync(tmp, this.file);
    } finally {
      try { unlinkSync(tmp); } catch { /** 이미 옮겨졌다. */ }
    }
    this.writeAnchor(lines);
  }

  private writeAnchor(lines: readonly string[]): void {
    const first = lines.length > 0 ? parseReceiptLine(lines[0]!) : undefined;
    const last  = lines.at(-1);
    const anchor: ChainAnchor = {
      version:     1,
      entries:     lines.length,
      head_prev:   first?.prev ?? CHAIN_GENESIS,
      tail_sha256: last === undefined ? "" : sha256(last),
      tail_id:     (last !== undefined ? parseReceiptLine(last)?.id : undefined) ?? "",
    };
    const tmp = `${this.anchorFile}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
    writeFileSync(tmp, JSON.stringify(anchor), { mode: 0o600 });
    try {
      renameSync(tmp, this.anchorFile);
    } finally {
      try { unlinkSync(tmp); } catch { /** 이미 옮겨졌다. */ }
    }
  }

  private readAnchor(): ChainAnchor | undefined {
    try {
      const value = JSON.parse(readFileSync(this.anchorFile, "utf8")) as ChainAnchor;
      const ok = value.version === 1 && typeof value.entries === "number" && typeof value.head_prev === "string"
        && typeof value.tail_sha256 === "string" && typeof value.tail_id === "string";
      return ok ? value : undefined;
    } catch {
      return undefined;
    }
  }

  /** 읽기·수정·쓰기를 직렬화한다. 잠금이 낡으면 가져온다. */
  private withLock<T>(fn: () => T): T {
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        closeSync(openSync(this.lockFile, "wx", 0o600));
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
        try {
          if (Date.now() - statSync(this.lockFile).mtimeMs > LOCK_STALE_MS) { unlinkSync(this.lockFile); continue; }
        } catch {
          continue;
        }
        if (Date.now() >= deadline) throw new Error(`the receipt store ${this.file} is locked by another process`, { cause: err });
        sleepSync(5);
      }
    }
    try {
      return fn();
    } finally {
      try { unlinkSync(this.lockFile); } catch { /** 이미 없다. */ }
    }
  }
}

function parseReceiptLine(line: string): Receipt | undefined {
  try {
    const value = JSON.parse(line) as Receipt;
    return typeof value.id === "string" && typeof value.cmd === "string" && Array.isArray(value.args) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** 체인과 서명 검사에서 찾은 문제 하나 */
export interface ChainProblem {
  /** 파일 안의 줄 번호(1부터) */
  line:    number;
  id?:     string;
  reason:  "unreadable" | "chain_broken" | "unsigned" | "bad_signature";
  detail:  string;
}

export interface ChainReport {
  ok:       boolean;
  entries:  number;
  signed:   boolean;
  /** 신뢰 위치(앵커)와 대조했는지 */
  anchored: boolean;
  problems: ChainProblem[];
}

/**
 * 영수증 파일의 체인과 서명을 검사한다.
 * 줄을 고치면 그 줄의 서명과 다음 줄의 prev가 맞지 않는다. 중간 줄을 지우면 다음 줄의 prev가 맞지 않는다.
 * 첫 줄의 prev는 파일만으로는 검사할 수 없다(보관 한도로 앞 줄이 지워졌을 수 있다).
 * 앵커를 주면 첫 줄의 prev, 마지막 줄의 해시, 줄 수를 대조해 앞뒤 삭제와 외부 추가를 잡는다.
 * 키를 주면 서명 없는 영수증과 서명이 틀린 영수증도 문제로 센다.
 */
export function verifyChain(lines: readonly string[], key?: Buffer, anchor?: ChainAnchor): ChainReport {
  const problems: ChainProblem[] = [];
  lines.forEach((line, index) => {
    const receipt = parseReceiptLine(line);
    if (!receipt) {
      problems.push({ line: index + 1, reason: "unreadable", detail: "the line is not a receipt" });
      return;
    }
    if (index > 0 && receipt.prev !== undefined && receipt.prev !== sha256(lines[index - 1]!)) {
      problems.push({ line: index + 1, id: receipt.id, reason: "chain_broken", detail: "prev does not match the line before it: a line was edited, removed or inserted" });
    }
    if (index > 0 && receipt.prev === undefined && parseReceiptLine(lines[index - 1]!)?.prev !== undefined) {
      problems.push({ line: index + 1, id: receipt.id, reason: "chain_broken", detail: "the receipt has no prev after a chained receipt" });
    }
    if (key) {
      if (typeof receipt.sig !== "string") problems.push({ line: index + 1, id: receipt.id, reason: "unsigned", detail: "the receipt has no signature" });
      else if (!signatureValid(receipt, key)) problems.push({ line: index + 1, id: receipt.id, reason: "bad_signature", detail: "the signature does not match the signing key" });
    }
  });
  if (anchor) {
    if (lines.length < anchor.entries) {
      problems.push({ line: lines.length, reason: "chain_broken", detail: `the file has ${lines.length} line(s) but the anchor recorded ${anchor.entries}: lines were removed` });
    } else if (lines.length === anchor.entries) {
      const first = parseReceiptLine(lines[0]!);
      if (first && (first.prev ?? CHAIN_GENESIS) !== anchor.head_prev) {
        problems.push({ line: 1, id: first.id, reason: "chain_broken", detail: "the first line's prev does not match the anchor: the head was replaced" });
      }
      const last = lines.at(-1);
      if (last !== undefined && sha256(last) !== anchor.tail_sha256) {
        problems.push({ line: lines.length, reason: "chain_broken", detail: "the last line does not match the anchor: the tail was replaced or truncated" });
      }
    } else {
      const next = parseReceiptLine(lines[anchor.entries]!);
      if (!next || next.prev !== anchor.tail_sha256) {
        problems.push({ line: anchor.entries + 1, ...(next && { id: next.id }), reason: "chain_broken", detail: "lines were added outside the store" });
      }
    }
  }
  return { ok: problems.length === 0, entries: lines.length, signed: key !== undefined, anchored: anchor !== undefined, problems };
}

// ── 검증 ───────────────────────────────────────────────────────────────────

export type CheckVerdict = "ok" | "missing" | "failed" | "stale" | "unverifiable" | "bad_signature";

export interface CheckItem {
  command: string[];
  verdict: CheckVerdict;
  detail:  string;
  receipt_id?: string;
}

export interface CheckReport {
  ok:    boolean;
  cwd:   string;
  items: CheckItem[];
  /** 영수증 파일의 체인·서명 검사. 문제가 있으면 ok는 false다. */
  chain?: ChainReport;
}

function sameArgs(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** 두 상태의 해시 범위가 같은지. 추적되지 않는 파일 내용이 해시에 없으면 비교할 수 없다. */
function comparable(a: WorkspaceState, b: WorkspaceState): boolean {
  if (a.untracked_skipped !== undefined || b.untracked_skipped !== undefined) return false;
  return a.covers.length === b.covers.length && a.covers.every(c => b.covers.includes(c));
}

function describeFailure(receipt: Receipt): string | undefined {
  if (receipt.failure_reason) return `the run ended with ${receipt.failure_reason}`;
  if (receipt.exit_code !== 0) return `exit code ${receipt.exit_code}`;
  const s = receipt.summary;
  if (s?.kind === "test" && (s.failed > 0 || s.files_failed > 0)) return `${s.failed} failed test(s), ${s.files_failed} file(s) that did not run`;
  if (s?.kind === "diagnostics" && s.errors > 0) return `${s.errors} error(s)`;
  return undefined;
}

/**
 * 명령마다 가장 최근 영수증을 찾아 통과 여부를 판정한다.
 *
 *   missing       이 작업 공간에서 그 명령을 실행한 영수증이 없다
 *   bad_signature 서명 키가 있는데 서명이 맞지 않는다
 *   failed        종료 코드가 0이 아니거나 실패한 시험·오류가 있다
 *   unverifiable  영수증에 작업 공간 상태가 없다(git 저장소가 아니었다), 실행 도중 상태가 바뀌었다,
 *                 또는 해시 범위가 달라 상태를 비교할 수 없다
 *   stale         실행 뒤 작업 공간이 바뀌었다
 *
 * 명령을 다시 실행하지 않는다.
 */
export async function checkReceipts(input: {
  receipts: readonly Receipt[];
  commands: readonly (readonly string[])[];
  cwd:      string;
  limits:   WorkspaceLimits;
  key?:     Buffer;
  /** 같은 스냅샷에서 얻은 체인 검사. 주면 그 결과가 ok여야 통과로 본다. */
  chain?:   ChainReport;
}): Promise<CheckReport> {
  const current = await workspaceState(input.cwd, input.limits);
  const realCwd = realPathOf(input.cwd);
  const items: CheckItem[] = [];

  for (const command of input.commands) {
    const [cmd, ...args] = command;
    const matches = input.receipts.filter(r =>
      r.cmd === cmd
      && (sameArgs(r.args_requested ?? r.args, args) || sameArgs(r.args, args))
      && (current && r.workspace ? r.workspace.root === current.root : realPathOf(r.cwd) === realCwd));
    const latest = matches.sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at)).at(-1);
    const item = (verdict: CheckVerdict, detail: string): void => {
      items.push({ command: [...command], verdict, detail, ...(latest && { receipt_id: latest.id }) });
    };

    if (!latest) { item("missing", "no receipt for this command in this workspace"); continue; }
    if (input.key && !signatureValid(latest, input.key)) { item("bad_signature", "the receipt signature does not match the signing key"); continue; }
    const failure = describeFailure(latest);
    if (failure) { item("failed", failure); continue; }
    if (!latest.workspace || !current) { item("unverifiable", "no workspace state to compare (not a git repository)"); continue; }
    if (latest.workspace_before && latest.workspace_before.state_digest !== latest.workspace.state_digest) {
      item("unverifiable", `the workspace changed while the command was running (${latest.started_at}); the result does not describe the state it ran on`);
      continue;
    }
    if (!comparable(latest.workspace, current)) {
      item("unverifiable", "the hashed scope of the receipt and the current state differ (untracked content was not hashed), so the states cannot be compared");
      continue;
    }
    if (latest.workspace.state_digest !== current.state_digest) { item("stale", `the workspace changed after the run at ${latest.started_at}`); continue; }
    item("ok", `passed at ${latest.started_at}`);
  }
  const chainOk = input.chain === undefined || input.chain.ok;
  return { ok: items.every(i => i.verdict === "ok") && chainOk, cwd: realCwd, items, ...(input.chain && { chain: input.chain }) };
}

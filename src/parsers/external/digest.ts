/**
 * 외부 파서 팩의 내용 해시.
 *
 * 승인한 시점의 내용과 실제 실행 대상의 내용이 같은지 확인하는 데 쓴다.
 * 경로와 내용을 함께 넣으므로 파일 이름만 바꿔도, 내용만 바꿔도 해시가 달라진다.
 */

import { createHash }                     from "node:crypto";
import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import path                               from "node:path";

interface Walked {
  files:    string[];
  symlinks: string[];
}

function walk(dir: string, rel: string, out: Walked): void {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const relPath = rel === "" ? entry.name : `${rel}/${entry.name}`;
    const full    = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) out.symlinks.push(relPath);
    else if (entry.isDirectory()) walk(full, relPath, out);
    else if (entry.isFile()) out.files.push(relPath);
  }
}

/** 팩 디렉터리에 심볼릭 링크가 있는지. 링크는 가리키는 내용이 바뀌어도 경로가 같아 해시로 잡히지 않는다. */
export function packHasSymlink(packDir: string): boolean {
  const out: Walked = { files: [], symlinks: [] };
  walk(packDir, "", out);
  return out.symlinks.length > 0;
}

/** 팩 디렉터리의 내용 해시(SHA-256, hex). */
export function packDigest(packDir: string): string {
  const out: Walked = { files: [], symlinks: [] };
  walk(packDir, "", out);
  const hash = createHash("sha256");
  for (const rel of [...out.files, ...out.symlinks].sort()) {
    hash.update(rel);
    hash.update("\0");
    const full = path.join(packDir, rel);
    if (out.symlinks.includes(rel)) {
      hash.update(`link:${readlinkSync(full)}`);
    } else {
      hash.update(readFileSync(full));
    }
    hash.update("\0");
  }
  return hash.digest("hex");
}

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { safeResolve, type StorageAdapter } from "./adapter.js";

/** Content-addressed files under a configured root directory. Keys look like
 * `documents/<sha256>.pdf` — the intake layer owns key generation. */
export class LocalDiskStorage implements StorageAdapter {
  constructor(private readonly root: string) {}

  async put(key: string, data: Buffer): Promise<void> {
    const path = safeResolve(this.root, key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
  }

  async get(key: string): Promise<Buffer> {
    const path = safeResolve(this.root, key);
    return readFile(path);
  }
}

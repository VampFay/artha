/**
 * LocalFileStore — local filesystem storage (dev only).
 * Production uses S3FileStore.
 */

import { promises as fs } from "fs";
import path from "path";
import { FileStore } from "./file-store";

const DEFAULT_UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(process.cwd(), "uploads");

export class LocalFileStore implements FileStore {
  private readonly baseDir: string;

  constructor(baseDir: string = DEFAULT_UPLOAD_DIR) {
    this.baseDir = path.resolve(baseDir);
    // Ensure upload dir exists
    fs.mkdir(this.baseDir, { recursive: true }).catch(() => {});
  }

  private resolveSafePath(key: string): string {
    if (!key || typeof key !== "string") {
      throw new Error("Invalid storage key: key must be a non-empty string");
    }
    if (key.includes("\0")) {
      throw new Error("Invalid storage key: null byte detected");
    }
    if (
      path.isAbsolute(key) ||
      key.startsWith("/") ||
      key.startsWith("\\") ||
      /^[a-zA-Z]:/.test(key)
    ) {
      throw new Error("Invalid storage key: absolute paths are not allowed");
    }

    const fullPath = path.resolve(this.baseDir, key);
    const relative = path.relative(this.baseDir, fullPath);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error("Invalid storage key: path traversal detected");
    }
    return fullPath;
  }

  private async ensureNoSymlinkEscape(fullPath: string): Promise<string> {
    const realBase = await fs.realpath(this.baseDir).catch(() => this.baseDir);

    // Check every existing ancestor (and the target itself if it exists)
    let cursor = fullPath;
    while (true) {
      try {
        const realCursor = await fs.realpath(cursor);
        const rel = path.relative(realBase, realCursor);
        if (rel.startsWith("..") || path.isAbsolute(rel)) {
          throw new Error("Invalid storage key: symlink escape detected");
        }
        return cursor === fullPath ? realCursor : fullPath;
      } catch (err: any) {
        if (err?.code !== "ENOENT") {
          throw err;
        }
        const parent = path.dirname(cursor);
        if (parent === cursor || parent === this.baseDir) {
          break;
        }
        cursor = parent;
      }
    }

    return fullPath;
  }

  async save(key: string, buffer: Buffer, _contentType: string): Promise<string> {
    const fullPath = this.resolveSafePath(key);
    await this.ensureNoSymlinkEscape(fullPath);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    // Re-check after directory creation in case of race/symlinked parent
    await this.ensureNoSymlinkEscape(fullPath);
    await fs.writeFile(fullPath, buffer);
    return key;
  }

  async read(key: string): Promise<Buffer> {
    const fullPath = this.resolveSafePath(key);
    const safePath = await this.ensureNoSymlinkEscape(fullPath);
    return fs.readFile(safePath);
  }

  async delete(key: string): Promise<boolean> {
    const fullPath = this.resolveSafePath(key);
    await this.ensureNoSymlinkEscape(fullPath);
    try {
      await fs.unlink(fullPath);
      return true;
    } catch {
      return false;
    }
  }

  async exists(key: string): Promise<boolean> {
    const fullPath = this.resolveSafePath(key);
    await this.ensureNoSymlinkEscape(fullPath);
    try {
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }

  async getSignedUrl(key: string, _expirySeconds?: number): Promise<string> {
    this.resolveSafePath(key);
    const safeSegments = key.split(/[\\/]+/).map(encodeURIComponent).join("/");
    // Local dev: return a direct URL
    return `/uploads/${safeSegments}`;
  }
}

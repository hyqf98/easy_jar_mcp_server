import os from 'os';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

const TEMP_PREFIX = 'easy-jar-mcp-';
const activeTempPaths: Set<string> = new Set();

export function createTempDir(prefix?: string): string {
  const dir = path.join(os.tmpdir(), `${TEMP_PREFIX}${prefix || ''}${crypto.randomUUID()}`);
  fs.mkdirSync(dir, { recursive: true });
  activeTempPaths.add(dir);
  return dir;
}

export function createTempFile(suffix?: string): string {
  const dir = path.join(os.tmpdir(), `${TEMP_PREFIX}files`);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${crypto.randomUUID()}${suffix || ''}`);
  activeTempPaths.add(filePath);
  return filePath;
}

export function cleanup(targetPath: string): void {
  try {
    const stat = fs.statSync(targetPath);
    if (stat.isDirectory()) {
      fs.rmSync(targetPath, { recursive: true, force: true });
    } else {
      fs.unlinkSync(targetPath);
    }
    activeTempPaths.delete(targetPath);
  } catch {}
}

export function cleanupAll(): void {
  for (const p of activeTempPaths) {
    try {
      const stat = fs.statSync(p);
      if (stat.isDirectory()) {
        fs.rmSync(p, { recursive: true, force: true });
      } else {
        fs.unlinkSync(p);
      }
    } catch {}
  }
  activeTempPaths.clear();
}

let registered = false;
export function registerCleanupOnExit(): void {
  if (registered) return;
  registered = true;
  process.on('exit', cleanupAll);
  process.on('SIGINT', () => {
    cleanupAll();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    cleanupAll();
    process.exit(143);
  });
}

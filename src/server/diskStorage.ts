import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

let atomicWriteCounter = 0;

export function atomicWriteJsonFile(targetPath: string, payload: unknown): void {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const serialized = JSON.stringify(payload, null, 2);
  atomicWriteCounter = (atomicWriteCounter + 1) % Number.MAX_SAFE_INTEGER;
  const nonce = crypto.randomBytes(4).toString('hex');
  const tmpPath = `${targetPath}.tmp.${process.pid}.${atomicWriteCounter}.${nonce}`;
  const backupPath = `${targetPath}.bak`;

  try {
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    if (fs.existsSync(targetPath)) {
      try {
        fs.copyFileSync(targetPath, backupPath);
      } catch {
        // Ignore best-effort backup copy failure
      }
    }
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }
}

export function readJsonWithBackup<T>(targetPath: string): T | null {
  const candidates = [targetPath, `${targetPath}.bak`];
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = fs.readFileSync(filePath, 'utf8');
      if (!raw.trim()) continue;
      return JSON.parse(raw) as T;
    } catch {
      // Try next fallback candidate
    }
  }
  return null;
}

export function preserveCorruptFileIfPresent(targetPath: string): string | null {
  const candidates = [targetPath, `${targetPath}.bak`];
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size === 0) continue;
      const archivePath = `${targetPath}.corrupt.${Date.now()}`;
      fs.copyFileSync(filePath, archivePath);
      return archivePath;
    } catch {
      // Ignore best-effort preservation failure
    }
  }
  return null;
}


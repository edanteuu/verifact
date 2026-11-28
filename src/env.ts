/** Minimal .env loader (no dependency): KEY=VALUE lines, # comments. */
import { readFileSync } from 'node:fs';
import path from 'node:path';

export function loadEnv(): void {
  for (const file of ['.env', '.env.local']) {
    try {
      const raw = readFileSync(path.join(process.cwd(), file), 'utf8');
      for (const line of raw.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq === -1) continue;
        const key = trimmed.slice(0, eq).trim();
        const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        if (!(key in process.env)) process.env[key] = value;
      }
    } catch {
      // missing file is fine
    }
  }
}

export function requiredEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var ${name} — see .env.example / SETUP.md`);
  return v;
}

// What a running Claude Code is doing, from the status file it keeps itself (~/.claude/sessions/<pid>.json).
// Not a documented format: when it is missing or changes this returns null and terminal.js falls back to CPU activity.
import fs from 'fs';
import path from 'path';
import { userHome } from './platform.js';

/** 'working' | 'asking' (question or permission) | 'done' (finished, no reply yet) | 'idle' (nothing asked yet) | null */
export function claudeStatus(pid, dir = path.join(userHome(), '.claude', 'sessions')) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, `${pid}.json`), 'utf8'));
    if (s.status === 'busy') return 'working';
    if (s.status === 'waiting') return 'asking';
    if (s.status === 'idle') return s.promptedAt ? 'done' : 'idle';
  } catch {}
  return null;
}

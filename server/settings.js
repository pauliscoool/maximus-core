import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { dataDir } from './platform.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SETTINGS_PATH = path.join(dataDir(), 'settings.json');

const DEFAULTS = {
  // AI
  aiModel: 'auto',
  maxTokens: 8192,
  systemPrompt: `You are a personal AI assistant. Be direct and warm, and keep answers short unless the question needs depth.

Put code, and text meant to be copied, in a fenced code block with its language. When asked for a website or a small app, give the complete code in one self-contained HTML file.`,

  // Identity
  language: 'en',
  userName: 'User',
  assistantName: 'Maximus AI',
  assistantAvatar: 'M',
  greetingMessage: 'Good to see you',

  // Appearance
  accentColor: '#7c6af7',
  fontSize: '15',
  bubbleRadius: '18',

  // Dashboard page: { hide, liveFrom, graph, range }, checked in system-stats.js
  dashboard: {},

  // Video player: { start, max, dataSaver, hardware }, checked in video-stream.js
  video: {},

  // Briefing
  briefingTime: '0 7 * * *',
  briefingEnabled: true,
  bibleTranslation: 'de4e12af7f28f599-02',

  // Behavior
  historyLimit: 40,
  memoryEnabled: true,
  webSearchEnabled: true,
};

function load() {
  try {
    if (fs.existsSync(SETTINGS_PATH)) {
      const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
      if (raw.assistantName === 'Maximus Dev') delete raw.assistantName; // an old default, saved by every change
      if (raw.maxTokens === 1024) delete raw.maxTokens; // the old default, saved by every change; it cut long answers off
      // The old default instructions, also saved by every change: long rules in them kept small models from using tools.
      if (crypto.createHash('sha256').update(String(raw.systemPrompt)).digest('hex') === '9ff262681d17b2e792d3febf3aacf916301a5eac7080b1b6bb3e9ad8076b937e') delete raw.systemPrompt;
      return { ...DEFAULTS, ...raw };
    }
  } catch {}
  return { ...DEFAULTS };
}

function save(updates) {
  const current = load();
  const next = { ...current, ...updates };
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2));
  return next;
}

function get(key) {
  return load()[key] ?? DEFAULTS[key];
}

export { load, save, get, DEFAULTS };

/**
 * Subscription gate (stub), for optional paid services. The code itself is AGPL-3.0, see LICENSE.
 * Off by default. With MAXIMUS_REQUIRE_LICENSE=1, Assistant AI needs a license (file or env).
 */
import fs from 'fs';
import path from 'path';
import { dataDir } from './platform.js';

const LICENSE_FILE = () => path.join(dataDir(), 'maximus-license.json');

export function readLicense() {
  try {
    const p = LICENSE_FILE();
    if (!fs.existsSync(p)) {
      if (process.env.MAXIMUS_LICENSE_KEY) {
        return {
          key: process.env.MAXIMUS_LICENSE_KEY,
          plan: process.env.MAXIMUS_LICENSE_PLAN || 'assistant',
          status: 'active',
          source: 'env',
        };
      }
      return null;
    }
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

export function writeLicense(payload) {
  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true });
  const data = {
    key: String(payload.key || '').trim(),
    plan: payload.plan || 'assistant',
    status: payload.status || 'active',
    email: payload.email || '',
    updatedAt: new Date().toISOString(),
    source: 'file',
  };
  fs.writeFileSync(LICENSE_FILE(), JSON.stringify(data, null, 2), 'utf8');
  return data;
}

export function clearLicense() {
  try { fs.unlinkSync(LICENSE_FILE()); } catch {}
}

/** Assistant AI allowed when license looks active. */
export function assistantAllowed() {
  // The gate is off unless a seller turns it on; a self-hosted owner uses their own AI key.
  if (process.env.MAXIMUS_REQUIRE_LICENSE !== '1') return true;
  const lic = readLicense();
  if (!lic?.key) return false;
  if (lic.status && lic.status !== 'active') return false;
  // Stub: any non-empty key with length >= 8 unlocks until website API exists
  return String(lic.key).trim().length >= 8;
}

export function licenseStatusPayload() {
  const lic = readLicense();
  const allowed = assistantAllowed();
  return {
    assistantAllowed: allowed,
    hasLicense: !!lic?.key,
    plan: lic?.plan || null,
    email: lic?.email || null,
    status: allowed ? 'active' : (lic ? lic.status || 'invalid' : 'missing'),
    updatesUrl: process.env.MAXIMUS_UPDATES_URL || '',
    accountUrl: process.env.MAXIMUS_ACCOUNT_URL || '',
  };
}

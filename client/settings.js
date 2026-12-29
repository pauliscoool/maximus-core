// ── Load settings from server ─────────────────────────────────────────────────
let currentSettings = {};
let defaultSystemPrompt = '';

async function loadSettings() {
  const res = await fetch('/api/settings');
  currentSettings = await res.json();
  defaultSystemPrompt = currentSettings.systemPrompt;
  populateForm(currentSettings);
  applyPreview(currentSettings);
}

// ── Populate all form fields ──────────────────────────────────────────────────
function populateForm(s) {
  setVal('maxTokens', s.maxTokens);
  setVal('historyLimit', s.historyLimit);
  setVal('systemPrompt', s.systemPrompt);

  setVal('userName', s.userName);
  setVal('greetingMessage', s.greetingMessage);
  setVal('assistantName', s.assistantName);
  setVal('assistantAvatar', s.assistantAvatar);

  setVal('accentColor', s.accentColor);
  setVal('accentColorHex', s.accentColor);
  setVal('fontSize', s.fontSize);
  setVal('bubbleRadius', s.bubbleRadius);

  setCheck('briefingEnabled', s.briefingEnabled);
  // Convert cron to time picker value
  const cronParts = (s.briefingTime || '0 7 * * *').split(' ');
  const hour = cronParts[1]?.padStart(2, '0') || '07';
  const min = cronParts[0]?.padStart(2, '0') || '00';
  setVal('briefingTimePicker', `${hour}:${min}`);
  setVal('bibleTranslation', s.bibleTranslation);

  // Sliders
  updateSliderDisplay('maxTokens', s.maxTokens, v => v + ' tokens');
  updateSliderDisplay('historyLimit', s.historyLimit, v => v + ' messages');
  updateSliderDisplay('fontSize', s.fontSize, v => v + 'px');
  updateSliderDisplay('bubbleRadius', s.bubbleRadius, v => v + 'px');

  // Accent color preset highlight
  highlightPreset(s.accentColor);

  // Show/hide briefing time field
  toggleBriefingTime(s.briefingEnabled);
}

function setVal(id, val) {
  const el = document.getElementById(id);
  if (el && val !== undefined && val !== null) el.value = val;
}

function setCheck(id, val) {
  const el = document.getElementById(id);
  if (el) el.checked = !!val;
}

function updateSliderDisplay(id, val, format) {
  const display = document.getElementById(id + '-val');
  if (display) display.textContent = format(val);
}

function highlightPreset(color) {
  document.querySelectorAll('.preset-color').forEach(btn => {
    btn.classList.toggle('selected', btn.dataset.color === color);
  });
}

function toggleBriefingTime(enabled) {
  const field = document.getElementById('briefing-time-field');
  if (field) field.style.display = enabled ? '' : 'none';
}

// ── Apply live preview ────────────────────────────────────────────────────────
function applyPreview(s) {
  const bubble = document.getElementById('preview-bubble');
  if (bubble) {
    bubble.style.borderRadius = s.bubbleRadius + 'px';
    bubble.style.fontSize = s.fontSize + 'px';
    bubble.style.borderColor = s.accentColor + '55';
  }
  document.documentElement.style.setProperty('--accent', s.accentColor || '#7c6af7');
}

// ── Collect form values ───────────────────────────────────────────────────────
function collectForm() {
  const timeParts = document.getElementById('briefingTimePicker').value.split(':');
  const hour = parseInt(timeParts[0] || 7, 10);
  const min = parseInt(timeParts[1] || 0, 10);
  const briefingTime = `${min} ${hour} * * *`;

  const updates = {
    maxTokens: parseInt(getVal('maxTokens')),
    historyLimit: parseInt(getVal('historyLimit')),
    systemPrompt: getVal('systemPrompt'),

    userName: getVal('userName'),
    greetingMessage: getVal('greetingMessage'),
    assistantName: getVal('assistantName'),
    assistantAvatar: getVal('assistantAvatar'),

    accentColor: getVal('accentColor'),
    fontSize: getVal('fontSize'),
    bubbleRadius: getVal('bubbleRadius'),

    briefingEnabled: getCheck('briefingEnabled'),
    briefingTime,
    bibleTranslation: getVal('bibleTranslation'),
  };

  return updates;
}

function getVal(id) {
  return document.getElementById(id)?.value ?? '';
}

function getCheck(id) {
  return document.getElementById(id)?.checked ?? false;
}

// ── Save ──────────────────────────────────────────────────────────────────────
async function saveSettings() {
  const updates = collectForm();

  const res = await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });

  if (!res.ok) {
    showToast('Failed to save — check server logs', true);
    return;
  }

  currentSettings = (await res.json()).settings;
  showToast('Settings saved');
  applyPreview(currentSettings);
}

// ── Toast ─────────────────────────────────────────────────────────────────────
function showToast(msg, isError = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.borderColor = isError ? '#ef4444' : '';
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 3000);
}

// ── Wire up sliders ───────────────────────────────────────────────────────────
function wireSlider(id, format) {
  const el = document.getElementById(id);
  const display = document.getElementById(id + '-val');
  if (!el || !display) return;
  el.addEventListener('input', () => {
    display.textContent = format(el.value);
    if (id === 'fontSize' || id === 'bubbleRadius') {
      applyPreview({
        ...currentSettings,
        fontSize: getVal('fontSize'),
        bubbleRadius: getVal('bubbleRadius'),
        accentColor: getVal('accentColor'),
      });
    }
  });
}

// ── Wire up color picker ──────────────────────────────────────────────────────
function wireColor() {
  const picker = document.getElementById('accentColor');
  const hex = document.getElementById('accentColorHex');

  picker.addEventListener('input', () => {
    hex.value = picker.value;
    highlightPreset(picker.value);
    document.documentElement.style.setProperty('--accent', picker.value);
    applyPreview({ ...currentSettings, accentColor: picker.value });
  });

  hex.addEventListener('input', () => {
    if (/^#[0-9a-fA-F]{6}$/.test(hex.value)) {
      picker.value = hex.value;
      highlightPreset(hex.value);
      document.documentElement.style.setProperty('--accent', hex.value);
      applyPreview({ ...currentSettings, accentColor: hex.value });
    }
  });

  document.querySelectorAll('.preset-color').forEach(btn => {
    btn.addEventListener('click', () => {
      const color = btn.dataset.color;
      picker.value = color;
      hex.value = color;
      highlightPreset(color);
      document.documentElement.style.setProperty('--accent', color);
      applyPreview({ ...currentSettings, accentColor: color });
    });
  });
}

// ── Danger zone ───────────────────────────────────────────────────────────────
document.getElementById('clear-all-convos-btn').addEventListener('click', () => {
  if (!confirm('Delete ALL saved conversations? This cannot be undone.')) return;
  localStorage.removeItem('conversations');
  localStorage.removeItem('activeConvoId');
  showToast('All conversations cleared');
});

document.getElementById('disconnect-google-btn').addEventListener('click', async () => {
  if (!confirm('Disconnect your Google account?')) return;
  const res = await fetch('/api/auth/disconnect', { method: 'POST' });
  if (res.ok) showToast('Google account disconnected');
  else showToast('Failed to disconnect', true);
});

document.getElementById('reset-settings-btn').addEventListener('click', async () => {
  if (!confirm('Reset ALL settings to defaults? This cannot be undone.')) return;
  const res = await fetch('/api/settings/reset', { method: 'POST' });
  if (res.ok) {
    const data = await res.json();
    currentSettings = data.settings;
    populateForm(currentSettings);
    applyPreview(currentSettings);
    showToast('Settings reset to defaults');
  } else {
    showToast('Failed to reset', true);
  }
});

document.getElementById('reset-prompt-btn').addEventListener('click', () => {
  if (!confirm('Reset system prompt to default?')) return;
  setVal('systemPrompt', defaultSystemPrompt);
});

// ── Briefing toggle ───────────────────────────────────────────────────────────
document.getElementById('briefingEnabled').addEventListener('change', (e) => {
  toggleBriefingTime(e.target.checked);
});

// ── Save button ───────────────────────────────────────────────────────────────
document.getElementById('save-btn').addEventListener('click', saveSettings);

// ── Keyboard shortcut ─────────────────────────────────────────────────────────
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    saveSettings();
  }
});

// ── Init ──────────────────────────────────────────────────────────────────────
document.getElementById('open-ai').addEventListener('click', () => AiConnect.open());
wireSlider('maxTokens', v => v + ' tokens');
wireSlider('historyLimit', v => v + ' messages');
wireSlider('fontSize', v => v + 'px');
wireSlider('bubbleRadius', v => v + 'px');
wireColor();
loadSettings();

// ── Assistant license stub ────────────────────────────────────────────────────
async function refreshLicenseStatus() {
  const el = document.getElementById('licenseStatusText');
  if (!el) return;
  try {
    const res = await fetch('/api/license');
    if (!res.ok) {
      el.textContent = 'Could not load license (sign in required).';
      return;
    }
    const lic = await res.json();
    el.textContent = lic.assistantAllowed
      ? `Assistant unlocked (${lic.plan || 'assistant'}).`
      : `Assistant locked (${lic.status}). Terminals and stats stay free.`;
    if (lic.email) document.getElementById('licenseEmail').value = lic.email;
  } catch {
    el.textContent = 'License status unavailable.';
  }
}

document.getElementById('licenseSaveBtn')?.addEventListener('click', async () => {
  const key = document.getElementById('licenseKey')?.value?.trim() || '';
  const email = document.getElementById('licenseEmail')?.value?.trim() || '';
  const res = await fetch('/api/license', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, email }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    alert(data.error || 'Could not save license');
    return;
  }
  document.getElementById('licenseKey').value = '';
  refreshLicenseStatus();
});

document.getElementById('licenseClearBtn')?.addEventListener('click', async () => {
  await fetch('/api/license', { method: 'DELETE' });
  refreshLicenseStatus();
});

refreshLicenseStatus();

// ── Update check interval (its own file on the server, so "Reset all settings" leaves it alone) ──
{
  const select = document.getElementById('updateHours');
  fetch('/api/app-updates').then((res) => res.json()).then(({ choices, hours }) => {
    select.replaceChildren(...choices.map((h) => new Option(h === 1 ? 'Every hour' : `Every ${h} hours`, h, false, h === hours)));
    select.disabled = false;
  }).catch(() => {});
  select.addEventListener('change', async () => {
    const res = await fetch('/api/app-updates/interval', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hours: Number(select.value) }),
    });
    showToast(res.ok ? 'Saved' : 'Failed to save', !res.ok);
  });
}

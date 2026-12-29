// artifact-panel.js — must load before app.js
// Exposes: window.ArtifactPanel

const ArtifactPanel = (() => {
  let panelEl, closeBtn, resizeHandle, codeDisplay, langTag, previewFrame,
      filesList, copyBtn, downloadBtn, tabBtns;

  let currentCode = '';
  let currentLang = '';
  let currentFiles = [];
  let isResizing = false;
  let startX = 0;
  let startWidth = 0;

  const EXT_MAP = {
    javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts',
    python: 'py', py: 'py', html: 'html', htm: 'html', css: 'css',
    json: 'json', bash: 'sh', shell: 'sh', sh: 'sh', sql: 'sql',
    rust: 'rs', go: 'go', java: 'java', cpp: 'cpp', c: 'c',
    jsx: 'jsx', tsx: 'tsx', vue: 'vue', svelte: 'svelte',
    yaml: 'yaml', yml: 'yml', toml: 'toml', md: 'md', xml: 'xml',
  };

  const WEB_LANGS = ['html', 'htm', 'svg'];

  function init() {
    panelEl      = document.getElementById('artifact-panel');
    closeBtn     = document.getElementById('panel-close-btn');
    resizeHandle = document.getElementById('panel-resize-handle');
    codeDisplay  = document.getElementById('panel-code-display');
    langTag      = document.getElementById('panel-lang-tag');
    previewFrame = document.getElementById('panel-preview-frame');
    filesList    = document.getElementById('panel-files-list');
    copyBtn      = document.getElementById('panel-copy-btn');
    downloadBtn  = document.getElementById('panel-download-btn');
    tabBtns      = document.querySelectorAll('.panel-tab');

    if (!panelEl) return;

    closeBtn.addEventListener('click', close);
    copyBtn.addEventListener('click', copyCurrentCode);
    downloadBtn.addEventListener('click', downloadCurrentCode);

    tabBtns.forEach(tab => {
      tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    });

    initResizeHandle();
  }

  function open(code, lang, allFiles = []) {
    currentCode = code;
    currentLang = (lang || 'text').toLowerCase();
    currentFiles = allFiles.length > 0 ? allFiles : [{ name: inferFileName(currentLang), lang: currentLang, code }];

    renderCodeTab(code, currentLang);
    renderFilesTab();

    // Show/hide preview tab
    const previewTabBtn = document.querySelector('.panel-tab[data-tab="preview"]');
    const isPreviewable = WEB_LANGS.includes(currentLang);
    if (previewTabBtn) previewTabBtn.style.display = isPreviewable ? '' : 'none';
    if (isPreviewable) loadPreview(code);

    switchTab('code');
    panelEl.classList.add('open');
    document.dispatchEvent(new CustomEvent('panelOpened'));
  }

  function close() {
    panelEl.classList.remove('open');
    document.dispatchEvent(new CustomEvent('panelClosed'));
  }

  function isOpen() {
    return panelEl ? panelEl.classList.contains('open') : false;
  }

  function renderCodeTab(code, lang) {
    let highlighted;
    try {
      if (lang && window.hljs && hljs.getLanguage(lang)) {
        highlighted = hljs.highlight(code, { language: lang }).value;
      } else if (window.hljs) {
        highlighted = hljs.highlightAuto(code).value;
      } else {
        highlighted = escapeHtml(code);
      }
    } catch {
      highlighted = escapeHtml(code);
    }
    codeDisplay.innerHTML = highlighted;
    langTag.textContent = lang || 'code';
  }

  function loadPreview(html) {
    previewFrame.srcdoc = html;
  }

  function renderFilesTab() {
    if (!filesList) return;
    filesList.innerHTML = '';
    currentFiles.forEach((file, i) => {
      const item = document.createElement('button');
      item.className = 'file-item';
      item.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
        </svg>
        <span class="file-item-name">${file.name || inferFileName(file.lang)}</span>
        <span class="file-item-lang">${file.lang || 'code'}</span>
      `;
      item.addEventListener('click', () => {
        currentCode = file.code;
        currentLang = file.lang;
        renderCodeTab(file.code, file.lang);
        const isPreviewable = WEB_LANGS.includes((file.lang || '').toLowerCase());
        const previewTabBtn = document.querySelector('.panel-tab[data-tab="preview"]');
        if (previewTabBtn) previewTabBtn.style.display = isPreviewable ? '' : 'none';
        if (isPreviewable) loadPreview(file.code);
        switchTab('code');
      });
      filesList.appendChild(item);
    });
  }

  function switchTab(tabName) {
    tabBtns.forEach(t => t.classList.toggle('active', t.dataset.tab === tabName));
    const codeTab    = document.getElementById('panel-code-tab');
    const previewTab = document.getElementById('panel-preview-tab');
    const filesTab   = document.getElementById('panel-files-tab');
    if (codeTab)    codeTab.classList.toggle('hidden', tabName !== 'code');
    if (previewTab) previewTab.classList.toggle('hidden', tabName !== 'preview');
    if (filesTab)   filesTab.classList.toggle('hidden', tabName !== 'files');
  }

  function initResizeHandle() {
    resizeHandle.addEventListener('mousedown', (e) => {
      isResizing = true;
      startX = e.clientX;
      startWidth = panelEl.offsetWidth;
      document.body.style.userSelect = 'none';
      document.body.style.cursor = 'col-resize';
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isResizing) return;
      const delta = startX - e.clientX;
      const newWidth = Math.min(700, Math.max(300, startWidth + delta));
      panelEl.style.width = newWidth + 'px';
      panelEl.style.minWidth = newWidth + 'px';
    });

    document.addEventListener('mouseup', () => {
      if (!isResizing) return;
      isResizing = false;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    });
  }

  function copyCurrentCode() {
    navigator.clipboard.writeText(currentCode).then(() => {
      const orig = copyBtn.textContent;
      copyBtn.textContent = 'Copied!';
      setTimeout(() => { copyBtn.textContent = orig; }, 2000);
    }).catch(() => {});
  }

  function downloadCurrentCode() {
    const filename = inferFileName(currentLang);
    const blob = new Blob([currentCode], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function inferFileName(lang) {
    const ext = EXT_MAP[(lang || '').toLowerCase()] || 'txt';
    return 'code.' + ext;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  document.addEventListener('DOMContentLoaded', init);

  return { init, open, close, isOpen };
})();

window.ArtifactPanel = ArtifactPanel;

(function(){
  async function loadRegistry() {
    const fs = require('fs').promises, path = require('path');
    try { return JSON.parse(await fs.readFile(path.join(process.env.APPDATA, 'Achievement Watcher', 'cfg', 'game-registry.json'), 'utf8')); } catch { return {}; }
  }
  function ws(cmd, extra = {}) {
    return new Promise(res => {
      const s = new WebSocket('ws://localhost:8082');
      s.onopen = () => s.send(JSON.stringify({ cmd, ...extra }));
      s.onmessage = ev => { res(JSON.parse(ev.data)); s.close(); };
      s.onerror = () => res({ success: false });
    });
  }
  function escapeHtml(s) { return (s||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function describeVerdict(v) {
    switch (v.verdict) {
      case 'optimal':        return 'Optimal (matches GBE FORK)';
      case 'older-goldberg': return 'Older Goldberg - upgrade available';
      case 'other-crack':    return `Other crack (${v.crackSignature || '?'}) - swap to Goldberg`;
      case 'unknown':        return 'Unknown DLL';
      case 'legit-valve':    return 'Legit Steam (no action)';
      case 'missing':        return 'No DLL detected';
      default:               return v.verdict;
    }
  }
  function actionLabel(v) {
    return v.verdict === 'older-goldberg' ? 'Upgrade to latest Goldberg' : 'Switch to Goldberg (recommended)';
  }
  function setStatus(panel, text, kind) {
    const el = panel.querySelector('.status');
    el.textContent = text;
    el.className = 'status ' + (kind || '');
  }

  async function render(appid) {
    const reg = await loadRegistry();
    const game = reg[appid];
    if (!game) return;

    const existing = document.querySelector('.dll-panel-backdrop');
    if (existing) existing.remove();

    const backdrop = document.createElement('div');
    backdrop.className = 'dll-panel-backdrop';
    backdrop.innerHTML = `<div class="dll-panel"></div>`;
    document.body.appendChild(backdrop);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove(); });

    const panel = backdrop.querySelector('.dll-panel');
    const v = game.dllState || { verdict: 'missing' };
    panel.innerHTML = `
      <button class="close-x">&times;</button>
      <h2>${escapeHtml(game.name)}</h2>
      <div class="appid">AppID ${appid}</div>
      <div class="row"><label>Install folder</label>${escapeHtml(game.installFolder || '-')}</div>
      <div class="row">
        <label>Current DLL</label>
        <span class="verdict-badge ${v.verdict}">${describeVerdict(v)}</span>
        ${v.productName ? `<div style="color:#8892b0;font-size:12px;margin-top:4px">ProductName: ${escapeHtml(v.productName)}</div>` : ''}
        ${v.hash ? `<div style="color:#8892b0;font-size:11px;font-family:monospace;margin-top:2px">SHA256: ${v.hash.slice(0,24)}...</div>` : ''}
      </div>
      ${['older-goldberg','other-crack','unknown'].includes(v.verdict) ? `<button class="primary action-swap">${actionLabel(v)}</button>` : ''}
      ${(game.history || []).some(h => h.action === 'swap' && h.success) ? `<button class="secondary action-revert">Revert to previous backup</button>` : ''}
      <button class="secondary action-rescan">Re-scan</button>
      <div class="status"></div>
    `;

    panel.querySelector('.close-x').addEventListener('click', () => backdrop.remove());
    panel.querySelector('.action-swap')?.addEventListener('click', async () => {
      setStatus(panel, 'Swapping...', null);
      const res = await ws('dll-swap', { appid });
      if (res.success) {
        setStatus(panel, `Swap OK. Backup: ${res.backupPath}`, 'ok');
        setTimeout(() => { render(appid); window.awDllBadge?.refreshAll(); }, 500);
      } else {
        setStatus(panel, res.error?.userMessage || 'Swap failed', 'err');
      }
    });
    panel.querySelector('.action-revert')?.addEventListener('click', async () => {
      setStatus(panel, 'Reverting...', null);
      const res = await ws('dll-revert', { appid });
      if (res.success) {
        setStatus(panel, 'Reverted successfully.', 'ok');
        setTimeout(() => { render(appid); window.awDllBadge?.refreshAll(); }, 500);
      } else {
        setStatus(panel, res.error?.userMessage || 'Revert failed', 'err');
      }
    });
    panel.querySelector('.action-rescan')?.addEventListener('click', async () => {
      setStatus(panel, 'Re-scanning library...', null);
      await ws('dll-scan');
      setTimeout(() => { render(appid); window.awDllBadge?.refreshAll(); }, 500);
    });
  }

  window.addEventListener('aw:open-dll-panel', (e) => render(e.detail.appid));
  window.awDllPanel = { render };
})();
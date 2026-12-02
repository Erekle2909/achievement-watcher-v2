(function(){
  async function loadRegistry() {
    const fs = require('fs').promises, path = require('path');
    try { return JSON.parse(await fs.readFile(path.join(process.env.APPDATA, 'Achievement Watcher', 'cfg', 'game-registry.json'), 'utf8')); } catch { return {}; }
  }
  async function command(action, appid) {
    try { return await require('electron').ipcRenderer.invoke('manage-game-files', action, appid); }
    catch (error) { return { success: false, error: { userMessage: error.message } }; }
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
      <div class="appid">AppID ${escapeHtml(String(appid))}</div>
      <div class="row"><label>Install folder</label>${escapeHtml(game.installFolder || '-')}</div>
      <div class="row">
        <label>Current DLL</label>
        <span class="verdict-badge ${escapeHtml(String(v.verdict))}">${escapeHtml(String(describeVerdict(v)))}</span>
        ${v.productName ? `<div class="meta">ProductName: ${escapeHtml(v.productName)}</div>` : ''}
        ${v.hash ? `<div class="meta hash">SHA256: ${escapeHtml(String(v.hash).slice(0,24))}...</div>` : ''}
      </div>
      ${['older-goldberg','other-crack','unknown'].includes(v.verdict) ? `<button class="primary action-swap">${actionLabel(v)}</button>` : ''}
      ${(game.pending || (game.canRevert ?? (game.history || []).some(h => h.action === 'swap' && h.success))) ? `<button class="secondary action-revert">Revert to previous backup</button>` : ''}
      <button class="secondary action-rescan">Re-scan</button>
      <div class="status"></div>
    `;

    panel.querySelector('.close-x').addEventListener('click', () => backdrop.remove());
    panel.querySelector('.action-swap')?.addEventListener('click', async () => {
      setStatus(panel, 'Swapping...', null);
      panel.querySelectorAll('.action-swap,.action-revert,.action-rescan').forEach(button => { button.disabled = true; });
      const res = await command('swap', appid);
      if (res.success) {
        setStatus(panel, `Swap OK. Backup: ${res.backupPath}`, 'ok');
        setTimeout(() => { render(appid); window.awDllBadge?.refreshAll(); }, 500);
      } else {
        panel.querySelectorAll('button').forEach(button => { button.disabled = false; });
        setStatus(panel, res.error?.userMessage || 'Swap failed', 'err');
      }
    });
    panel.querySelector('.action-revert')?.addEventListener('click', async () => {
      setStatus(panel, 'Reverting...', null);
      panel.querySelectorAll('.action-swap,.action-revert,.action-rescan').forEach(button => { button.disabled = true; });
      const res = await command('revert', appid);
      if (res.success) {
        setStatus(panel, 'Reverted successfully.', 'ok');
        setTimeout(() => { render(appid); window.awDllBadge?.refreshAll(); }, 500);
      } else {
        panel.querySelectorAll('button').forEach(button => { button.disabled = false; });
        setStatus(panel, res.error?.userMessage || 'Revert failed', 'err');
      }
    });
    panel.querySelector('.action-rescan')?.addEventListener('click', async () => {
      setStatus(panel, 'Re-scanning library...', null);
      const result = await command('scan');
      if (!result.success) { setStatus(panel, result.error.userMessage, 'err'); return; }
      setTimeout(() => { render(appid); window.awDllBadge?.refreshAll(); }, 500);
    });
  }

  window.addEventListener('aw:open-dll-panel', (e) => render(e.detail.appid));
  window.awDllPanel = { render };
})();

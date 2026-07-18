(function(){
  async function loadFlag() {
    const fs = require('fs').promises, path = require('path');
    try {
      const raw = await fs.readFile(path.join(process.env.APPDATA, 'Achievement Watcher', 'cfg', 'options.ini'), 'utf8');
      return /\[dll_manager\][\s\S]*?first_run_wizard_shown\s*=\s*true/.test(raw);
    } catch { return false; }
  }
  async function persistFlag() {
    const fs = require('fs').promises, path = require('path');
    const p = path.join(process.env.APPDATA, 'Achievement Watcher', 'cfg', 'options.ini');
    let raw = '';
    try { raw = await fs.readFile(p, 'utf8'); } catch {}
    if (/\[dll_manager\]/.test(raw)) {
      raw = raw.replace(/(\[dll_manager\][\s\S]*?)(first_run_wizard_shown\s*=\s*\w+|\Z)/, '$1first_run_wizard_shown=true');
      if (!/first_run_wizard_shown/.test(raw)) {
        raw = raw.replace(/(\[dll_manager\])/, '$1\nfirst_run_wizard_shown=true');
      }
    } else {
      raw += (raw.endsWith('\n') ? '' : '\n') + '\n[dll_manager]\nfirst_run_wizard_shown=true\n';
    }
    await fs.writeFile(p, raw);
  }
  async function loadRegistry() {
    const fs = require('fs').promises, path = require('path');
    try { return JSON.parse(await fs.readFile(path.join(process.env.APPDATA, 'Achievement Watcher', 'cfg', 'game-registry.json'), 'utf8')); } catch { return {}; }
  }
  function sendWs(payload) {
    return new Promise(res => {
      const ws = new WebSocket('ws://localhost:8082');
      ws.onopen = () => ws.send(JSON.stringify(payload));
      ws.onmessage = ev => { res(JSON.parse(ev.data)); ws.close(); };
      ws.onerror = () => res({ success: false });
    });
  }
  function escapeHtml(s) { return (s||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function describeVerdict(state) {
    switch (state?.verdict) {
      case 'older-goldberg': return 'older Goldberg';
      case 'other-crack':    return `${state.crackSignature || 'crack'} -> Goldberg`;
      case 'unknown':        return 'unknown DLL';
      default: return '';
    }
  }

  function render(candidates) {
    const backdrop = document.createElement('div');
    backdrop.className = 'first-run-wizard-backdrop';
    backdrop.innerHTML = `
      <div class="first-run-wizard">
        <h2>Welcome to Achievement Watcher</h2>
        <p class="sub">We found ${candidates.length} game${candidates.length===1?'':'s'} that can have achievement tracking enabled. We'll back up your current files first.</p>
        <ul>
          ${candidates.map(c => `<li><input type="checkbox" data-appid="${c.appid}" checked><span class="game-name">${escapeHtml(c.name)}</span><span class="verdict">${describeVerdict(c.dllState)}</span></li>`).join('')}
        </ul>
        <div class="buttons">
          <button class="enable-all">Enable all (recommended)</button>
          <button class="review-each">Review each</button>
          <button class="not-now">Not now</button>
        </div>
        <div class="progress"></div>
      </div>`;
    document.body.appendChild(backdrop);

    const progress = backdrop.querySelector('.progress');
    backdrop.querySelector('.not-now').addEventListener('click', async () => { await persistFlag(); backdrop.remove(); });
    backdrop.querySelector('.review-each').addEventListener('click', async () => {
      await persistFlag(); backdrop.remove();
      window.dispatchEvent(new CustomEvent('aw:open-dll-panel', { detail: { appid: candidates[0].appid } }));
    });
    backdrop.querySelector('.enable-all').addEventListener('click', async () => {
      const checked = Array.from(backdrop.querySelectorAll('input[type=checkbox]:checked')).map(cb => cb.dataset.appid);
      const results = [];
      for (let i = 0; i < checked.length; i++) {
        progress.textContent = `Swapping ${i+1} of ${checked.length}...`;
        const res = await sendWs({ cmd: 'dll-swap', appid: checked[i] });
        results.push({ appid: checked[i], ...res });
      }
      progress.textContent = '';
      const ok = results.filter(r => r.success).length;
      const fail = results.filter(r => !r.success);
      backdrop.querySelector('.first-run-wizard').innerHTML = `
        <h2>Done</h2>
        <p class="sub">${ok} of ${results.length} games upgraded.</p>
        ${fail.length ? `<p class="sub">Failures:</p><ul>${fail.map(f => `<li><span class="game-name">${escapeHtml(candidates.find(c=>c.appid===f.appid)?.name||f.appid)}</span><span class="verdict">${escapeHtml(f.error?.userMessage || 'unknown')}</span></li>`).join('')}</ul>` : ''}
        <div class="buttons"><button class="enable-all">Close</button></div>`;
      backdrop.querySelector('.enable-all').addEventListener('click', async () => { await persistFlag(); backdrop.remove(); window.awDllBadge?.refreshAll(); });
    });
  }

  window.awFirstRunWizard = { render, loadFlag, loadRegistry };
})();

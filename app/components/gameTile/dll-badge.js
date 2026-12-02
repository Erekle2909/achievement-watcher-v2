(function(){
  async function loadRegistry() {
    const fs = require('fs').promises;
    const path = require('path');
    const file = path.join(process.env.APPDATA, 'Achievement Watcher', 'cfg', 'game-registry.json');
    try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return {}; }
  }

  function paintBadge(tile, appid, state) {
    tile.querySelectorAll('.dll-badge').forEach(b => b.remove());
    if (!state || state.verdict === 'optimal' || state.verdict === 'legit-valve' || state.verdict === 'missing') return;

    const badge = document.createElement('div');
    badge.className = `dll-badge ${state.verdict}`;
    badge.dataset.appid = appid;
    const icon = document.createElement('span');
    icon.className = 'icon';
    const tip = document.createElement('span');
    tip.className = 'tip';
    tip.textContent = tipFor(state);
    badge.append(icon, tip);
    badge.addEventListener('click', (e) => {
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent('aw:open-dll-panel', { detail: { appid } }));
    });
    tile.style.position = tile.style.position || 'relative';
    tile.appendChild(badge);
  }

  function tipFor(state) {
    switch (state.verdict) {
      case 'older-goldberg': return 'Newer Goldberg available - click to upgrade';
      case 'other-crack':    return `Switch from ${state.crackSignature || 'this crack'} to Goldberg`;
      case 'unknown':        return 'Unknown DLL - swap is experimental';
      case 'error':          return 'Last swap failed - click for details';
      default:               return '';
    }
  }

  window.addEventListener('aw:tiles-rendered', async () => {
    const registry = await loadRegistry();
    for (const appid of Object.keys(registry)) {
      const tile = document.querySelector(`.game-box[data-appid="${appid}"]`);
      if (tile) paintBadge(tile, appid, registry[appid].dllState);
    }
  });

  window.awDllBadge = { paintBadge, refreshAll: async () => {
    const registry = await loadRegistry();
    document.querySelectorAll('.dll-badge').forEach(b => b.remove());
    for (const appid of Object.keys(registry)) {
      const tile = document.querySelector(`.game-box[data-appid="${appid}"]`);
      if (tile) paintBadge(tile, appid, registry[appid].dllState);
    }
  }};
})();

// MutationObserver fallback for async tile rendering.
(function(){
  const obs = new MutationObserver(async (mutations) => {
    const newTiles = [];
    for (const m of mutations) {
      m.addedNodes.forEach(n => {
        if (n.nodeType === 1 && n.classList?.contains('game-box') && n.dataset?.appid) newTiles.push(n);
        if (n.querySelectorAll) n.querySelectorAll('.game-box[data-appid]').forEach(t => newTiles.push(t));
      });
    }
    if (!newTiles.length) return;
    const fs = require('fs').promises, path = require('path');
    let registry = {};
    try { registry = JSON.parse(await fs.readFile(path.join(process.env.APPDATA, 'Achievement Watcher', 'cfg', 'game-registry.json'), 'utf8')); } catch {}
    for (const t of newTiles) {
      const ap = t.dataset.appid;
      if (registry[ap] && window.awDllBadge?.paintBadge) window.awDllBadge.paintBadge(t, ap, registry[ap].dllState);
    }
  });
  obs.observe(document.body, { childList: true, subtree: true });
})();

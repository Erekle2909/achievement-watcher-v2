'use strict';
// Archive & Delete games — renderer UI.
// Archive = reversible hide (reuses the exclusion.db filter). Delete forever (only from
// the Archived panel) sends the emulator save folder(s) to the Recycle Bin via IPC.
// Deps are injected through attach() so this file has no hard coupling to app.js globals.
(function () {
  const { ipcRenderer } = require('electron');
  let D = null; // { blacklist, achievements, config, remote, archiveGame, refreshAfter }
  let dirty = false; // set when a restore happens -> reload library on panel close

  function toast(msg, kind = 'info') {
    let host = document.getElementById('archive-toast');
    if (!host) {
      host = document.createElement('div');
      host.id = 'archive-toast';
      document.body.appendChild(host);
    }
    const el = document.createElement('div');
    el.className = `archive-toast-item ${kind}`;
    el.textContent = msg;
    host.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, 3600);
  }

  async function archivedIds() {
    try {
      return (await D.blacklist.getUserExclusion()).map(String);
    } catch {
      return [];
    }
  }

  async function refreshCount() {
    const n = (await archivedIds()).length;
    const btn = document.getElementById('archived-toggle');
    if (btn) {
      btn.querySelector('.count').textContent = n;
      btn.classList.toggle('has', n > 0);
    }
  }

  // ---- per-tile hover Archive button -------------------------------------------------
  function injectButton(tile) {
    if (!tile || tile.querySelector('.archive-btn')) return;
    const appid = tile.dataset.appid;
    if (!appid) return;
    const btn = document.createElement('div');
    btn.className = 'archive-btn';
    btn.title = 'Archive (hide, reversible)';
    btn.innerHTML = '<i class="fas fa-archive"></i><span>Archive</span>';
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();
      await archive(appid, tile.querySelector('.title')?.textContent || appid, tile);
    });
    // anchor to the header (over the artwork, bottom-right) to avoid the trophy/wrench/
    // dll-badge corners and the centered play button.
    (tile.querySelector('.header') || tile).appendChild(btn);
  }

  function injectAll() {
    document.querySelectorAll('#game-list .game-box').forEach(injectButton);
  }

  let observing = false;
  function observeTiles() {
    if (observing) return;
    const list = document.querySelector('#game-list ul');
    if (!list) return;
    observing = true;
    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        m.addedNodes.forEach((n) => {
          if (n.nodeType !== 1) return;
          if (n.classList?.contains('game-box')) injectButton(n);
          n.querySelectorAll?.('.game-box').forEach(injectButton);
        });
      }
    });
    obs.observe(list, { childList: true, subtree: true });
  }

  // ---- actions -----------------------------------------------------------------------
  async function archive(appid, name, tileEl) {
    try {
      // Durable hide + keep app.js stats in sync (exclusion.db add + gameList splice). app.js's own
      // tile removal relies on its gameElements Map, which is populated after tiles stream in and is
      // often empty -> it silently no-ops. So we remove the exact tile ourselves, robustly.
      await D.archiveGame(appid);
      const li =
        (tileEl && (tileEl.closest('li') || tileEl)) ||
        document.querySelector(`#game-list .game-box[data-appid="${appid}"]`)?.closest('li');
      if (li && li.parentNode) li.remove();
      await refreshCount();
      toast(`Archived "${name}"`, 'ok');
    } catch (err) {
      toast(`Couldn't archive: ${err}`, 'err');
    }
  }

  async function restore(appid, rowEl) {
    try {
      await D.blacklist.remove(appid);
      dirty = true;
      rowEl?.remove();
      await refreshCount();
      toast('Restored — library will refresh when you close this panel', 'ok');
    } catch (err) {
      toast(`Couldn't restore: ${err}`, 'err');
    }
  }

  // ---- archived panel ----------------------------------------------------------------
  async function openPanel() {
    closePanel();
    const overlay = document.createElement('div');
    overlay.id = 'archive-panel';
    overlay.innerHTML = `
      <div class="ap-window">
        <div class="ap-head">
          <span><i class="fas fa-archive"></i> Archived games</span>
          <div class="ap-close" title="Close"><i class="fas fa-times"></i></div>
        </div>
        <div class="ap-body"><div class="ap-loading"><i class="fas fa-spinner fa-spin"></i></div></div>
        <div class="ap-foot">Archived games are hidden but kept. Restore anytime, or delete one forever (its save file goes to the Recycle Bin).</div>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('.ap-close').addEventListener('click', closePanel);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closePanel();
    });

    const body = overlay.querySelector('.ap-body');
    const ids = await archivedIds();
    if (!ids.length) {
      body.innerHTML = `<div class="ap-empty">Nothing archived yet.<br>Hover a game and click the archive box to shelf it here.</div>`;
      return;
    }
    body.innerHTML = '';
    for (const appid of ids) {
      let name = appid;
      let img = null;
      try {
        const g = await D.achievements.getGameFromCache(appid, 'steam', D.config);
        if (g && g.name) {
          name = g.name;
          img = g.img?.header || g.img?.portrait || null;
        }
      } catch {
        /* cache miss -> show appid */
      }
      const row = document.createElement('div');
      row.className = 'ap-row';
      row.dataset.appid = appid;
      row.innerHTML = `
        <div class="ap-game">
          <div class="ap-thumb"${img ? ` style="background-image:url('${img}')"` : ''}></div>
          <div class="ap-name">${escapeHtml(name)}<span class="ap-appid">#${appid}</span></div>
        </div>
        <div class="ap-actions">
          <button class="ap-restore"><i class="fas fa-undo"></i> Restore</button>
          <button class="ap-delete"><i class="fas fa-trash"></i> Delete forever</button>
        </div>`;
      row.querySelector('.ap-restore').addEventListener('click', () => restore(appid, row));
      row.querySelector('.ap-delete').addEventListener('click', () => confirmDelete(appid, name, row));
      body.appendChild(row);
    }
  }

  function closePanel() {
    const p = document.getElementById('archive-panel');
    if (p) p.remove();
    if (dirty) {
      dirty = false;
      // simplest correct refresh: re-run the whole library scan from a clean page
      window.location.reload();
    }
  }

  // ---- delete confirm ----------------------------------------------------------------
  async function confirmDelete(appid, name, rowEl) {
    let plan;
    try {
      plan = await ipcRenderer.invoke('plan-delete-game', { appid });
    } catch (err) {
      toast(`Couldn't read what would be deleted: ${err}`, 'err');
      return;
    }
    const folders = plan.saveFolders || [];
    const cacheN = (plan.cacheFiles || []).length;

    const modal = document.createElement('div');
    modal.id = 'archive-delete-confirm';
    modal.innerHTML = `
      <div class="dc-window">
        <div class="dc-head"><i class="fas fa-exclamation-triangle"></i> Delete "${escapeHtml(name)}" forever?</div>
        <div class="dc-body">
          <p>These will be removed. The save folder(s) go to the <b>Recycle Bin</b> (recoverable until you empty it); AW's cached data is cleared.</p>
          <div class="dc-list">
            ${
              folders.length
                ? folders.map((f) => `<div class="dc-path"><i class="fas fa-folder"></i> ${escapeHtml(f)} <span class="dc-tag">Recycle Bin</span></div>`).join('')
                : `<div class="dc-path dc-none">No emulator save folder found on disk for this game.</div>`
            }
            <div class="dc-path dc-cache"><i class="fas fa-database"></i> ${cacheN} Achievement&nbsp;Watcher cache file(s)</div>
          </div>
          <label class="dc-confirm">Type <b>${escapeHtml(name)}</b> to confirm:
            <input type="text" class="dc-input" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(name)}">
          </label>
        </div>
        <div class="dc-foot">
          <button class="dc-cancel">Cancel</button>
          <button class="dc-go" disabled><i class="fas fa-trash"></i> Delete forever</button>
        </div>
      </div>`;
    document.body.appendChild(modal);

    const input = modal.querySelector('.dc-input');
    const go = modal.querySelector('.dc-go');
    const close = () => modal.remove();
    input.addEventListener('input', () => {
      go.disabled = input.value.trim() !== String(name).trim();
    });
    modal.querySelector('.dc-cancel').addEventListener('click', close);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
    });
    go.addEventListener('click', async () => {
      go.disabled = true;
      go.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Deleting…';
      try {
        const res = await ipcRenderer.invoke('delete-game-forever', { appid, token: plan.token });
        if (res.ok) {
          await D.blacklist.remove(appid);
          rowEl?.remove();
        }
        await refreshCount();
        close();
        if (res.ok) {
          toast(`Deleted "${name}" — ${res.trashed.length} save folder(s) sent to Recycle Bin`, 'ok');
        } else {
          toast(`Deleted "${name}" with ${res.errors.length} issue(s); see details`, 'err');
          D.remote?.dialog?.showMessageBoxSync?.({
            type: 'warning',
            title: 'Delete finished with issues',
            message: `Some items could not be removed`,
            detail: res.errors.map((e) => `${e.path}\n  ${e.error}`).join('\n\n'),
          });
        }
      } catch (err) {
        close();
        toast(`Delete failed: ${err}`, 'err');
      }
    });
    setTimeout(() => input.focus(), 30);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---- public ------------------------------------------------------------------------
  function attach(deps) {
    D = deps;
    injectAll();
    observeTiles();
    const btn = document.getElementById('archived-toggle');
    if (btn && !btn._wired) {
      btn._wired = true;
      btn.addEventListener('click', openPanel);
    }
    refreshCount();
  }

  window.archiveUI = { attach, archive, restore, openPanel, confirmDelete };
})();

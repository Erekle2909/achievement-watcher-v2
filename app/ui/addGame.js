'use strict';
// "+ Add game" — pick a game folder, detect its App ID + achievements, seed it into the
// library at 0%. Talks to the main process (pick-game-path / add-game) and reloads on success.
(function () {
  const { ipcRenderer } = require('electron');

  function toast(msg, kind = 'info') {
    let host = document.getElementById('archive-toast'); // reuse the shared toast host/styles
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
    }, 4200);
  }

  async function pick() {
    let r;
    try {
      r = await ipcRenderer.invoke('pick-game-path');
    } catch (e) {
      return toast(`Couldn't open the picker: ${e}`, 'err');
    }
    if (!r || r.canceled || !r.folder) return;
    await doAdd(r.folder, null);
  }

  async function doAdd(folder, manualAppid) {
    let res;
    try {
      res = await ipcRenderer.invoke('add-game', { folder, manualAppid, lang: app.config.achievement.lang });
    } catch (e) {
      return toast(`Add failed: ${e}`, 'err');
    }
    if (res.ok) {
      if (res.alreadyPresent) {
        toast(`Updated achievement data for "${res.name}". Refreshing…`, 'info');
      } else {
        toast(`Added "${res.name}" — ${res.achievementCount} achievements. Refreshing…`, 'ok');
      }
      setTimeout(() => window.location.reload(), 1300);
    } else if (res.needAppid) {
      promptAppid(folder, res.name);
    } else if (res.noAchievements) {
      toast(`No achievement data (steam_settings/achievements.json) found in that folder.`, 'err');
    } else {
      toast(`Couldn't add that game.`, 'err');
    }
  }

  // Fallback when the App ID can't be auto-detected: ask for the ID or a Steam store URL.
  function promptAppid(folder, name) {
    const modal = document.createElement('div');
    modal.id = 'addgame-appid-modal';
    modal.innerHTML = `
      <div class="ag-window">
        <div class="ag-head"><i class="fas fa-question-circle"></i> Which game is this?</div>
        <div class="ag-body">
          <p>Couldn't auto-detect the Steam App ID for <b>${escapeHtml(name || 'this folder')}</b>.
          Paste its <b>App ID</b> or its <b>Steam store link</b>:</p>
          <input type="text" class="ag-input" placeholder="e.g. 620  or  store.steampowered.com/app/620" autocomplete="off" spellcheck="false">
        </div>
        <div class="ag-foot">
          <button class="ag-cancel">Cancel</button>
          <button class="ag-go" disabled>Add game</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
    const input = modal.querySelector('.ag-input');
    const go = modal.querySelector('.ag-go');
    const close = () => modal.remove();
    input.addEventListener('input', () => {
      go.disabled = !input.value.trim();
    });
    modal.querySelector('.ag-cancel').addEventListener('click', close);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
    });
    go.addEventListener('click', async () => {
      const val = input.value.trim();
      close();
      await doAdd(folder, val);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !go.disabled) go.click();
    });
    setTimeout(() => input.focus(), 30);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function attach() {
    const btn = document.getElementById('add-game-btn');
    if (btn && !btn._wired) {
      btn._wired = true;
      btn.addEventListener('click', pick);
    }
  }

  window.addGameUI = { attach, pick };

  // Self-attach: the + button is static and must work even with an empty library (to add the
  // very first game), so don't depend on app.js's post-scan wiring.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attach);
  } else {
    attach();
  }
})();

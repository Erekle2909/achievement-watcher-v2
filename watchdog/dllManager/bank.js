'use strict';
const fs = require('fs/promises');

class Bank {
  constructor(filePath, data) {
    this._file = filePath;
    this._data = data;
  }

  static async load(filePath) {
    let data;
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      data = JSON.parse(raw);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      data = { active: null, dlls: [], known_good_hashes: [], known_crack_hashes: [] };
      await fs.writeFile(filePath, JSON.stringify(data, null, 2));
    }
    if (!Array.isArray(data.dlls)) data.dlls = [];
    if (!Array.isArray(data.known_good_hashes)) data.known_good_hashes = [];
    if (!Array.isArray(data.known_crack_hashes)) data.known_crack_hashes = [];
    return new Bank(filePath, data);
  }

  active() {
    if (!this._data.active) return null;
    return this._data.dlls.find(d => d.id === this._data.active) || null;
  }

  all() { return this._data.dlls.slice(); }

  findByHash(sha256) {
    const h = String(sha256 || '').toLowerCase();
    return this._data.dlls.find(d => String(d.sha256_api || '').toLowerCase() === h) || null;
  }

  findKnownGood(sha256) {
    const h = String(sha256 || '').toLowerCase();
    return this._data.known_good_hashes.find(e => String(e.sha256 || '').toLowerCase() === h) || null;
  }

  findKnownCrack(sha256) {
    const h = String(sha256 || '').toLowerCase();
    return this._data.known_crack_hashes.find(e => String(e.sha256 || '').toLowerCase() === h) || null;
  }

  async setActive(id) {
    if (!this._data.dlls.find(d => d.id === id)) {
      throw new Error(`No DLL entry with id ${id}`);
    }
    this._data.active = id;
    await this._save();
  }

  async addDownloaded(entry) {
    if (!entry.id) throw new Error('Entry must have id');
    if (this._data.dlls.find(d => d.id === entry.id)) {
      throw new Error(`Entry ${entry.id} already exists`);
    }
    this._data.dlls.push({ ...entry, bundled: false });
    await this._save();
  }

  /**
   * Bring bundled entries from the shipped seed into this bank: add the ones
   * missing, refresh metadata of existing bundled ones, keep the user's own
   * downloads and their active choice. Saves only when something changed.
   */
  async mergeSeed(seed) {
    if (!seed || !Array.isArray(seed.dlls)) return false;
    const before = JSON.stringify(this._data);
    for (const s of seed.dlls) {
      const i = this._data.dlls.findIndex(d => d.id === s.id);
      if (i === -1) this._data.dlls.push({ ...s });
      else if (this._data.dlls[i].bundled) this._data.dlls[i] = { ...this._data.dlls[i], ...s };
    }
    for (const k of ['known_good_hashes', 'known_crack_hashes']) {
      for (const e of seed[k] || []) {
        const h = String(e.sha256 || '').toLowerCase();
        if (!this._data[k].some(x => String(x.sha256 || '').toLowerCase() === h)) this._data[k].push({ ...e });
      }
    }
    if (!this.active() && seed.active && this._data.dlls.some(d => d.id === seed.active)) {
      this._data.active = seed.active;
    }
    if (JSON.stringify(this._data) === before) return false;
    await this._save();
    return true;
  }

  async _save() {
    await fs.writeFile(this._file, JSON.stringify(this._data, null, 2));
  }
}

module.exports = { Bank };

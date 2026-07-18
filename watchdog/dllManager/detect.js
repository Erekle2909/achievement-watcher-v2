'use strict';
const fs = require('fs/promises');
const crypto = require('crypto');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);

async function sha256(filePath) {
  const buf = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function getVersionInfo(dllPath) {
  const ps = `(Get-Item -LiteralPath '${dllPath.replace(/'/g, "''")}').VersionInfo | Select-Object ProductName,FileVersion | ConvertTo-Json -Compress`;
  try {
    const { stdout } = await execFileP('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 5000 });
    return JSON.parse(stdout.trim() || '{}');
  } catch {
    return {};
  }
}

async function detectCrackSignature(folder) {
  try {
    const entries = await fs.readdir(folder);
    const lower = entries.map(e => e.toLowerCase());
    if (lower.some(e => e.startsWith('crs-') && e.endsWith('.dll'))) return 'rune';
    if (lower.includes('cream_api.ini')) return 'creamapi';
    if (lower.includes('ali213.ini')) return 'ali213';
    if (lower.includes('codex.ini')) return 'codex';
    if (lower.some(e => e.endsWith('.rne'))) return 'rune';
  } catch {}
  return null;
}

async function classify(dllPath, bank) {
  try {
    await fs.access(dllPath);
  } catch {
    return { verdict: 'missing', hash: null, productName: null, crackSignature: null };
  }

  const hash = await sha256(dllPath);
  const vi = await getVersionInfo(dllPath);
  const folder = path.dirname(dllPath);
  const crackSignature = await detectCrackSignature(folder);

  const matchedBank = bank.findByHash(hash);
  if (matchedBank && matchedBank.id === bank.active()?.id) {
    return { verdict: 'optimal', hash, matchedBankId: matchedBank.id, productName: vi.ProductName, crackSignature };
  }

  const knownGood = bank.findKnownGood(hash);
  if (knownGood) {
    return { verdict: 'older-goldberg', hash, matchedKnownGoodId: knownGood, productName: vi.ProductName, crackSignature };
  }

  const knownCrack = bank.findKnownCrack(hash);
  if (knownCrack || crackSignature) {
    return { verdict: 'other-crack', hash, matchedKnownCrackId: knownCrack, productName: vi.ProductName, crackSignature };
  }

  if (vi.ProductName === 'Steam Client API') {
    return { verdict: 'legit-valve', hash, productName: vi.ProductName, crackSignature };
  }

  if (vi.ProductName && /GSE|Goldberg/i.test(vi.ProductName)) {
    return { verdict: 'older-goldberg', hash, productName: vi.ProductName, crackSignature, unverified: true };
  }

  return { verdict: 'unknown', hash, productName: vi.ProductName || null, crackSignature };
}

module.exports = { classify, sha256, getVersionInfo };

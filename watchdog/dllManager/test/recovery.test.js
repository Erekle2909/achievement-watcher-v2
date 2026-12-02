'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { swap, revert } = require('../swap');

const api = 'steam_api64.dll', client = 'steamclient64.dll', sidecar = 'codex.ini';
const digest = data => createHash('sha256').update(data).digest('hex');
// Inject the Windows process/version queries in the isolated child. Node's
// original execFile has a read-only promisify.custom property.
const stubOs = `
  const cp = require('node:child_process');
  cp.execFile = () => { throw Error('Unexpected unmocked system query'); };
  cp.execFile[require('node:util').promisify.custom] = async () => ({ stdout: '' });
`;
async function fixture(t, withClient = true) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aw-recovery-'));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  const game = path.join(root, 'game'), bank = path.join(root, 'bank');
  await fs.mkdir(game);
  await fs.mkdir(bank);
  await fs.writeFile(path.join(game, api), 'original-api');
  if (withClient) await fs.writeFile(path.join(game, client), 'original-client');
  await fs.writeFile(path.join(game, sidecar), 'original-settings');
  await fs.writeFile(path.join(bank, api), 'replacement-api');
  await fs.writeFile(path.join(bank, client), 'replacement-client');
  const target = {dllPath:path.join(bank,api), steamclientPath:path.join(bank,client),
    sha256_api:digest('replacement-api'), sha256_steamclient:digest('replacement-client')};
  return {root, game, bank, target, options:{installFolder:game,target,crackSignature:'codex',isGameRunning:()=>false,getFreeSpace:()=>1e9}};
}

async function originals(f, withClient = true) {
  assert.equal(await fs.readFile(path.join(f.game,api),'utf8'),'original-api');
  assert.equal(await fs.readFile(path.join(f.game,sidecar),'utf8'),'original-settings');
  if (withClient) assert.equal(await fs.readFile(path.join(f.game,client),'utf8'),'original-client');
  else await assert.rejects(fs.access(path.join(f.game,client)),{code:'ENOENT'});
}

test('wrong bank checksum leaves all original bytes and filenames intact', async t => {
  const f=await fixture(t);
  await fs.writeFile(f.target.steamclientPath,'incomplete');
  assert.equal((await swap(f.options)).error.code,'HASH_MISMATCH');
  await originals(f);
  assert.equal((await fs.readdir(f.game)).length,3);
});

test('each rapid swap owns a distinct backup and revert removes newly introduced files', async t => {
  const f=await fixture(t,false);
  const first=await swap(f.options), second=await swap(f.options);
  assert.ok(first.ok && second.ok);
  assert.notEqual(first.backupPath,second.backupPath);
  assert.ok((await revert({...f.options,backupPath:first.backupPath})).ok);
  await originals(f,false);
});

test('a failed second replacement automatically restores the first replacement', async t => {
  const f=await fixture(t), rename=fs.rename;
  t.mock.method(fs,'rename',async function(from,to){
    if(path.basename(from) === '.new-'+client) throw Object.assign(Error('Fixture file is locked'),{code:'EPERM'});
    return rename(from,to);
  });
  const result=await swap(f.options);
  assert.equal(result.ok,false);
  await originals(f);
});

test('process exit between DLL replacements recovers from the persisted journal in a fresh process', async t => {
  const f=await fixture(t);
  const profile=path.join(f.root,'profile'), cfg=path.join(profile,'Achievement Watcher','cfg');
  await fs.mkdir(cfg,{recursive:true});
  await fs.writeFile(path.join(cfg,'game-registry.json'),JSON.stringify({'10':{name:'Fixture',installFolder:f.game,history:[],dllState:{crackSignature:'codex'}}}));
  const entry={...f.target,id:'test',bundled:true,bundle_dir:'bank'};
  await fs.writeFile(path.join(f.root,'dll-bank.seed.json'),JSON.stringify({active:'test',dlls:[entry]}));
  const managerFile=require.resolve('../index');
  const crashScript = stubOs + "const fs=require('fs/promises'), path=require('path'), old=fs.rename; fs.rename=async(a,b)=>{await old(a,b);if(path.basename(a)==='.new-steam_api64.dll')process.exit(37)};require(process.argv[1]).swapGame('10').catch(()=>process.exit(90));";
  const env={...process.env,APPDATA:profile,AW_DLL_BANK_DIR:f.root};
  const run=script=>spawnSync(process.execPath,['-e',script,managerFile],{env,windowsHide:true,encoding:'utf8',timeout:15000});
  const crashed=run(crashScript);
  assert.equal(crashed.status,37,crashed.stderr);
  assert.equal(await fs.readFile(path.join(f.game,api),'utf8'),'replacement-api');
  const recovered=run(stubOs+"require(process.argv[1]).recoverPending().catch(e=>{console.error(e);process.exitCode=1});");
  assert.equal(recovered.status,0,recovered.stderr);
  await originals(f);
  const state=JSON.parse(await fs.readFile(path.join(cfg,'game-registry.json'),'utf8'))['10'];
  assert.equal(state.pending,undefined);
  assert.equal(state.history.at(-1).action,'rollback');
});

test('concurrent requests retain every game history and can undo every swap', async t => {
  const f = await fixture(t);
  const cfg = path.join(f.root,'profile','Achievement Watcher','cfg');
  await fs.mkdir(cfg,{recursive:true});
  const ids = Array.from({length:12}, (_, i) => String(100 + i));
  const registry = {};
  for (const id of ids) {
    const dir = path.join(f.root,id);
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir,api),'original-'+id);
    registry[id] = {name:id, installFolder:dir, history:[]};
  }
  const registryFile = path.join(cfg,'game-registry.json');
  await fs.writeFile(registryFile,JSON.stringify(registry));
  await fs.writeFile(path.join(f.root,'dll-bank.seed.json'),JSON.stringify({active:'test',dlls:[{...f.target,id:'test',bundled:true,bundle_dir:'bank'}]}));
  const managerFile = require.resolve('../index');
  const child = stubOs + `
    const manager = require(process.argv[1]);
    (async () => {
      const ids = process.argv.slice(2);
      for (const operation of [manager.swapGame, manager.revertGame]) {
        const all = await Promise.all(ids.map(id => operation(id)));
        require('assert/strict').ok(all.every(r => r.ok));
      }
    })().catch(err => {console.error(err);process.exitCode=1});
  `;
  const run = spawnSync(process.execPath,['-e',child,managerFile,...ids],{encoding:'utf8',timeout:30000,windowsHide:true,
    env:{...process.env,APPDATA:path.join(f.root,'profile'),AW_DLL_BANK_DIR:f.root}});
  assert.equal(run.status,0,run.stderr);
  const saved = JSON.parse(await fs.readFile(registryFile,'utf8'));
  for (const id of ids) {
    assert.deepEqual(saved[id].history.map(entry => [entry.action,entry.success]),[['swap',true],['revert',true]]);
    assert.equal(await fs.readFile(path.join(registry[id].installFolder,api),'utf8'),'original-'+id);
    await assert.rejects(fs.access(path.join(registry[id].installFolder,client)),{code:'ENOENT'});
  }
});

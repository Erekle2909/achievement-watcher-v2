'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createRequire } = require('node:module');
const { once } = require('node:events');
const run = promisify(execFile);
const revision = '6872931adbbfd33118a96a12d4d6d25ecd730013';
const id = '1399720';

async function play(root, gameDir, profile, evidence) {
  const puppeteer = require(path.join(root, 'resources/app.asar/node_modules/puppeteer-core'));
  const browserExe = [
    path.join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  ].find(file => fs.existsSync(file));
  assert(browserExe, 'The game fixture requires an installed Chrome or Edge browser.');
  const contentTypes = { '.js':'application/javascript', '.css':'text/css', '.html':'text/html', '.json':'application/json', '.png':'image/png' };
  const server = http.createServer((req, res) => {
    const uri = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = path.resolve(gameDir, '.' + (uri === '/' ? '/index.html' : uri));
    if (!file.startsWith(gameDir + path.sep) || uri.includes('/.')) { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', contentTypes[path.extname(file)] || 'application/octet-stream');
    const stream = fs.createReadStream(file);
    stream.on('error', () => res.writeHead(404).end());
    stream.pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const site = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: browserExe, headless: true, pipe: true, userDataDir: path.join(profile,'browser') });
    const page = await browser.newPage();
    await page.setViewport({width:1280,height:850});
    await page.setRequestInterception(true);
    page.on('request', req => (req.url().startsWith(site + '/') || req.url().startsWith('data:') ? req.continue() : req.abort()).catch(() => {}));
    await page.goto(site, {waitUntil:'domcontentloaded'});
    await page.waitForFunction(() => typeof window.Achievement === 'function' && document.body.innerText.toLowerCase().includes('dimension'));
    assert.equal(await page.evaluate(() => Achievement(11).isUnlocked), false);
    for (const button of await page.$$('button')) {
      const text = await button.evaluate(el => el.offsetWidth ? el.innerText.trim() : '');
      if (/^(OK|Okay|Close|I understand|Start playing|Got it!?|Continue)$/i.test(text)) { await button.click(); break; }
    }
    const purchase = await page.waitForFunction(() => [...document.querySelectorAll('button')].find(el =>
      el.offsetWidth && /^Buy 1\s+Cost: 10 AM$/.test(el.innerText.trim())));
    const button = purchase.asElement();
    await page.waitForFunction(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }, {}, button);
    await button.click();
    await page.waitForFunction(() => Achievement(11).isUnlocked);
    const earned = await page.evaluate(() => ({
      id: Achievement(11).id, achievement: Achievement(11).name, unlocked: Achievement(11).isUnlocked,
      notice: document.body.innerText.split('\n').find(line => line.includes('Achievement: You gotta start somewhere')),
      amount: AntimatterDimension(1).amount.toString(),
    }));
    assert.equal(earned.id,11);
    assert.equal(earned.notice, 'Achievement: ' + earned.achievement);
    await page.screenshot({path:path.join(evidence,'earned-game.png')});
    fs.writeFileSync(path.join(evidence,'earned-game.json'),JSON.stringify({
      game:'Antimatter Dimensions', titleAppId:id, build:revision, license:'MIT',
      producer:'Official browser edition, first purchase via visible button', ...earned,
    },null,2));
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
}

async function watchEarnedGame({root, evidence, gameDir}) {
  const {stdout: sha} = await run('git', ['-C',gameDir,'rev-parse','HEAD'], {windowsHide:true});
  assert.equal(sha.trim(), revision, 'The browser game build must match its pinned upstream revision.');
  const profile = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || require('node:os').tmpdir(),'earned-game-'));
  const saveRoot = path.join(profile, 'APPDATA/GSE Saves');
  fs.mkdirSync(saveRoot,{recursive:true});
  const installed = createRequire(path.join(root,'watchdog/watchdog.js'));
  const {watchSaves,parseSave} = installed('./saveEvents.js');
  const monitor = installed('./monitor.js');
  const { promise, resolve, reject } = Promise.withResolvers();
  // Attach the rejection handler before launching either producer.
  promise.catch(() => {});
  const watcher = watchSaves(installed('node-watch'), saveRoot, {file:['achievements.json'],recursive:true}, 100,
    async file => {
      if (path.basename(path.dirname(file)) !== id) return;
      const achievements = await parseSave(monitor.parse,file);
      const earned = achievements.find(item => item.name === 'Achievement11' && item.Achieved);
      if (earned) resolve({ file, earned });
    }, reject);
  let timer;
  try {
    await once(watcher, 'ready');
    // The installed app already ships Puppeteer. Its Electron Node runtime reads it directly from the ASAR.
    await run(path.join(root,'Achievement Watcher.exe'),[__filename,'play',root,gameDir,profile,evidence],
      {env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,timeout:90000});
    const proof = path.join(evidence,'earned-game.json');
    await run('python',[path.join(__dirname,'earned-game-native.py'),profile,path.join(root,'resources/dll-bank'),proof],
      {windowsHide:true,timeout:30000});
    timer = setTimeout(() => reject(new Error('The installed watchdog did not observe the physical game save.')),15000);
    const { file, earned } = await promise;
    const source = JSON.parse(fs.readFileSync(proof,'utf8'));
    const native = JSON.parse(fs.readFileSync(path.join(profile,'native-result.json'),'utf8'));
    assert.equal(native.physical_save_json[earned.name].earned_time,earned.UnlockTime);
    fs.copyFileSync(file,path.join(evidence,'earned-native-save.json'));
    fs.writeFileSync(path.join(evidence,'earned-watch.json'),JSON.stringify({relativePath:path.relative(profile,file),earned,apiSha256:native.dll_sha256},null,2));
    return { appid:id, source:'steam', gameDisplayName:source.game, achievementName:earned.name,
      achievementDisplayName:source.achievement, achievementDescription:'Buy a 1st Antimatter Dimension.', time:earned.UnlockTime };
  } finally {
    clearTimeout(timer);
    watcher.close();
  }
}

module.exports = { watchEarnedGame };
if (require.main === module && process.argv[2] === 'play') {
  play(...process.argv.slice(3)).catch(error => { console.error(error); process.exitCode=1; });
}

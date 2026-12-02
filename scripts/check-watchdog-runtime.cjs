'use strict';

const path = require('node:path');
const { createRequire } = require('node:module');
const watchdog = path.resolve(process.argv[2]);
const load = createRequire(path.join(watchdog, 'package.json'));
async function check() {
  for (const name of ['extract-file-icon', 'node-window-manager', 'registry-js', 'win-screen-resolution',
    'regodit', 'native-reg', 'ffi-napi', 'xinput-ffi', 'wql-process-monitor', '@xan105/screenshot', '@xan105/video-capture']) {
    load(name);
    console.log('Loaded', name);
  }
  const toast = load('./native/toast.js');
  if (!toast.isWinRTAvailable()) throw new Error('Missing compiled Windows toast helper');
  const option = { title: 'Achievement Watcher', message: 'Unicode ✓ & XML <fixture>', uniqueID: 'setup-probe' };
  await toast(option, { validate: true });
  await toast({ ...option, disableWinRT: true }, { validate: true });
  console.log('Validated notification XML in both Windows transports');
}
check().catch(error => { console.error(error); process.exitCode = 1; });

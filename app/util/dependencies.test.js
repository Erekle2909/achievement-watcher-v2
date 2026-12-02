'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('ZIP round trip preserves the four CRC bytes used by the Uplay parser', () => {
  const Zip = require('adm-zip');
  const zip = new Zip();
  const data = Buffer.from('123456789');
  zip.addFile('schema.xml', data);
  const buffer = zip.toBuffer();
  const central = buffer.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));
  assert.ok(central >= 0);
  assert.equal(buffer.readUInt32LE(central + 16), 0xcbf43926);
  assert.deepEqual(new Zip(buffer).readFile('schema.xml'), data);
});

test('updated XML parser and patched settings merge preserve expected values', async () => {
  const { parseStringPromise } = require('xml2js');
  const merge = require('deepmerge');
  const schema = await parseStringPromise('<game><name>Fixture</name></game>');
  assert.deepEqual(schema.game.name, ['Fixture']);
  assert.deepEqual(merge({label:'kept'},{label:''},{isEmpty: value => value === ''}),{label:'kept'});
});

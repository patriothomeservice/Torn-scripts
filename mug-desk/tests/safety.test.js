'use strict';
// Static promises about the script, plus Torn PDA's source rewriting (as in company-desk/tests/pda-compat.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { Script } = require('vm');
const source = fs.readFileSync(path.join(__dirname, '..', '..', 'mug-desk.user.js'), 'utf8');
const header = source.slice(0, source.indexOf('// ==/UserScript=='));
const code = source.slice(header.length).replace(/^\s*\/\/.*$/gm, '');

test('compiles before and after Torn PDA preprocessing', () => {
  const adapted = source.replaceAll('###PDA-APIKEY###', '0123456789ABCDEF').replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'");
  assert.doesNotThrow(() => new Script(source));
  assert.doesNotThrow(() => new Script('(function() {const PDA_storage = null;' + adapted + '}());'));
  assert.doesNotMatch(source, /[\u2018\u2019\u201c\u201d]/);
  assert.equal(source.split('###PDA-APIKEY###').length - 1, 1);
});
test('talks to api.torn.com only', () => {
  assert.deepEqual([...header.matchAll(/@connect\s+(\S+)/g)].map((m) => m[1]), ['api.torn.com']);
  assert.doesNotMatch(header, /@require|@resource/);
  const hosts = new Set([...code.matchAll(/https?:\/\/([^/'"`\s]+)/g)].map((m) => m[1]));
  assert.deepEqual([...hosts].sort(), ['api.torn.com', 'www.torn.com']);
  assert.equal([...code.matchAll(/window\.fetch|gmRequest\(|pdaGet\(/g)].length, 3, 'every request goes through httpGet');
  assert.doesNotMatch(code, /WebSocket|EventSource|XMLHttpRequest\(|sendBeacon|importScripts/);
});
test('never builds HTML from text, runs text as code, or acts on the page for you', () => {
  assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|\beval\(|new Function/);
  assert.doesNotMatch(code, /\.click\(|dispatchEvent|\.submit\(|requestSubmit|location\.(assign|replace)|location(\.href)?\s*=[^=]|window\.open/);
});
test('keeps to its own storage and has nothing to do with other tools', () => {
  assert.match(code, /PREFIX = 'mugdesk:'/);
  assert.doesNotMatch(source, /orca|grassy|weav3r|tornexchange/i);
});
test('the background worker only counts seconds', () => {
  assert.equal([...code.matchAll(/new Worker\(/g)].length, 1);
  assert.match(code, /new Blob\(\['setInterval\(function \(\) \{ postMessage\(0\); \}, 1000\);'\]/);
});
test('version matches in the header and the code', () => {
  assert.equal(/@version\s+(\S+)/.exec(header)[1], require('../../mug-desk.user.js').VERSION);
  assert.equal(require('../package.json').version, require('../../mug-desk.user.js').VERSION);
});

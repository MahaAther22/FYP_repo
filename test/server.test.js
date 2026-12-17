// test/server.test.js — starts the real server and talks HTTP to it.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');
const { start, shutdown } = require('../tools/server');

let server, base;

async function requestWithCounter(counter, pathname) {
  const localServer = start({
    port: 0,
    siteDir: os.tmpdir(),
    appEnv: 'test',
  }, counter);
  await once(localServer, 'listening');
  const closed = once(localServer, 'close');

  try {
    return await fetch(`http://localhost:${localServer.address().port}${pathname}`);
  } finally {
    shutdown(localServer, 'test', counter);
    await closed;
  }
}

before(async () => {
  const siteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  fs.writeFileSync(path.join(siteDir, 'hello.html'), '<h1>Hello</h1>');
  // port 0: the operating system picks any free port
  server = start({ port: 0, siteDir, appEnv: 'test' });
  await once(server, 'listening');
  base = `http://localhost:${server.address().port}`;
});

after(async () => {
  shutdown(server, 'test');
  await once(server, 'close');
});

test('/health reports ok and the environment', async () => {
  const res = await fetch(`${base}/health`);
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.status, 'ok');
  assert.strictEqual(body.env, 'test');
});

test('a built page is served as HTML', async () => {
  const res = await fetch(`${base}/hello.html`);
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(await res.text(), /<h1>Hello<\/h1>/);
});

test('the home page links to every page', async () => {
  const res = await fetch(`${base}/`);
  assert.match(await res.text(), /<a href="\/hello.html">/);
});

test('a missing page is a 404', async () => {
  const res = await fetch(`${base}/nope.html`);
  assert.strictEqual(res.status, 404);
});

test('only .html files are served', async () => {
  const res = await fetch(`${base}/package.json`);
  assert.strictEqual(res.status, 404);
});

test('/visits reports when no database is configured', async () => {
  const res = await requestWithCounter(null, '/visits');
  assert.strictEqual(res.status, 503);
  assert.deepStrictEqual(await res.json(), { error: 'no database configured' });
});

test('/visits returns the incremented count', async () => {
  const counter = {
    hit: async () => 7,
    end: async () => {},
  };
  const res = await requestWithCounter(counter, '/visits');
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(await res.json(), {
    visits: 7,
    served_by: os.hostname(),
  });
});

test('/visits handles database failures', async () => {
  const counter = {
    hit: async () => { throw new Error('database connection failed'); },
    end: async () => {},
  };
  const res = await requestWithCounter(counter, '/visits');
  assert.strictEqual(res.status, 500);
  assert.deepStrictEqual(await res.json(), { error: 'database unavailable' });
});

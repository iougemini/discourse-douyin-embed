import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../worker/worker.js';

const id = '7719495806708895014';
const origin = 'https://forum.example.com';
const other = 'https://other.example.com';
const path = '/resolve?code=S9fpY8GI_U4';
const env = { ALLOWED_ORIGINS: `${origin}, ${other}` };
function request(route = path, site = origin, method = 'GET') {
  const req = new Request('https://worker.example.com' + route, { headers: { Origin: site }, method });
  return worker.fetch(req, env, { waitUntil() {} });
}
function setup(lookup) {
  const cache = new Map();
  globalThis.caches = { default: {
    async match(key) { return cache.get(key.url)?.clone(); },
    async put(key, value) { cache.set(key.url, value); },
  } };
  globalThis.fetch = lookup;
}

test('origin, method, path and code validation before any request', async () => {
  let calls = 0;
  setup(() => { calls++; });
  assert.equal((await request(path, 'https://unknown.example.com')).status, 403);
  assert.equal((await request(path, origin, 'POST')).status, 405);
  assert.equal((await request(path, origin, 'OPTIONS')).status, 204);
  assert.equal((await request('/')).status, 404);
  for (const route of ['/resolve', '/resolve?code=abc', '/resolve?code=a%2Fbcd', `${path}&other=1`]) {
    assert.equal((await request(route)).status, 400);
  }
  assert.equal(calls, 0);
});

test('single redirect to official video and cache shared between allowed sites', async () => {
  const calls = [];
  setup(async (url, options) => {
    calls.push([url, options.redirect]);
    return Response.redirect(`https://www.iesdouyin.com/share/video/${id}/?tracking=1`, 302);
  });
  for (const site of [origin, other]) {
    const response = await request(path, site);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), site);
    assert.deepEqual(await response.json(), { id });
  }
  assert.deepEqual(calls, [['https://v.douyin.com/S9fpY8GI_U4/', 'manual']]);
});

test('reject non-video redirects and handle unavailable upstream', async () => {
  for (const location of [`https://www.douyin.com/note/${id}`, `https://example.com/video/${id}`, 'https://v.douyin.com/other/']) {
    setup(async () => Response.redirect(location));
    assert.equal((await request()).status, 422);
  }
  setup(async () => new Response('ordinary page'));
  assert.equal((await request()).status, 422);
  setup(async () => { throw new Error('offline'); });
  assert.equal((await request()).status, 502);
});

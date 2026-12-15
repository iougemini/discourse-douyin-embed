import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { parse } from 'yaml';
import { compile } from 'sass';

const read = (path) => readFileSync(path, 'utf8');
const defaults = Object.fromEntries(Object.entries(parse(read('settings.yml'))).map(([k, v]) => [k, v.default]));
const source = read('javascripts/discourse/api-initializers/douyin-embed.js')
  .replace('import { apiInitializer } from "discourse/lib/api";', '')
  .replace('export default apiInitializer(', 'return apiInitializer(');
const load = new Function('settings', 'document', 'apiInitializer', 'themePrefix', 'fetch', source);
const id = '7719495806708895014';
const full = `https://www.douyin.com/video/${id}`;
const short = 'https://v.douyin.com/S9fpY8GI_U4/';
const resolver_url = 'https://example.com/resolve';
const link = (url) => `<p><a href="${url}">链接</a></p>`;
const flush = () => new Promise(resolve => setImmediate(resolve));

function setup(html = '', config = {}, fetch = () => { throw new Error('unexpected request'); }) {
  const { document, Event } = parseHTML(`<html><body><div id="root">${html}</div></body></html>`);
  const create = document.createElement.bind(document);
  document.createElement = (tag) => {
    const el = create(tag);
    if (tag === 'dialog') {
      el.showModal = () => { el.open = true; };
      el.close = () => { el.open = false; el.dispatchEvent(new Event('close')); };
    }
    return el;
  };
  const env = { document, root: document.querySelector('#root'), inserted: [] };
  load({ ...defaults, ...config }, document, fn => fn, key => `theme.${key}`, fetch)({
    decorateCookedElement(fn) { env.run = () => fn(env.root); },
    addComposerToolbarPopupMenuOption(option) { env.menu = option; },
  });
  env.submit = (text) => {
    env.menu.action({ addText: (value) => env.inserted.push(value) });
    document.querySelector('textarea').value = text;
    document.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
  };
  return env;
}

test('theme metadata, translations and responsive SCSS compile', () => {
  const about = JSON.parse(read('about.json'));
  assert.equal(about.component, true);
  assert.equal(about.theme_version, JSON.parse(read('package.json')).version);
  for (const locale of ['en', 'zh_CN']) {
    assert.ok(parse(read(`locales/${locale}.yml`))[locale].insert_video);
  }
  const { css } = compile('common/common.scss');
  assert.match(css, /aspect-ratio:\s*16\s*\/\s*9;/);
  assert.match(css, /aspect-ratio:\s*324\s*\/\s*672;/);
});

test('four supported long links preserve IDs as strings and drop tracking fields', () => {
  for (const url of [`${full}?x=1`, `https://www.douyin.com/user/abc?modal_id=${id}`,
    `https://www.iesdouyin.com/share/video/${id}/`, `https://open.douyin.com/player/video?vid=${id}&autoplay=1`]) {
    const env = setup(link(url));
    env.run();
    const frame = env.root.querySelector('iframe');
    assert.equal(frame.src, `https://open.douyin.com/player/video?vid=${id}&autoplay=0`);
    assert.equal(frame.getAttribute('loading'), 'lazy');
    assert.equal(env.root.querySelector('a').href, full);
  }
});

test('plain prose, quotes, code, images, notes, invalid URLs and unconfigured short links remain intact', () => {
  const env = setup(`<blockquote>${link(full)}</blockquote><pre>${link(full)}</pre>` +
    `<p>正文 <a href="${full}">普通链接</a></p><p><a href="${full}"><img src="x"></a></p>` +
    [short, full.replace('/video/', '/note/'), full.replace('com/', 'com.invalid/'),
      'https://www.douyin.com/video/123', full.replace('https:', 'ftp:')].map(link).join(''));
  const before = env.root.innerHTML;
  env.run();
  assert.equal(env.root.innerHTML, before);
});

test('onebox, limit, repeated decoration and cleanup', () => {
  const env = setup(`<aside class="onebox" data-onebox-src="${full}"><a href="${full}">original</a></aside>` + link(full), { max_embeds_per_post: 1 });
  const before = env.root.innerHTML;
  const cleanup = env.run();
  env.run();
  assert.equal(env.root.querySelectorAll('iframe').length, 1);
  assert.ok(env.root.querySelector('p a'));
  cleanup();
  assert.equal(env.root.innerHTML, before);
});

test('manual refresh recreates iframe with cooldown and honors player options', () => {
  const env = setup(link(full), { autoplay: true, desktop_portrait: true, desktop_width: 324 });
  env.run();
  const frame = env.root.querySelector('.dy-portrait iframe');
  assert.match(frame.src, /autoplay=1/);
  const button = env.root.querySelector('button');
  button.click();
  const next = env.root.querySelector('iframe');
  assert.notEqual(next, frame);
  assert.equal(next.src, frame.src);
  button.click();
  assert.equal(env.root.querySelector('iframe'), next);
});

test('composer inserts normalized Markdown and rejects unconfigured short URLs', () => {
  const env = setup();
  assert.equal(env.menu.label, 'theme.insert_video');
  env.submit(`复制分享 ${full}?track=123。其他文字`);
  assert.deepEqual(env.inserted, [`\n\n[抖音视频](${full})\n\n`]);
  assert.equal(env.document.querySelector('dialog'), null);
  env.submit(short);
  assert.match(env.document.querySelector('.dy-status').textContent, /未配置/);
  assert.equal(env.inserted.length, 1);
  assert.equal(setup('', { enabled: false }).run, undefined);
  assert.equal(setup('', { composer_button: false }).menu, undefined);
});

test('short links share a single request across posts and composer, only code sent', async () => {
  const calls = [];
  const env = setup(link(short) + link(short), { resolver_url }, async (...args) => {
    calls.push(args);
    return Response.json({ id });
  });
  env.run();
  await flush();
  assert.equal(env.root.querySelectorAll('iframe').length, 2);
  env.submit(`打开抖音 ${short}?extra=1 复制分享`);
  await flush();
  assert.equal(env.inserted.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], `${resolver_url}?code=S9fpY8GI_U4`);
  assert.equal(calls[0][1].credentials, 'omit');
  assert.equal(calls[0][1].referrerPolicy, 'no-referrer');
});

test('invalid results preserve links and can be retried', async () => {
  let count = 0;
  const env = setup(link(short), { resolver_url }, async () => Response.json({ id: count++ ? id : 123 }));
  env.run();
  await flush();
  assert.ok(env.root.querySelector('p a'));
  env.run();
  await flush();
  assert.ok(env.root.querySelector('iframe'));
});

test('stale responses do not insert after cleanup or dialog cancellation', async () => {
  let done;
  const env = setup(link(short), { resolver_url }, () => new Promise(resolve => { done = resolve; }));
  const cleanup = env.run();
  env.submit(short);
  env.document.querySelector('dialog').close();
  cleanup();
  done(Response.json({ id }));
  await flush();
  assert.equal(env.root.querySelector('iframe'), null);
  assert.equal(env.inserted.length, 0);
});

test('repeated decoration respects pending short links and does not replace edited content', async () => {
  const env = setup(link(short) + link(full), { resolver_url, max_embeds_per_post: 1 }, async () => Response.json({ id }));
  env.run();
  env.run();
  await flush();
  assert.equal(env.root.querySelectorAll('iframe').length, 1);
  assert.equal(env.root.querySelector('p a').href, full);
  const edited = setup(link(short), { resolver_url }, async () => Response.json({ id }));
  edited.run();
  edited.root.querySelector('a').href = 'https://example.com/';
  await flush();
  assert.equal(edited.root.querySelector('iframe'), null);
});

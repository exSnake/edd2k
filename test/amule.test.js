import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AmuleError, apiBase, login, addLinks, summarize, sendLinks } from '../lib/amule.js';

const URL_ = 'http://emule.lan';
const BASE = 'http://emule.lan/api/v1';
const LINK = 'ed2k://|file|x.iso|10|0F1D2A3B4C5D6E7F8091A2B3C4D5E6F7|/';

const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
const accepted = (links) => reply(202, { results: links.map((id) => ({ id, ok: true })) });
const unauthorized = () => reply(401, { error: { code: 'unauthorized', message: 'bad token' } });

function fakeFetch(handler) {
  const calls = [];
  const impl = async (url, options) => {
    const call = { url, options, body: JSON.parse(options.body) };
    calls.push(call);
    return handler(call);
  };
  return { calls, impl };
}

function server({ downloads }) {
  return fakeFetch((call) => (call.url.includes('/auth/login')
    ? reply(200, { token: 'fresh', role: 'admin' })
    : downloads(call)));
}

const paths = (calls) => calls.map((c) => c.url.slice(BASE.length));
const bearer = (call) => call.options.headers.Authorization;

test('apiBase trims slashes, keeps sub-paths and rejects other schemes', () => {
  assert.equal(apiBase('http://emule.lan/'), BASE);
  assert.equal(apiBase('https://home.example.com/amule//'), 'https://home.example.com/amule/api/v1');
  assert.equal(apiBase('http://emule.lan:4711/?a=1#top'), 'http://emule.lan:4711/api/v1');
  assert.equal(apiBase('ftp://emule.lan'), null);
  assert.equal(apiBase('emule.lan'), null);
  assert.equal(apiBase(''), null);
});

test('login returns the token and throws from the error envelope', async () => {
  const ok = fakeFetch(() => reply(200, { token: 't' }));
  assert.equal(await login(BASE, 'secret', ok.impl), 't');
  assert.equal(ok.calls[0].url, `${BASE}/auth/login?include_token=true`);
  assert.deepEqual(ok.calls[0].body, { password: 'secret' });

  const ko = fakeFetch(() => reply(429, { error: { code: 'rate_limited', message: 'slow down' } }));
  await assert.rejects(login(BASE, 'secret', ko.impl), { status: 429, code: 'rate_limited' });
});

test('addLinks sends a bearer JSON request in chunks of 200', async () => {
  const links = Array.from({ length: 450 }, (_, i) => `link-${i}`);
  const fetcher = fakeFetch((call) => accepted(call.body.links));
  const results = await addLinks(BASE, 'tok', links, fetcher.impl);

  assert.deepEqual(fetcher.calls.map((c) => c.body.links.length), [200, 200, 50]);
  assert.deepEqual(results.map((r) => r.id), links);
  const [{ url, options }] = fetcher.calls;
  assert.equal(url, `${BASE}/downloads`);
  assert.equal(options.method, 'POST');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.headers.Authorization, 'Bearer tok');
  assert.equal(options.headers['Content-Type'], 'application/json');
});

test('addLinks returns results from a 207', async () => {
  const results = [{ id: 'a', ok: true }, { id: 'b', ok: false, error: { code: 'amuled_rejected', message: 'no' } }];
  const fetcher = fakeFetch(() => reply(207, { results }));
  assert.deepEqual(await addLinks(BASE, 'tok', ['a', 'b'], fetcher.impl), results);
});

test('addLinks throws AmuleError from an error envelope', async () => {
  const fetcher = fakeFetch(() => reply(403, { error: { code: 'forbidden', message: 'guest' } }));
  await assert.rejects(addLinks(BASE, 'tok', [LINK], fetcher.impl), (error) => {
    assert.ok(error instanceof AmuleError);
    assert.equal(error.status, 403);
    assert.equal(error.code, 'forbidden');
    assert.equal(error.message, 'guest');
    return true;
  });
});

test('addLinks reports unreadable responses and network failures', async () => {
  const html = fakeFetch(() => ({ status: 200, ok: true, json: async () => { throw new SyntaxError('html'); } }));
  await assert.rejects(addLinks(BASE, 'tok', [LINK], html.impl), { status: 200, code: 'bad_response' });

  const down = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(addLinks(BASE, 'tok', [LINK], down), { status: 0, code: 'network' });
});

test('summarize counts added, already shared and failed links', () => {
  const summary = summarize([
    { id: 'a', ok: true },
    { id: 'b', ok: false, error: { code: 'already_shared', message: 'shared' } },
    { id: 'c', ok: false, error: { code: 'amuled_rejected', message: 'nope' } },
  ]);
  assert.deepEqual(summary, {
    added: 1,
    alreadyShared: 1,
    failed: [{ id: 'c', message: 'nope' }],
    doneIds: ['a', 'b'],
  });
});

const send = (fetcher, { password = '', session = null, url = URL_ } = {}) =>
  sendLinks({ url, password, links: [LINK], getSessionToken: async () => session, fetchImpl: fetcher.impl });

test('sendLinks uses the session token without logging in', async () => {
  const fetcher = server({ downloads: (call) => accepted(call.body.links) });
  const summary = await send(fetcher, { session: 'cookie', password: 'secret' });
  assert.equal(summary.added, 1);
  assert.deepEqual(paths(fetcher.calls), ['/downloads']);
  assert.equal(bearer(fetcher.calls[0]), 'Bearer cookie');
});

test('sendLinks logs in when there is no session token', async () => {
  const fetcher = server({ downloads: (call) => accepted(call.body.links) });
  await send(fetcher, { password: 'secret' });
  assert.deepEqual(paths(fetcher.calls), ['/auth/login?include_token=true', '/downloads']);
  assert.equal(bearer(fetcher.calls[1]), 'Bearer fresh');
});

test('sendLinks throws signed_out without any request', async () => {
  const fetcher = server({ downloads: (call) => accepted(call.body.links) });
  await assert.rejects(send(fetcher), { status: 401, code: 'signed_out' });
  assert.equal(fetcher.calls.length, 0);
});

test('sendLinks replaces an expired session token and retries once', async () => {
  const fetcher = server({ downloads: () => unauthorized() });
  await assert.rejects(send(fetcher, { session: 'stale', password: 'secret' }), { status: 401 });
  assert.deepEqual(paths(fetcher.calls), ['/downloads', '/auth/login?include_token=true', '/downloads']);
  assert.equal(bearer(fetcher.calls[2]), 'Bearer fresh');
});

test('sendLinks does not retry a token obtained from login', async () => {
  const fetcher = server({ downloads: () => unauthorized() });
  await assert.rejects(send(fetcher, { password: 'secret' }), { status: 401 });
  assert.deepEqual(paths(fetcher.calls), ['/auth/login?include_token=true', '/downloads']);
});

test('sendLinks does not retry an expired session without a password', async () => {
  const fetcher = server({ downloads: () => unauthorized() });
  await assert.rejects(send(fetcher, { session: 'stale' }), { status: 401 });
  assert.equal(fetcher.calls.length, 1);
});

test('sendLinks throws not_configured without a usable url', async () => {
  const fetcher = server({ downloads: (call) => accepted(call.body.links) });
  await assert.rejects(send(fetcher, { url: '', session: 'cookie' }), { code: 'not_configured' });
  assert.equal(fetcher.calls.length, 0);
});

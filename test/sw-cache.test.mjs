import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const origin = 'https://me7ko-dev.github.io';
const scope = origin + '/rodopska-ferma/';
const farm = 'rodopska-ferma-v2';
const asset = scope + 'assets/farm.js';
const result = (label, status = 200) => ({ status, ok: status >= 200 && status < 300, label, clone() { return result(label, status); } });

function fixture(entries, network = async () => { throw new Error('offline'); }, { failWrite = false, failRead = false } = {}) {
  const handlers = {}, deleted = [];
  const cachesByName = new Map(Object.entries(entries).map(([name, values]) => [name, new Map(Object.entries(values))]));
  const keyOf = req => typeof req === 'string' ? new URL(req, scope).href : req.url;
  const open = async name => {
    if (!cachesByName.has(name)) cachesByName.set(name, new Map());
    const cache = cachesByName.get(name);
    return {
      match: async req => {
        if (failRead) throw new Error('cache read failed');
        return cache.get(keyOf(req));
      },
      put: async (req, res) => {
        if (failWrite) throw new Error('cache write failed');
        cache.set(keyOf(req), res);
      },
    };
  };
  let claimed = 0, requests = 0;
  vm.runInNewContext(source, {
    self: {
      addEventListener(type, cb) { handlers[type] = cb; },
      location: { origin }, clients: { claim() { claimed++; } },
      skipWaiting() {},
    },
    caches: {
      keys: async () => [...cachesByName.keys()],
      delete: async name => { deleted.push(name); return cachesByName.delete(name); },
      open,
      match: async req => {
        for (const name of cachesByName.keys()) {
          const hit = await (await open(name)).match(req);
          if (hit) return hit;
        }
      },
    },
    fetch: async req => { requests++; return network(req); },
    URL,
  });
  return {
    deleted, keys: () => [...cachesByName.keys()], claimed: () => claimed, requests: () => requests,
    cached: url => cachesByName.get(farm)?.get(url),
    activate: async () => { let task; handlers.activate({ waitUntil: p => { task = p; } }); return task; },
    fetch: async (url, mode = 'same-origin') => {
      let task;
      handlers.fetch({ request: { url, mode, method: 'GET' }, respondWith: p => { task = p; } });
      return task;
    },
  };
}

test('activation only deletes old versioned farm caches; keeps other applications', async () => {
  const f = fixture({
    'rodopska-ferma-v1': {},
    [farm]: {},
    'rodopska-ferma-v0': {},
    'pazar-v2': { [origin + '/Pazaruvai-evtino-vseki-den/data/meta.json']: result('prices') },
    'qk-shell-v14': {}, 'qk-data-v1': {}, 'unrelated-cache': {},
    'rodopska-ferma-preview': {}, 'rodopska-ferma-v2-extra': {},
  });
  await f.activate();
  assert.deepEqual(f.deleted.sort(), ['rodopska-ferma-v0', 'rodopska-ferma-v1']);
  assert.ok(f.keys().includes(farm));
  assert.ok(f.keys().includes('pazar-v2'));
  assert.ok(f.keys().includes('qk-shell-v14'));
  assert.equal(f.claimed(), 1);
});

test('asset lookup ignores a peer cache containing the same URL', async () => {
  const f = fixture({ 'pazar-v2': { [asset]: result('peer') }, [farm]: {} }, async () => result('network'));
  assert.equal((await f.fetch(asset)).label, 'network');
  assert.equal(f.requests(), 1);
});

test('own offline asset is preferred over a foreign cached duplicate', async () => {
  const f = fixture({ 'pazar-v2': { [asset]: result('peer') }, [farm]: { [asset]: result('farm') } });
  assert.equal((await f.fetch(asset)).label, 'farm');
  assert.equal(f.requests(), 0);
});

test('offline navigation uses the farm shell, not a foreign fallback', async () => {
  const f = fixture({ 'pazar-v2': { [scope]: result('peer shell') }, [farm]: { [scope]: result('farm shell') } });
  assert.equal((await f.fetch(scope + 'level', 'navigate')).label, 'farm shell');
});

test('online navigation remains network-first', async () => {
  const f = fixture({ [farm]: { [scope]: result('farm shell') } }, async () => result('new shell'));
  assert.equal((await f.fetch(scope, 'navigate')).label, 'new shell');
  assert.equal(f.requests(), 1);
});


test('temporary server error never replaces a downloaded page; offline and recovery work', async () => {
  let response = result('fresh shell');
  const f = fixture({ [farm]: {} }, async () => {
    if (!response) throw new Error('offline');
    return response;
  });
  assert.equal((await f.fetch(scope, 'navigate')).label, 'fresh shell');
  response = result('unavailable', 503);
  assert.equal((await f.fetch(scope, 'navigate')).label, 'fresh shell');
  response = null;
  assert.equal((await f.fetch(scope, 'navigate')).label, 'fresh shell');
  response = result('updated shell');
  assert.equal((await f.fetch(scope, 'navigate')).label, 'updated shell');
  response = null;
  assert.equal((await f.fetch(scope, 'navigate')).label, 'updated shell');
});

test('503 on an uncached URL remains 503 even if a different shell or peer copy exists', async () => {
  const page = scope + 'unknown';
  const f = fixture({ [farm]: { [scope]: result('shell') }, 'pazar-v2': { [page]: result('peer') } },
    async () => result('unavailable', 503));
  assert.equal((await f.fetch(page, 'navigate')).status, 503);
  assert.equal(f.cached(page), undefined);
});

test('503 never falls back to a previously poisoned cached response', async () => {
  const f = fixture({ [farm]: { [scope]: result('old error', 502) } }, async () => result('current error', 503));
  assert.equal((await f.fetch(scope, 'navigate')).label, 'current error');
  assert.equal(f.cached(scope).label, 'old error');
});

test('ordinary 404 is returned online without poisoning cached success', async () => {
  const f = fixture({ [farm]: { [scope]: result('shell') } }, async () => result('not found', 404));
  assert.equal((await f.fetch(scope, 'navigate')).status, 404);
  assert.equal(f.cached(scope).label, 'shell');
});

test('offline ignores poisoned exact navigation cache and uses a valid farm shell', async () => {
  const page = scope + 'level';
  const f = fixture({ [farm]: { [page]: result('old error', 503), [scope]: result('valid shell') } });
  assert.equal((await f.fetch(page, 'navigate')).label, 'valid shell');
});

test('offline with no valid cached page reports a failure, not a cached error page', async () => {
  const f = fixture({ [farm]: { [scope]: result('old error', 503) } });
  await assert.rejects(f.fetch(scope, 'navigate'), /offline/);
});

test('a rejected navigation cache write does not hide a successful network response', async () => {
  const f = fixture({ [farm]: { [scope]: result('old shell') } }, async () => result('fresh shell'), { failWrite: true });
  assert.equal((await f.fetch(scope, 'navigate')).label, 'fresh shell');
  assert.equal(f.cached(scope).label, 'old shell');
});


test('a failed cache read leaves the online 503 response intact', async () => {
  const f = fixture({ [farm]: { [scope]: result('shell') } }, async () => result('unavailable', 503), { failRead: true });
  assert.equal((await f.fetch(scope, 'navigate')).status, 503);
});

test('other temporary server statuses recover the exact successful page, but 403 does not', async () => {
  for (const status of [500, 502, 504, 403]) {
    const f = fixture({ [farm]: { [scope]: result('shell') } }, async () => result('network error', status));
    const response = await f.fetch(scope, 'navigate');
    assert.equal(response.status, status === 403 ? 403 : 200);
    assert.equal(f.cached(scope).label, 'shell');
  }
});

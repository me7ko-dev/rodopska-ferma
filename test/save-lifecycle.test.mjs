import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

const KEY = 'rf-save-v1';
const fixed = new Date(2026, 11, 31, 12).getTime();
function storage(initial) {
  const values = new Map(initial ? [[KEY, JSON.stringify(initial)]] : []);
  return {
    getItem: k => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, String(v)),
    removeItem: k => values.delete(k),
    saved: () => JSON.parse(values.get(KEY) ?? 'null'),
  };
}

async function tab(localStorage, search = '') {
  const windowListeners = {}, documentListeners = {}, timers = new Map();
  let time = fixed, nextTimer = 1;
  const setTimeout = fn => { const id = nextTimer++; timers.set(id, fn); return id; };
  const clearTimeout = id => timers.delete(id);
  const document = { hidden: false, addEventListener: (name, fn) => { documentListeners[name] = fn; } };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [time])); }
    static now() { return time; }
  }
  const context = vm.createContext({
    localStorage, location: { search }, URLSearchParams, Date: Clock,
    document, addEventListener: (name, fn) => { windowListeners[name] = fn; },
    window: { setTimeout }, setTimeout, clearTimeout, console,
  });
  const modules = new Map();
  function module(name) {
    if (!modules.has(name)) {
      const file = new URL('../src/game/' + name + '.ts', import.meta.url);
      modules.set(name, new vm.SourceTextModule(stripTypeScriptTypes(readFileSync(file, 'utf8')), {
        context, identifier: name,
      }));
    }
    return modules.get(name);
  }
  const holidays = module('holidays');
  await holidays.link(spec => module(spec.replace('./', '')));
  await holidays.evaluate();
  return {
    state: module('state').namespace, holidays: holidays.namespace,
    hide() { document.hidden = true; documentListeners.visibilitychange(); },
    unload() { windowListeners.beforeunload(); },
    advance() { time += 500; for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } },
    pending: () => timers.size,
  };
}

async function setup() {
  const db = storage();
  const seed = await tab(db);
  seed.state.S.coins = 50;
  seed.state.S.diamonds = 1;
  seed.state.save(true);
  return db;
}

for (const event of ['hide', 'unload']) {
  test('untouched older tab cannot erase New Year gift on ' + event, async () => {
    const db = await setup();
    const a = await tab(db), b = await tab(db);
    const h = a.holidays.holidayToday();
    assert.equal(h.id, 'newyear');
    assert.equal(a.holidays.claimHolidayGift(h), true);
    a.advance();
    const saved = db.getItem(KEY);
    assert.deepEqual(db.saved().holidays, ['newyear2027']);
    assert.equal(db.saved().coins, 1050);
    assert.equal(db.saved().diamonds, 11);
    b[event]();
    assert.equal(db.getItem(KEY), saved);
    assert.equal(b.state.saveCount, 0, 'stale idle lifecycle must not create upload work');
    const fresh = await tab(db);
    assert.equal(fresh.holidays.holidayGiftReady(fresh.holidays.holidayToday()), false);
  });
}

test('older unchanged tab must not resurrect deliberately removed save', async () => {
  const db = await setup(), a = await tab(db), b = await tab(db);
  a.state.resetSave();
  b.unload();
  assert.equal(db.getItem(KEY), null);
});

test('immediate lifecycle flush clears pending timer so it cannot overwrite a later save', async () => {
  const db = await setup(), a = await tab(db);
  a.state.addCoins(3);
  assert.equal(a.pending(), 1);
  a.hide();
  assert.equal(db.saved().coins, 53);
  assert.equal(a.pending(), 0);
  const b = await tab(db);
  b.state.addCoins(10);
  b.state.save(true);
  const saved = db.getItem(KEY);
  a.advance();
  assert.equal(db.getItem(KEY), saved);
});

test('no-op pending timer cannot overwrite different shared snapshot', async () => {
  const db = await setup(), a = await tab(db), b = await tab(db);
  a.state.save();
  b.state.addCoins(10);
  b.state.save(true);
  const saved = db.getItem(KEY);
  a.advance();
  assert.equal(db.getItem(KEY), saved);
});

test('single tab flushes pending real edits and retains ordinary save count', async () => {
  const db = await setup(), a = await tab(db);
  a.state.addCoins(7);
  assert.equal(a.state.saveCount, 1);
  a.hide();
  assert.equal(a.state.saveCount, 2);
  assert.equal(db.saved().coins, 57);
  a.advance();
  assert.equal(db.saved().coins, 57);
});

test('unmarked in-memory changes still save on lifecycle', async () => {
  const db = await setup(), a = await tab(db);
  a.state.S.name = 'Ново име';
  a.unload();
  assert.equal(db.saved().name, 'Ново име');
});

test('explicit cloud acknowledgement still saves revision and count', async () => {
  const db = await setup(), a = await tab(db);
  a.state.S.owner = 7; a.state.S.cloudRev = 42;
  a.state.save(true);
  assert.equal(a.state.saveCount, 1);
  assert.equal(db.saved().cloudRev, 42);
  assert.equal(db.saved().owner, 7);
});

test('freeze + direct downloaded save survives lifecycle and prior timer', async () => {
  const db = await setup(), a = await tab(db);
  a.state.addCoins(7);
  a.state.freezeSave();
  const downloaded = { ...a.state.S, coins: 1234, cloudRev: 7 };
  a.state.writeSave(downloaded);
  a.hide(); a.unload(); a.advance();
  assert.equal(db.saved().coins, 1234);
  assert.equal(db.saved().cloudRev, 7);
});

test('visitor never writes own or remote farm on lifecycle', async () => {
  const db = await setup(), a = await tab(db, '?gost=friend');
  const before = db.getItem(KEY);
  a.state.addCoins(100);
  a.hide(); a.unload(); a.advance();
  assert.equal(db.getItem(KEY), before);
  assert.equal(a.state.saveCount, 0);
});

test('two initially empty tabs: only the changed one may replace the first save', async () => {
  const db = storage(), a = await tab(db), b = await tab(db);
  a.state.addCoins(25);
  a.advance();
  const saved = db.getItem(KEY);
  b.hide();
  assert.equal(db.getItem(KEY), saved);
  assert.equal(db.saved().coins, 275);
});

test('guard does not silently discard a changed local snapshot', async () => {
  const db = await setup(), a = await tab(db), b = await tab(db);
  a.state.addCoins(3);
  b.state.addCoins(10);
  b.state.save(true);
  // Actual divergent edits are not reconciled by this narrow guard.
  a.hide();
  assert.equal(db.saved().coins, 53);
  assert.equal(a.pending(), 0);
});

test('reset cancels the previous pending write, not the next intentional save', async () => {
  const db = await setup(), a = await tab(db);
  a.state.addCoins(7);
  a.state.resetSave();
  a.advance();
  assert.equal(db.getItem(KEY), null);
  a.state.addCoins(1);
  a.advance();
  assert.equal(db.saved().coins, 251);
});

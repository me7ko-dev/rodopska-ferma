import { ITEMS, xpForLevel, START_LAND } from './data';
import type { CargoState } from './cargo';
import type { DailyState, FairState } from './tasks';

export interface QueueItem { out: string; qty: number; start: number; end: number }
export interface AnimalState { fed: number | null; ready: number | null } // fed = кога е нахранено; ready = кога продуктът е готов
export interface Entity {
  uid: number;
  type: string;
  x: number; // долен ляв ъгъл на заеманите клетки
  z: number;
  rot: number; // 0..3 (по 90°)
  crop?: string;
  planted?: number;
  ready?: number;
  queue?: QueueItem[];
  done?: { out: string; qty: number }[];
  animals?: AnimalState[];
  extra?: number; // допълнителни места в опашката на работилница
}

export interface Order {
  id: number;
  items: Record<string, number>;
  coins: number;
  xp: number;
  who: string;
  wait?: number; // ако е изтрита — кога идва нова
}

export interface Save {
  v: 1;
  name: string;
  coins: number;
  diamonds: number;
  xp: number;
  level: number;
  inv: Record<string, number>;
  entities: Entity[];
  nextUid: number;
  lands: string[];
  home: number;
  cars: string[];
  village: Record<number, { bought: number; last: number; up?: number }>;
  orders: Order[];
  nextOrder: number;
  barnCap: number;
  siloCap: number;
  lastDaily: number;
  tut: number;
  sound: boolean;
  music: boolean;
  stats: { harvested: number; produced: number; orders: number; earned: number; visitors: number; helps?: number; traded?: number; found?: number; cleared?: number; trains?: number; fish?: number; mined?: number };
  ach: Record<string, number>;
  created: number;
  last: number;
  owner?: number; // чий профил е тази ферма (онлайн)
  cloudRev?: number; // последната версия, качена в облака
  obsT?: number; // кога за последно е поникнало препятствие
  luck?: number; // расте при всяка жътва без находка (за да не чакаш дълго)
  cargo?: CargoState; // товарният влак
  fishLog?: Record<string, { n: number; max: number }>; // рибарски дневник: брой и най-голяма (кг)
  fishDone?: boolean; // взета ли е наградата за целия дневник
  news?: number; // коя версия на „Ново в играта“ е видял
  holidays?: string[]; // взети празнични подаръци (напр. „newyear2027“)
  seen?: Record<string, 1>; // колекция: кои стоки са имани поне веднъж
  album?: string[]; // взети награди за пълни категории в колекцията
  daily?: DailyState; // задачи за деня
  login?: { day: string; n: number }; // подарък за всеки ден
  fair?: FairState; // седмичният събор
  mine?: { depth: number; cells: { it: string; hp: number; got?: boolean; cr?: boolean }[]; free: number; day: string }; // рудникът
}

type Listener = (what: string) => void;
const listeners: Listener[] = [];
export const on = (f: Listener) => listeners.push(f);
export const emit = (what: string) => listeners.forEach((f) => f(what));

const KEY = 'rf-save-v1';

/** Гостуване във ферма на приятел (?gost=име): нищо не се записва, фермата идва от сървъра. */
export const VISIT = new URLSearchParams(location.search).get('gost')?.trim() || '';
/** Брояч на записите — по него онлайн частта разбира, че има нещо ново за качване. */
export let saveCount = 0;

export function now() {
  return Date.now();
}

export function freshSave(): Save {
  const t = now();
  return {
    v: 1,
    name: 'Моята ферма',
    coins: 250,
    diamonds: 15,
    xp: 0,
    level: 1,
    inv: { wheat: 6, corn: 4, feed_chicken: 3 },
    entities: [],
    nextUid: 1,
    lands: [],
    home: 0,
    cars: [],
    village: {},
    orders: [],
    nextOrder: 1,
    barnCap: 50,
    siloCap: 50,
    lastDaily: 0,
    tut: 0,
    sound: true,
    music: true,
    stats: { harvested: 0, produced: 0, orders: 0, earned: 0, visitors: 0, helps: 0, traded: 0, found: 0, cleared: 0 },
    ach: {},
    created: t,
    last: t,
  };
}

// Последният прочетен/успешно записан локален snapshot. undefined = не знаем.
let seenRaw: string | null | undefined;
export let S: Save = load();
const signature = () => JSON.stringify({ ...S, last: 0 });
let seenState = signature();

function load(): Save {
  if (VISIT) return freshSave();
  try {
    const raw = localStorage.getItem(KEY);
    seenRaw = raw;
    if (raw) {
      const s = JSON.parse(raw) as Save;
      if (s && s.v === 1) { const f = freshSave(); return { ...f, ...s, stats: { ...f.stats, ...s.stats } }; }
    }
  } catch (e) {
    console.warn('save', e);
  }
  return freshSave();
}

let saveTimer = 0;
let frozen = false;
/** Спира записа (преди презареждане със свалена от облака ферма — да не я презапишем). */
export function freezeSave() {
  frozen = true;
  clearTimeout(saveTimer);
}
// Не презаписваме чужд по-нов snapshot само заради затваряне на стар
// непроменен таб (или изтекъл таймер без локална промяна). Не сливаме
// действителни конкурентни редакции и не променяме облачните версии.
function staleUnchanged() {
  try {
    return seenRaw !== undefined && localStorage.getItem(KEY) !== seenRaw && signature() === seenState;
  } catch {
    return false;
  }
}
export function save(immediate = false) {
  if (VISIT || frozen) return;
  saveCount++;
  S.last = now();
  const write = () => {
    try {
      const raw = JSON.stringify(S);
      localStorage.setItem(KEY, raw);
      seenRaw = raw;
      seenState = signature();
    } catch (e) {
      console.warn('save', e);
    }
  };
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (immediate) return write();
  saveTimer = window.setTimeout(() => {
    saveTimer = 0;
    if (!staleUnchanged()) write();
  }, 400);
}
function flushOnExit() {
  if (VISIT || frozen) return;
  if (staleUnchanged()) {
    clearTimeout(saveTimer);
    saveTimer = 0;
    return;
  }
  save(true);
}
addEventListener('beforeunload', flushOnExit);
document.addEventListener('visibilitychange', () => document.hidden && flushOnExit());

/** Подменя цялата игра (при гостуване или при сваляне от облака). */
export function setS(next: Save) {
  const f = freshSave();
  S = { ...f, ...next, stats: { ...f.stats, ...(next.stats || {}) } };
}
/** Записва дадена игра директно (без да я зарежда) — напр. свалена от облака преди презареждане. */
export function writeSave(s: Save) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

export function resetSave() {
  localStorage.removeItem(KEY);
  clearTimeout(saveTimer);
  saveTimer = 0;
  S = freshSave();
  seenRaw = null;
  seenState = signature();
}

// ---------- склад ----------
export const isSiloItem = (id: string) => ITEMS[id]?.kind === 'crop' || ITEMS[id]?.kind === 'fruit';
/** Материалите и инструментите стоят в сандъка — не заемат място в склада. */
export const isToolItem = (id: string) => ITEMS[id]?.kind === 'tool';
export function used(silo: boolean) {
  let n = 0;
  for (const [k, v] of Object.entries(S.inv)) if (!isToolItem(k) && isSiloItem(k) === silo) n += v;
  return n;
}
export function cap(silo: boolean) {
  return silo ? S.siloCap : S.barnCap;
}
export function spaceFor(id: string) {
  if (isToolItem(id)) return 1e9;
  const silo = isSiloItem(id);
  return cap(silo) - used(silo);
}
export const count = (id: string) => S.inv[id] || 0;

/** Добавя стока; връща колко реално са влезли (ако складът е пълен — по-малко). */
export function addItem(id: string, n: number, force = false) {
  const room = force ? n : Math.max(0, Math.min(n, spaceFor(id)));
  if (room > 0) {
    if (!(S.seen ??= {})[id]) { S.seen[id] = 1; emit('seen'); }
    S.inv[id] = count(id) + room;
    emit('inv');
    save();
  }
  return room;
}

export function hasAll(needs: Record<string, number>) {
  return Object.entries(needs).every(([k, v]) => count(k) >= v);
}

export function takeAll(needs: Record<string, number>) {
  if (!hasAll(needs)) return false;
  for (const [k, v] of Object.entries(needs)) {
    S.inv[k] = count(k) - v;
    if (S.inv[k] <= 0) delete S.inv[k];
  }
  emit('inv');
  save();
  return true;
}

// ---------- пари и опит ----------
export function addCoins(n: number) {
  S.coins += n;
  if (n > 0) S.stats.earned += n;
  emit('coins');
  save();
}
export function spend(n: number) {
  if (S.coins < n) return false;
  S.coins -= n;
  emit('coins');
  save();
  return true;
}
export function spendDiamonds(n: number) {
  if (S.diamonds < n) return false;
  S.diamonds -= n;
  emit('diamonds');
  save();
  return true;
}
export function addDiamonds(n: number) {
  S.diamonds += n;
  emit('diamonds');
  save();
}

export function addXP(n: number) {
  S.xp += n;
  let up = false;
  while (S.xp >= xpForLevel(S.level)) {
    S.xp -= xpForLevel(S.level);
    S.level++;
    up = true;
    emit('levelup');
  }
  emit('xp');
  save();
  return up;
}

// ---------- земя ----------
export function landRects(): [number, number, number, number][] {
  return [START_LAND, ...S.lands.map((id) => LAND_RECT[id]).filter(Boolean)];
}
export const LAND_RECT: Record<string, [number, number, number, number]> = {};

/** Колко диаманта струва да се свърши веднага нещо, което иска още `sec` секунди. */
export function skipCost(sec: number) {
  if (sec <= 0) return 0;
  return Math.max(1, Math.ceil(Math.sqrt(sec / 60) * 1.3));
}

// ---------- постижения ----------
import { ACHIEVEMENTS } from './data';
export function achValue(id: string) {
  switch (id) {
    case 'houses': return Object.keys(S.village).length;
    case 'cars': return S.cars.length;
    case 'level': return S.level;
    default: return (S.stats as Record<string, number>)[id] ?? 0;
  }
}
/** Колко постижения чакат да се вземат наградите им. */
export function achReady() {
  let n = 0;
  for (const a of ACHIEVEMENTS) {
    const got = S.ach[a.id] ?? 0;
    if (got < a.tiers.length && achValue(a.id) >= a.tiers[got]) n++;
  }
  return n;
}

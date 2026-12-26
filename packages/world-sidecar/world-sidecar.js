'use strict';
/*
 * world-sidecar.js — Yishu World P1 organ bridge (piece 3).
 *
 * Role: translation + relay ONLY between the Yishu core (piece 4, not yet
 * connected) and the ai-town world backend (Convex local backend).
 * - Core side: local HTTP interface on 127.0.0.1. Semantic intents in,
 *   semantic perception events out. Coordinates NEVER cross this interface.
 * - World side: Convex HTTP API. Anchor names are translated to coordinates
 *   inside this process only.
 * - This process contains no LLM calls and makes no decisions of its own:
 *   it executes intents it is given, watches the world, and reports events.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const DIR = __dirname;
const ANCHORS = JSON.parse(fs.readFileSync(path.join(DIR, 'home-anchors.json'), 'utf8')).anchors;
// BLD-1 (2026-12-09): dynamic anchors -- standing spots the world grows
// as buildings rise (a site's door cell while it is being built, the
// finished building's door after, the new dock's fishing spot, and the
// buildsite plot's replacement standing spot once a building retires
// the static one). Maintained by pollBuild() from buildings:state;
// coordinates live and die inside this process, like static anchors.
const DYN_ANCHORS = {};
function anchorXY(name) {
  return DYN_ANCHORS[name] || ANCHORS[name];
}
const EVENTS_FILE = path.join(DIR, 'events.jsonl');
const LOG_FILE = path.join(DIR, 'bridge.log');
const STATE_FILE = path.join(DIR, 'sidecar-state.json');

const CFG = Object.assign(
  {
    convexUrl: 'http://127.0.0.1:3210',
    host: '127.0.0.1',
    port: 18773,
    pollMs: 1000,
    gardenPollMs: 5000,
    ttlSweepMs: 250,
    healthMs: 5000,
    summaryMs: 300000,
    arrivalTol: 0.6, // tiles; same criterion as piece-2 tour
    placeRadius: 1.2, // tiles; "settled at anchor" radius
    moveTimeoutMs: 360000, // EXPANSION: cross-map walks can take ~150s (engine PATHFINDING_TIMEOUT is 300s)
    defaultTtlMs: 120000,
    maxTtlMs: 600000,
    defaultInteractMs: 6000,
    maxInteractMs: 3600000,
  },
  fs.existsSync(path.join(DIR, 'sidecar-config.json'))
    ? JSON.parse(fs.readFileSync(path.join(DIR, 'sidecar-config.json'), 'utf8'))
    : {},
);

const PLACE_ZH = {
  door: '家门口', bed: '床边', desk: '书桌前', stove: '灶台前', table: '餐桌边',
  garden: '菜地里', yard: '院子里', gate: '大门边', annex_in: '生活间里',
  home: '家里',
  // EXPANSION (2026-12-06)
  field: '新菜地里', orchard: '果树角', buildsite: '屋边空地上',
  fishing: '河边', fishing2: '河边',
  bridge_north: '河边窄口北岸', bridge_south: '河边窄口南岸',
  forest: '林子里', meadow: '南边草地上',
  // BLD-1 (2026-12-09): the riverbank work spot + dynamic anchors the
  // world grows (construction sites, finished buildings, the new dock).
  riverbank: '河边',
  site_shelter: '圈舍工地', site_warehouse: '仓库工地',
  shelter: '圈舍那儿', warehouse: '仓库那儿',
  fishing3: '河边新码头',
  shop: '村口小店', // SHOP (2026-12-18): self-service stall at the village gate, no shopkeeper
};
const ACTION_ZH = {
  sleep: '睡觉', cook: '做饭', eat: '吃饭', read: '读书', water: '浇水',
  sit: '坐着', rest: '休息', wash: '洗漱', sow: '播种', harvest: '收获',
  fish: '钓鱼',
  // FIRST-ANIMAL (2026-12-07)
  setTrap: '下陷阱', checkTrap: '收陷阱', catch: '抓它', wander: '转转',
  feed: '喂食', collect: '收蛋', keep: '安置', release: '放归',
  // BLD-1 (2026-12-09)
  gatherWood: '拾枯木', chopTree: '砍树', gatherStone: '拾石料',
  planBuild: '合计盖房', startBuild: '开工', work: '施工',
  // TRAP-CAGES (2026-12-14): making another rabbit cage at home
  craftCage: '做笼子',
  buy: '买东西', sell: '卖东西', browseShop: '逛小店', // SHOP (2026-12-18)
  clearLand: '开荒', assignLandUse: '给新地定用途', // WD-1 (2026-12-19)
  pickFruit: '摘果子', // P2-3 (2026-12-19)
};
// YISHU WORLD FIRST-ANIMAL (2026-12-07): hunting + keeping. Trap/hand
// actions belong at the hunting grounds (forest clearing / riverbank
// docks); pen actions belong at the yard, where the fence pen is. The
// world (convex/husbandry.ts) decides every outcome by its own rules;
// the bridge only validates shapes and shapes results semantically.
const HUNT_ACTIONS = new Set(['setTrap', 'checkTrap', 'catch', 'lure']); // lure: ordinary livestock, food only (2026-12-19)
const PEN_ACTIONS = new Set(['feed', 'collect', 'keep', 'release']);
const AREA_BY_ANCHOR = { forest: 'forest', fishing: 'riverbank', fishing2: 'riverbank', riverbank: 'riverbank', meadow: 'meadow' };
// YISHU WORLD EXPANSION (2026-12-06): fishing. The two dock anchors are
// fishing spots; action 'fish' casts a line and the WORLD's rules decide
// the outcome (see convex/fishing.ts). The bridge validates the shape of
// the intent; catch results, fish tables and probabilities stay world-side.
const FISHING_ANCHORS = new Set(['fishing', 'fishing2']);
const FISH_ACTIONS = new Set(['fish']);
// YISHU WORLD BLD-1 (2026-12-09): materials + buildings. Gathering
// actions belong at their grounds (forest for wood, the riverbank for
// stone); plan/start are decided at the buildsite plot; a work session
// happens at the building's own site. The world (convex/materials.ts,
// convex/buildings.ts) decides every outcome; the bridge validates
// shapes and shapes results semantically (building names, material
// names, stage words -- never coordinates, never progress numbers
// beyond a count of work sessions still to go).
const GATHER_ACTIONS = new Set(['gatherWood', 'chopTree', 'gatherStone']);
const GATHER_KIND = { gatherWood: 'deadwood', chopTree: 'tree', gatherStone: 'stone' };
const BUILD_PLAN_ACTIONS = new Set(['planBuild', 'startBuild']);
const BUILDINGS = {
  shelter: '圈舍', warehouse: '仓库', bridge: '小桥', dock: '码头', greenhouse: '温室',
};
const BUILDING_NAMES = new Set([...Object.keys(BUILDINGS), ...Object.values(BUILDINGS)]);
function buildingIdOf(key) {
  if (key && BUILDINGS[key]) return key;
  for (const [id, n] of Object.entries(BUILDINGS)) if (n === key) return id;
  return null;
}
const WORK_ANCHOR = {
  shelter: 'site_shelter', warehouse: 'site_warehouse', bridge: 'bridge_north', dock: 'riverbank',
};
// YISHU WORLD P2-1 (2026-12-05): garden. Crop table mirrors convex/garden.ts
// (names + seasons only -- growth numbers stay world-side). The bridge
// validates crop names and garden actions; the world validates the rest.
const CROPS = {
  cabbage: { name: '白菜', seasons: ['spring', 'winter'] },
  spinach: { name: '菠菜', seasons: ['spring', 'autumn', 'winter'] },
  pea: { name: '豌豆', seasons: ['spring'] },
  tomato: { name: '番茄', seasons: ['summer'] },
  cucumber: { name: '黄瓜', seasons: ['summer'] },
  eggplant: { name: '茄子', seasons: ['summer'] },
  pumpkin: { name: '南瓜', seasons: ['autumn'] },
  radish: { name: '萝卜', seasons: ['autumn', 'winter'] },
  cilantro: { name: '香菜', seasons: ['spring', 'autumn', 'winter'] },
  garlic: { name: '大蒜', seasons: ['autumn', 'winter'] },
};
const CROP_NAMES = new Set([
  ...Object.keys(CROPS),
  ...Object.values(CROPS).map((c) => c.name),
]);
const GARDEN_ACTIONS = new Set(['sow', 'water', 'harvest']);
const SEASON_ZH = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
const GARDEN_STAGE_ZH = { 1: '发芽', 2: '长叶' };
const GARDEN_NOTE_ZH = {
  out_of_season: '现在不是种它的季节',
  no_empty_plot: '菜地满了，没有空畦',
  unknown_crop: '不认识这种作物',
  no_garden: '菜地还没准备好',
};
// YISHU WORLD W-1 (2026-12-05): furnishings. Item catalog mirrors
// convex/furnish.ts (names + area words only -- tiles, cells and the
// selection rules stay world-side). The bridge validates item names and
// home actions; the world validates the rest.
const ITEMS = {
  basket_empty: { name: '空篮子', areas: ['屋里', '院子里'] },
  basket_apple: { name: '苹果篮', areas: ['屋里'] },
  crate: { name: '木箱', areas: ['屋里', '院子里'] },
  stump: { name: '树桩凳', areas: ['屋里', '院子里'] },
  slab: { name: '石板台', areas: ['屋里'] },
  flower_box: { name: '花箱', areas: ['院子里', '菜地边'] },
  flowers_white: { name: '白花丛', areas: ['院子里'] },
  rock: { name: '石头', areas: ['院子里'] },
  sign: { name: '木牌', areas: ['门边'] },
  tree_round: { name: '小圆树', areas: ['院子里'] },
  fence: { name: '栅栏段', areas: ['院子里'] },
  // W-3 (2026-12-09): second furnishing wave (mirrors convex/furnish.ts)
  bookshelf: { name: '书架', areas: ['屋里'] },
  potted_plant: { name: '盆栽', areas: ['屋里', '院子里'] },
  rug: { name: '地毯', areas: ['屋里'] },
  swing: { name: '秋千', areas: ['院子里'] },
  wind_chime: { name: '风铃', areas: ['门边'] },
  picture_frame: { name: '画框', areas: ['墙上'] },
  // Furnish batch 2 (2026-12-14): catalog 17 -> 25 (mirrors convex/furnish.ts)
  desk_lamp: { name: '台灯', areas: ['屋里'] },
  rocking_chair: { name: '摇椅', areas: ['屋里', '院子里'] },
  wardrobe: { name: '衣柜', areas: ['屋里'] },
  mirror: { name: '镜子', areas: ['墙上'] },
  tea_set: { name: '茶具', areas: ['屋里'] },
  cushion: { name: '坐垫', areas: ['屋里'] },
  curtain: { name: '窗帘', areas: ['墙上'] },
  clothes_rack: { name: '晾衣架', areas: ['院子里'] },
};
const ITEM_NAMES = new Set([
  ...Object.keys(ITEMS),
  ...Object.values(ITEMS).map((i) => i.name),
  '栅栏', // alias of 栅栏段, also registered world-side
  '灯', // alias of 台灯 (her 2026-12-10 wish normalised to this word)
  '茶壶', // alias of 茶具
]);
const HOME_ACTIONS = new Set(['place', 'remove']);
const HOME_NOTE_ZH = {
  no_space: '家里实在没地方放了',
  not_found: '家里没有这件东西',
  unknown_item: '这样东西家里置办不了',
};

// SHOP (2026-12-18): village self-service shop catalog mirror. Prices
// and the coin ledger live in the core (her life); the bridge mirrors
// names/kinds/prices only to validate intents and serve GET /shop.
// Everything that exists in her world can be bought: food (crops,
// extended ingredients, fish, eggs), seeds, materials, tools, cages,
// every furnishing. Live animals are NOT sold (catch-and-raise line).
const SHOP_CATALOG = [
  ...Object.values(CROPS).map((c) => ({ name: c.name, kind: 'food', price: 3 })),
  ...['豆腐','土豆','胡萝卜','洋葱','青椒','蘑菇','面条','面粉','大米'].map((name) => ({ name, kind: 'food', price: 4 })),
  ...['鲫鱼','鲤鱼','白条','泥鳅','草鱼','鲈鱼','黑鱼','螃蟹'].map((name) => ({ name, kind: 'food', price: 8 })),
  { name: '鸡蛋', kind: 'food', price: 2 }, { name: '鸭蛋', kind: 'food', price: 2 },
  ...Object.values(CROPS).map((c) => ({ name: c.name + '种子', kind: 'seed', price: 2 })),
  { name: '木材', kind: 'material', price: 4 }, { name: '石料', kind: 'material', price: 5 },
  ...['锄头','铲子','斧头','浇水壶','镰刀','鱼竿','锤子'].map((name) => ({ name, kind: 'tool', price: 15 })),
  { name: '捕兔笼', kind: 'cage', price: 12 },
  ...Object.values(ITEMS).map((i) => ({ name: i.name, kind: 'furniture', price: 30 })),
];
const SHOP_BY_NAME = Object.fromEntries(SHOP_CATALOG.map((i) => [i.name, i]));
const SHOP_ACTIONS = new Set(['buy', 'sell', 'browseShop']);
async function runShopAction(intent) {
  const entry = SHOP_BY_NAME[intent.item];
  if (intent.action === 'browseShop') return { outcome: 'done', shopItem: null };
  if (!entry) return { outcome: 'nothing_to_do', note: '小店里没有这样东西' };
  if (intent.action === 'sell') return { outcome: 'done', shopItem: entry.name, shopKind: entry.kind };
  // buy: world-side effects for material/tool/cage go through convex;
  // food/seed/furniture effects are core-side (basket / wish-place).
  if (entry.kind === 'material' || entry.kind === 'tool' || entry.kind === 'cage') {
    const r = await convexCall('mutation', 'shop:applyPurchase', { kind: entry.kind, name: entry.name, count: intent.count || 1 });
    if (!r.ok) return { outcome: 'nothing_to_do', reason: r.reason || 'shop_failed', note: r.reason === 'cage_cap' ? '笼子已经够多了' : '这样东西买不了', shopItem: entry.name };
    if (r.alreadyOwned) return { outcome: 'nothing_to_do', reason: 'already_owned', note: '家里本来就有', shopItem: entry.name };
  }
  return { outcome: 'done', shopItem: entry.name, shopKind: entry.kind };
}
const MOVE_CLASS = new Set(['moveTo', 'interact', 'attend']);
const INTENT_TYPES = new Set(['moveTo', 'interact', 'attend', 'idle']);
const FORBIDDEN_KEYS = ['x', 'y', 'destination', 'coords', 'coordinates', 'position', 'path', 'point'];

// ---------------------------------------------------------------- state
let seq = 0;
try {
  const st = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  if (typeof st.seq === 'number') seq = st.seq;
} catch { /* fresh start */ }

const state = {
  worldHealth: 'unknown', // 'up' | 'down' | 'unknown'
  worldId: null,
  engineId: null,
  playerId: null,
  pos: null, // internal only, never leaves this process
  pathfinding: false,
  settledPlace: null, // anchor name or null
  activity: 'idle', // 'idle' | 'moving' | 'interacting' | 'attending'
  activityAction: null,
  mood: null,
  dayPeriod: null,
  queue: [],
  active: null, // { intent, phase, watch?, timer? }
  lastSummary: null,
  garden: null, // P2-1: last garden snapshot { season, weather, byCrop }
  furnish: null, // W-1: last furnishings snapshot { items: [{itemId, item, area, kind}] }
  fishing: null, // EXPANSION: last fishing snapshot (semantic tally)
  orchard: null, // P2-3: { trees, stageWord, ripe, treeList, text }
  ambient: null, // P2-3: { season, seasonZh, weather, weatherZh, solarTerm, scenery, text }
  ambientNoted: {}, // P2-3: seasonEvent once-per-day guard (solar term dayKey)
  land: null, // EXPANSION: { plots: [{name, kind, state, stateWord}] }
  wildlife: null, // EXPANSION: { habitats: [...] } (bridge-internal proximity data)
  spotted: {}, // EXPANSION: "areaId:species" -> "dayKey|dayPart" of last animalSpotted
  animals: null, // FIRST-ANIMAL: last husbandry snapshot (semantic: pen/kept/carrying/traps/eggs)
  animalsPrev: null, // FIRST-ANIMAL: previous kept snapshot for diff events (stage/condition/eggs)
  hungryNoted: {}, // FIRST-ANIMAL: species -> dayKey of last animalHungry emit (once a day each)
  belongings: null, // TOOL-0: last belongings snapshot { tools: [names], cages } -- names, plus the one counted tool (TRAP-CAGES)
  materials: null, // BLD-1: last materials snapshot { wood, stone, ready } -- counts only
  buildings: null, // BLD-1: last buildings snapshot (catalog + sites, semantic fields)
  startedAt: Date.now(),
};

const eventRing = [];
const sseClients = new Set();

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch { /* ignore */ }
}

function persistSeq() {
  try { fs.writeFileSync(STATE_FILE, JSON.stringify({ seq })); } catch { /* ignore */ }
}

function emit(type, fields = {}) {
  seq += 1;
  const ev = { seq, ts: new Date().toISOString(), type, ...fields };
  eventRing.push(ev);
  if (eventRing.length > 2000) eventRing.shift();
  try { fs.appendFileSync(EVENTS_FILE, JSON.stringify(ev) + '\n'); } catch { /* ignore */ }
  persistSeq();
  const data = `data: ${JSON.stringify(ev)}\n\n`;
  for (const res of sseClients) { try { res.write(data); } catch { /* drop */ } }
  return ev;
}

// ---------------------------------------------------------------- convex client
async function convexCall(kind, pathName, args) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 5000);
  try {
    const resp = await fetch(`${CFG.convexUrl}/api/${kind}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: pathName, args, format: 'json' }),
      signal: ctrl.signal,
    });
    const body = await resp.json();
    if (body.status === 'error') throw new Error(body.errorMessage || 'convex error');
    return body.value;
  } finally {
    clearTimeout(t);
  }
}

async function discoverWorld() {
  const status = await convexCall('query', 'world:defaultWorldStatus', {});
  if (!status) throw new Error('no default world status');
  state.worldId = status.worldId;
  state.engineId = status.engineId;
  return status;
}

async function fetchPlayer() {
  const { world } = await convexCall('query', 'world:worldState', { worldId: state.worldId });
  const players = world.players || [];
  if (!players.length) throw new Error('no players in world');
  const p = players[0];
  state.playerId = p.id;
  return p;
}

async function sendMove(destination) {
  await convexCall('mutation', 'world:sendWorldInput', {
    engineId: state.engineId,
    name: 'moveTo',
    args: { playerId: state.playerId, destination },
  });
}

// ---------------------------------------------------------------- semantic helpers
function nearestAnchor(pos, radius) {
  let best = null;
  let bestDist = Infinity;
  for (const [name, [ax, ay]] of Object.entries({ ...ANCHORS, ...DYN_ANCHORS })) {
    const d = Math.hypot(pos.x - ax, pos.y - ay);
    if (d < bestDist) { bestDist = d; best = name; }
  }
  return bestDist <= radius ? best : null;
}

function dayPeriodOf(date) {
  const mins = date.getHours() * 60 + date.getMinutes();
  if (mins >= 300 && mins < 420) return 'dawn';
  if (mins >= 420 && mins < 1050) return 'day';
  if (mins >= 1050 && mins < 1140) return 'dusk';
  return 'night';
}

function buildSummary() {
  const place = state.settledPlace;
  const placeZh = place ? PLACE_ZH[place] : '家里';
  let actZh = '待着';
  if (state.activity === 'moving') actZh = '正在走动';
  else if (state.activity === 'interacting') actZh = ACTION_ZH[state.activityAction] || '忙着';
  else if (state.activity === 'attending') actZh = '在看什么';
  const text = state.worldHealth === 'up'
    ? `她在${placeZh}，${actZh}。`
    : '世界暂时联系不上，她在家里待着。';
  state.lastSummary = {
    ts: new Date().toISOString(),
    place,
    activity: state.activity,
    action: state.activity === 'interacting' ? state.activityAction : null,
    worldHealth: state.worldHealth,
    dayPeriod: state.dayPeriod,
    text,
    furnishings: furnishSummary(),
    fishing: fishingSummary(),
    orchard: orchardSummary(),
    ambient: ambientSummary(),
    land: landSummary(),
    animals: animalsSummary(),
    belongings: belongingsSummary(),
    materials: materialsSummary(),
    buildings: buildingsSummary(),
  };
  return state.lastSummary;
}

// ---------------------------------------------------------------- intent engine
let intentCounter = 0;

function dropIntent(intent, reason, eventType) {
  log(`intent ${intent.id} (${intent.type}) dropped: ${reason}`);
  emit(eventType, {
    intentId: intent.id,
    intentType: intent.type,
    place: intent.anchor || null,
    reason,
  });
}

function endActiveAsInterrupted() {
  const a = state.active;
  if (!a) return;
  if (a.timer) clearTimeout(a.timer);
  if (a.intent.type === 'interact' && a.phase === 'settling') {
    emit('interactionDone', {
      intentId: a.intent.id,
      place: a.intent.anchor,
      action: a.intent.action || null,
      interrupted: true,
    });
  } else {
    dropIntent(a.intent, 'superseded', 'intentSuperseded');
  }
  state.active = null;
  state.activity = 'idle';
  state.activityAction = null;
}

function dropQueuedMoveClass() {
  const kept = [];
  for (const q of state.queue) {
    if (MOVE_CLASS.has(q.type)) dropIntent(q, 'superseded', 'intentSuperseded');
    else kept.push(q);
  }
  state.queue = kept;
}

function supersedeMoveClass() {
  dropQueuedMoveClass();
  // Latest-wins retargets an in-progress MOVE (moving phase). An interaction
  // that has already started (settling phase) is NOT preempted by a new move
  // intent: the intent queues behind it, and its TTL decides whether it is
  // still worth executing when the interaction ends (design: TTL exists so a
  // stale intent is not executed after the moment has passed).
  if (state.active && MOVE_CLASS.has(state.active.intent.type) && state.active.phase === 'moving') {
    endActiveAsInterrupted();
  }
}

function enqueue(intent) {
  if (intent.type === 'idle') {
    // idle is the stop command: it preempts everything, including an
    // interaction in its settling phase.
    dropQueuedMoveClass();
    state.queue = [];
    if (state.active) endActiveAsInterrupted();
    state.mood = intent.mood || null;
    state.activity = 'idle';
    state.activityAction = null;
    if (state.worldHealth === 'up' && state.pathfinding) {
      sendMove(null).catch((e) => log(`idle stop failed: ${e.message}`));
    }
    log(`intent ${intent.id} (idle) applied immediately`);
    return;
  }
  if (MOVE_CLASS.has(intent.type)) supersedeMoveClass();
  state.queue.push(intent);
  log(`intent ${intent.id} (${intent.type}${intent.anchor ? ' -> ' + intent.anchor : ''}) queued`);
  pump();
}

function pump() {
  if (state.active || state.worldHealth !== 'up') return;
  while (state.queue.length) {
    const intent = state.queue.shift();
    if (Date.now() > intent.expiresAt) {
      dropIntent(intent, 'ttl_expired', 'intentExpired');
      continue;
    }
    execute(intent);
    return;
  }
}

function execute(intent) {
  if (intent.type === 'attend' && !intent.anchor) {
    emit('attending', { intentId: intent.id, target: intent.target || null });
    buildSummary();
    return;
  }
  // 'home' is a semantic pseudo-anchor (W-1): she putters at home while
  // the world picks the exact spot. Movement targets the door anchor;
  // events keep the intent's own anchor word.
  const anchor = intent.anchor === 'home' ? 'door' : intent.anchor;
  const [ax, ay] = anchorXY(anchor);
  state.activity = 'moving';
  state.activityAction = null;
  const watch = { anchor, startedAt: Date.now(), sawMoving: false, stillPolls: 0 };
  state.active = { intent, phase: 'moving', watch };
  sendMove({ x: ax, y: ay }).catch((e) => {
    log(`sendMove failed for ${intent.id}: ${e.message}`);
    if (state.active && state.active.intent === intent) {
      state.active = null;
      state.activity = 'idle';
      emit('moveFailed', { intentId: intent.id, place: anchor, reason: 'send_failed' });
      pump();
    }
  });
  log(`intent ${intent.id} executing: move to ${anchor}`);
}

function onArrived() {
  const a = state.active;
  if (!a) return;
  const { intent } = a;
  const anchor = a.watch.anchor;
  state.settledPlace = anchor;
  if (intent.type === 'moveTo') {
    state.active = null;
    state.activity = 'idle';
    emit('arrived', { intentId: intent.id, place: anchor });
  } else if (intent.type === 'attend') {
    state.active = null;
    state.activity = 'attending';
    emit('attending', { intentId: intent.id, target: intent.target || anchor, place: anchor });
  } else if (intent.type === 'interact') {
    a.phase = 'settling';
    state.activity = 'interacting';
    state.activityAction = intent.action || null;
    emit('interactionStarted', {
      intentId: intent.id, place: intent.anchor, action: intent.action || null,
    });
    // Garden actions (P2-1) hit the world state machine the moment she
    // arrives; the outcome rides along on interactionDone.
    if (intent.anchor === 'garden' && GARDEN_ACTIONS.has(intent.action || '')) {
      a.gardenPromise = runGardenAction(intent)
        .then((r) => { a.gardenResult = r; })
        .catch((e) => { a.gardenResult = { outcome: 'nothing_to_do', note: `园子那边没应声（${e.message}）` }; });
    }
    // Home furnishing actions (W-1): place / remove an item; the world
    // picks the spot deterministically, the outcome rides interactionDone.
    if (intent.anchor === 'home' && HOME_ACTIONS.has(intent.action || '')) {
      a.homePromise = runHomeAction(intent)
        .then((r) => { a.homeResult = r; })
        .catch((e) => { a.homeResult = { outcome: 'nothing_to_do', note: `家里那边没应声（${e.message}）` }; });
    }
    // Fishing (EXPANSION): a cast at a dock anchor; the world's rules
    // decide the catch, the outcome rides along on interactionDone.
    if (FISHING_ANCHORS.has(intent.anchor) && FISH_ACTIONS.has(intent.action || '')) {
      a.fishPromise = runFishAction(intent)
        .then((r) => { a.fishResult = r; })
        .catch((e) => { a.fishResult = { outcome: 'nothing_to_do', note: `河边那边没应声（${e.message}）` }; });
    }
    // Hunting (FIRST-ANIMAL): traps / hand grab at the hunting grounds;
    // the world's rules decide, the outcome rides along on interactionDone.
    if (AREA_BY_ANCHOR[intent.anchor] && HUNT_ACTIONS.has(intent.action || '')) {
      a.huntPromise = runHuntAction(intent)
        .then((r) => { a.huntResult = r; })
        .catch((e) => { a.huntResult = { outcome: 'nothing_to_do', note: `林子那边没应声（${e.message}）` }; });
    }
    // Pen work (FIRST-ANIMAL): keep / release / feed / collect eggs at
    // the yard pen; outcomes ride along on interactionDone.
    if (intent.anchor === 'yard' && PEN_ACTIONS.has(intent.action || '')) {
      a.penPromise = runPenAction(intent)
        .then((r) => { a.penResult = r; })
        .catch((e) => { a.penResult = { outcome: 'nothing_to_do', note: `圈边那边没应声（${e.message}）` }; });
    }
    // Gathering (BLD-1): deadwood / felling / stone at their grounds;
    // the world's refresh rhythm decides what can be taken.
    if (GATHER_ACTIONS.has(intent.action || '')) {
      a.gatherPromise = runGatherAction(intent)
        .then((r) => { a.gatherResult = r; })
        .catch((e) => { a.gatherResult = { outcome: 'nothing_to_do', note: `那边没应声（${e.message}）` }; });
    }
    // Building (BLD-1): plan / start at the buildsite plot, work
    // sessions at the building's own site anchor.
    if (BUILD_PLAN_ACTIONS.has(intent.action || '') || intent.action === 'work') {
      a.buildPromise = runBuildAction(intent)
        .then((r) => { a.buildResult = r; })
        .catch((e) => { a.buildResult = { outcome: 'nothing_to_do', note: `工地那边没应声（${e.message}）` }; });
    }
    // Cage making (TRAP-CAGES): wood strips + hammer in the yard; the
    // world ledger decides (wood, hammer, cap), outcome rides done.
    if (intent.anchor === 'yard' && intent.action === 'craftCage') {
      a.craftPromise = runCraftAction(intent)
        .then((r) => { a.craftResult = r; })
        .catch((e) => { a.craftResult = { outcome: 'nothing_to_do', note: `院子那边没应声（${e.message}）` }; });
    }
    if (intent.anchor === 'shop' && SHOP_ACTIONS.has(intent.action || '')) {
      a.shopPromise = runShopAction(intent)
        .then((r) => { a.shopResult = r; })
        .catch((e) => { a.shopResult = { outcome: 'nothing_to_do', note: `小店那边没应声（${e.message}）` }; });
    }
    // WD-1 clearing: work a session on a wild plot / assign its use.
    if (intent.action === 'clearLand' || intent.action === 'assignLandUse') {
      a.landPromise = runLandAction(intent)
        .then((r) => { a.landResult = r; })
        .catch((e) => { a.landResult = { outcome: 'nothing_to_do', note: `荒地那边没应声（${e.message}）` }; });
    }
    // P2-3 orchard: pick ripe fruit at the orchard corner; the world's
    // phenology decides what is ripe, outcome rides interactionDone
    // with harvested in the same shape as the garden harvest.
    if (intent.anchor === 'orchard' && intent.action === 'pickFruit') {
      a.orchardPromise = runOrchardAction(intent)
        .then((r) => { a.orchardResult = r; })
        .catch((e) => { a.orchardResult = { outcome: 'nothing_to_do', note: `果树角那边没应声（${e.message}）` }; });
    }
    const dur = intent.durationMs || CFG.defaultInteractMs;
    a.timer = setTimeout(() => {
      const finish = () => {
        if (state.active !== a) return;
        state.active = null;
        state.activity = 'idle';
        state.activityAction = null;
        emit('interactionDone', {
          intentId: intent.id, place: intent.anchor, action: intent.action || null, interrupted: false,
          ...(a.gardenResult || {}),
          ...(a.homeResult || {}),
          ...(a.fishResult || {}),
          ...(a.huntResult || {}),
          ...(a.penResult || {}),
          ...(a.gatherResult || {}),
          ...(a.buildResult || {}),
          ...(a.craftResult || {}),
          ...(a.shopResult || {}),
          ...(a.landResult || {}),
          ...(a.orchardResult || {}),
        });
        buildSummary();
        pump();
      };
      const waits = [a.gardenPromise, a.homePromise, a.fishPromise, a.huntPromise, a.penPromise, a.gatherPromise, a.buildPromise, a.craftPromise, a.shopPromise, a.landPromise, a.orchardPromise].filter(Boolean);
      if (waits.length) Promise.all(waits).then(finish, finish);
      else finish();
    }, dur);
  }
  buildSummary();
  pump();
}

function onMoveFailed(reason) {
  const a = state.active;
  if (!a) return;
  const { intent } = a;
  state.active = null;
  state.activity = 'idle';
  state.activityAction = null;
  emit('moveFailed', { intentId: intent.id, place: a.watch.anchor, reason });
  log(`intent ${intent.id} move failed: ${reason}`);
  buildSummary();
  pump();
}

// ---------------------------------------------------------------- garden (P2-1)
// Runs one garden mutation in the world and shapes its result for the
// interactionDone event. Semantic fields only: crop names, counts, outcomes.
// After a successful mutation the garden snapshot is refreshed immediately,
// so /garden reflects her own actions without waiting for the next poll.
async function runGardenAction(intent) {
  const r = await runGardenActionInner(intent);
  if (r && r.outcome === 'done') await pollGarden().catch(() => {});
  return r;
}

async function runGardenActionInner(intent) {
  if (intent.action === 'sow') {
    let crop = intent.crop;
    if (!crop) {
      // No crop named: pick the first crop in season for the current garden
      // snapshot (the core side normally names one explicitly).
      const season = state.garden ? state.garden.season : null;
      const entry = Object.entries(CROPS).find(([, c]) => !season || c.seasons.includes(season));
      if (!entry) return { outcome: 'nothing_to_do', note: '这个季节没有能种的' };
      crop = entry[1].name;
    }
    const r = await convexCall('mutation', 'garden:sow', { crop });
    if (!r.ok) {
      return { outcome: 'nothing_to_do', note: GARDEN_NOTE_ZH[r.reason] || '没种成' };
    }
    emit('cropPlanted', { crop: r.name });
    return { outcome: 'done', crop: r.name, count: r.sown || 1 };
  }
  if (intent.action === 'water') {
    const r = await convexCall('mutation', 'garden:water', {});
    if (!r.ok) return { outcome: 'nothing_to_do', note: GARDEN_NOTE_ZH[r.reason] || '没浇成' };
    if (!r.watered) return { outcome: 'nothing_to_do', note: '地里还没种东西' };
    return { outcome: 'done', watered: r.watered };
  }
  if (intent.action === 'harvest') {
    const r = await convexCall('mutation', 'garden:harvest', {});
    if (!r.ok) return { outcome: 'nothing_to_do', note: GARDEN_NOTE_ZH[r.reason] || '没收成' };
    const harvested = (r.harvested || []).map((h) => ({ crop: h.name, count: h.count }));
    if (!harvested.length && !r.clearedWithered) {
      return { outcome: 'nothing_to_do', note: '还没有能收的' };
    }
    return { outcome: 'done', harvested, clearedWithered: r.clearedWithered || 0 };
  }
  return { outcome: 'nothing_to_do', note: '这个园艺动作还不会' };
}

// Polls garden:state and diffs it into semantic events for the core side.
// Numbers that stay here: plot indices, stages beyond words, timestamps.
async function pollGarden() {
  if (state.worldHealth !== 'up') return;
  let g;
  try {
    g = await convexCall('query', 'garden:state', {});
  } catch {
    return;
  }
  if (!g || !g.exists) return;
  const byCrop = {};
  for (const p of g.plots) {
    if (!p.crop) continue;
    const e = (byCrop[p.crop] ||= { growing: 0, mature: 0, withered: 0, maxStage: 0, dry: 0, reasons: [] });
    if (p.state === 'growing') {
      e.growing += 1;
      e.maxStage = Math.max(e.maxStage, p.stage);
      if (!p.moist) e.dry += 1;
    } else if (p.state === 'mature') {
      e.mature += 1;
    } else if (p.state === 'withered') {
      e.withered += 1;
      if (p.witherReason && !e.reasons.includes(p.witherReason)) e.reasons.push(p.witherReason);
    }
  }
  const prev = state.garden;
  if (prev && prev.season !== g.season) {
    emit('seasonChanged', { from: prev.season, to: g.season });
  }
  if (prev) {
    for (const [crop, cur] of Object.entries(byCrop)) {
      const old = prev.byCrop[crop] || { growing: 0, mature: 0, withered: 0, maxStage: 0 };
      if (cur.mature > old.mature) {
        emit('cropReady', { crop });
      } else if (cur.maxStage > old.maxStage && cur.maxStage >= 1 && cur.maxStage < 3 && cur.growing > 0) {
        emit('cropGrown', { crop, stage: GARDEN_STAGE_ZH[cur.maxStage] });
      }
      if (cur.withered > old.withered) {
        emit('cropWithered', { crop, reason: cur.reasons.includes('season') ? '换季了' : '旱了' });
      }
    }
  }
  state.garden = { season: g.season, weather: g.weather, byCrop };
}

function gardenSummary() {
  const g = state.garden;
  if (!g) return null;
  const crops = Object.entries(g.byCrop).map(([crop, e]) => ({
    crop, growing: e.growing, ready: e.mature, withered: e.withered,
  }));
  const needsWater = Object.values(g.byCrop).some((e) => e.dry > 0);
  const parts = [];
  for (const c of crops) {
    if (c.growing) parts.push(`${c.crop}长着${c.growing}畦`);
    if (c.ready) parts.push(`${c.crop}熟了${c.ready}畦`);
    if (c.withered) parts.push(`${c.crop}枯了${c.withered}畦`);
  }
  return {
    season: g.season,
    seasonZh: SEASON_ZH[g.season] || g.season,
    weather: g.weather,
    crops,
    needsWater,
    text: parts.length ? `菜地里：${parts.join('，')}。` : '菜地空着。',
  };
}

// ---------------------------------------------------------------- furnishings (W-1)
// Runs one placement mutation in the world and shapes its result for the
// interactionDone event. Semantic fields only: item names, area words,
// outcomes. After a successful mutation the furnishings snapshot is
// refreshed immediately, which is also what emits the itemPlaced /
// itemRemoved diff events (single source: the poll diff below).
async function runHomeAction(intent) {
  const r = await runHomeActionInner(intent);
  if (r && (r.outcome === 'placed' || r.outcome === 'removed')) {
    await pollFurnish().catch(() => {});
    // FIRST-ANIMAL fix (2026-12-07): a fence section placed/removed here
    // changes the pen in the animals snapshot. That snapshot must be
    // refreshed synchronously too (same pattern as the hunt/pen actions);
    // leaving it to the periodic poll let a read right after the place
    // interactionDone see the pre-place pen (fences=1 after two sections).
    await pollAnimals().catch(() => {});
  }
  return r;
}

async function runHomeActionInner(intent) {
  if (intent.action === 'place') {
    const r = await convexCall('mutation', 'furnish:place', { item: intent.item });
    if (!r.ok) {
      const reason = r.reason === 'no_space' ? 'no_space' : 'unknown_item';
      return { outcome: 'nothing_to_do', reason, note: HOME_NOTE_ZH[reason] };
    }
    return { outcome: 'placed', item: r.name, area: r.areaZh };
  }
  if (intent.action === 'remove') {
    const r = await convexCall('mutation', 'furnish:remove', { item: intent.item });
    if (!r.ok) {
      const reason = r.reason === 'not_found' ? 'not_found' : 'unknown_item';
      return { outcome: 'nothing_to_do', reason, note: HOME_NOTE_ZH[reason] };
    }
    return { outcome: 'removed', item: r.name, area: r.areaZh };
  }
  return { outcome: 'nothing_to_do', note: '这个添置动作还不会' };
}

// Polls furnish:state and diffs it into itemPlaced / itemRemoved events.
// The world state carries names + area words only, so nothing internal
// can leak through here; counts are compared as a multiset per item+area.
async function pollFurnish() {
  if (state.worldHealth !== 'up') return;
  let s;
  try {
    s = await convexCall('query', 'furnish:state', {});
  } catch {
    return;
  }
  if (!s) return;
  const items = (s.items || []).map((i) => ({
    itemId: i.itemId, item: i.name, area: i.areaZh, kind: i.kind,
  }));
  const prev = state.furnish;
  if (prev) {
    const keyOf = (i) => `${i.itemId}|${i.area}`;
    const countOf = (arr) => {
      const m = new Map();
      for (const i of arr) m.set(keyOf(i), (m.get(keyOf(i)) || 0) + 1);
      return m;
    };
    const oldM = countOf(prev.items);
    const newM = countOf(items);
    for (const [k, n] of newM) {
      const d = n - (oldM.get(k) || 0);
      if (d > 0) {
        const sample = items.find((i) => keyOf(i) === k);
        for (let j = 0; j < d; j++) emit('itemPlaced', { item: sample.item, area: sample.area });
      }
    }
    for (const [k, n] of oldM) {
      const d = n - (newM.get(k) || 0);
      if (d > 0) {
        const sample = prev.items.find((i) => keyOf(i) === k);
        for (let j = 0; j < d; j++) emit('itemRemoved', { item: sample.item, area: sample.area });
      }
    }
  }
  state.furnish = { items };
}

function furnishSummary() {
  const f = state.furnish;
  if (!f) return null;
  const byArea = new Map();
  for (const i of f.items) {
    if (!byArea.has(i.area)) byArea.set(i.area, []);
    byArea.get(i.area).push(i.item);
  }
  const parts = [];
  for (const [area, names] of byArea) parts.push(`${area}添了${names.join('、')}`);
  return {
    count: f.items.length,
    items: f.items.map((i) => ({ item: i.item, area: i.area })),
    text: parts.length ? `家里陈设：${parts.join('；')}。` : '家里还没添置新东西。',
  };
}

// ---------------------------------------------------------------- fishing + expansion (2026-12-06)
// One cast of the line. The world mutation decides the outcome by its
// own seeded rules; the bridge only shapes the semantic result. A
// successful catch also emits fishCaught (mirrors cropPlanted).
async function runFishAction(intent) {
  const r = await convexCall('mutation', 'fishing:fish', { spot: intent.anchor });
  if (!r || !r.ok) {
    // FISH-C: the rod gate refusal is a plain fact she can perceive
    // (missing_tool, same shape as craftCage); anything else stays generic.
    if (r && r.reason === 'missing_tool') {
      return { outcome: 'nothing_to_do', reason: 'missing_tool', note: '家里没有鱼竿，钓不了' };
    }
    return { outcome: 'nothing_to_do', note: '没钓成' };
  }
  await pollExpand().catch(() => {});
  if (r.caught) {
    emit('fishCaught', { fish: r.fish });
    return { outcome: 'done', caught: true, fish: r.fish };
  }
  return { outcome: 'done', caught: false, note: r.note || '没咬钩' };
}

// WD-1 (2026-12-19): clearing sessions + use assignment. Semantic
// results only: plot name, stage word, use word, new bed count.
async function runLandAction(intent) {
  if (intent.action === 'clearLand') {
    const r = await convexCall('mutation', 'land:clearWork', {});
    if (!r.ok) return { outcome: 'nothing_to_do', reason: r.reason, note: '能开的荒地都开完了，剩下的是深林子' };
    await pollExpand().catch(() => {});
    if (r.done) emit('plotCleared', { area: r.name });
    return { outcome: 'done', landName: r.name, landStage: r.stageWord, landDone: !!r.done };
  }
  const r = await convexCall('mutation', 'land:assignUse', { use: intent.landUse || '菜地' });
  if (!r.ok) return { outcome: 'nothing_to_do', reason: r.reason, note: '还没有开好等着定用途的地' };
  await pollExpand().catch(() => {});
  emit('plotUseAssigned', { area: r.name, note: r.use });
  return { outcome: 'done', landName: r.name, landUse: r.use, landBeds: r.beds || 0 };
}

// P2-3 (2026-12-19): pick ripe fruit. Semantic result only: fruit names
// + counts in the garden-harvest shape; nothing ripe is an honest
// nothing_to_do with the world's human reason.
async function runOrchardAction(intent) {
  const r = await convexCall('mutation', 'orchard:pick', {});
  if (!r || !r.ok) {
    return { outcome: 'nothing_to_do', reason: r ? r.reason : 'error', note: (r && r.note) || '果树上还没有熟的果子' };
  }
  await pollExpand().catch(() => {});
  const harvested = (r.harvested || []).map((h) => ({ crop: h.crop, count: h.count }));
  const flowersPicked = (r.flowersPicked || []).filter((f) => typeof f === 'string');
  if (!harvested.length && !flowersPicked.length) return { outcome: 'nothing_to_do', note: '果树上还没有熟的果子' };
  emit('fruitPicked', { harvested, flowersPicked });
  return { outcome: 'done', harvested, flowersPicked };
}

function dayKeyLocal(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---------------------------------------------------------------- hunting + keeping (FIRST-ANIMAL, 2026-12-07)
// Trap / hand-catch / pen actions. The world mutations decide every
// outcome by seeded rules; the bridge shapes semantic results only
// (species names, coat traits, counts of eggs -- never probabilities,
// never coordinates). A catch also emits animalCaught, mirroring
// fishCaught; a successful penning emits animalKept.
async function runHuntAction(intent) {
  const areaId = AREA_BY_ANCHOR[intent.anchor];
  if (intent.action === 'setTrap') {
    const r = await convexCall('mutation', 'husbandry:setTrap', { areaId });
    if (!r.ok) {
      // TRAP-CAGES refusals are plain facts: every cage she owns is
      // already standing out, or she has no cage at all.
      const notes = {
        cage_limit: '笼子都下出去了，没有空笼子了',
        no_cage: '家里没有捕兔笼，下不了陷阱',
        already_set: '那儿已经下着一个陷阱了',
      };
      return { outcome: 'nothing_to_do', reason: r.reason, note: notes[r.reason] || '那儿下不了陷阱' };
    }
    await pollAnimals().catch(() => {});
    return { outcome: 'done', trapSet: true, area: r.area, trapsOut: r.trapsOut, cages: r.cages };
  }
  if (intent.action === 'checkTrap') {
    const r = await convexCall('mutation', 'husbandry:checkTrap', { areaId });
    if (!r.ok) return { outcome: 'nothing_to_do', reason: r.reason, note: '那儿没下过陷阱' };
    if (!r.resolved) return { outcome: 'nothing_to_do', reason: 'too_early', note: '陷阱才下上，还没过夜' };
    await pollAnimals().catch(() => {});
    if (r.outcome === 'caught') {
      emit('animalCaught', { species: r.species, trait: r.trait, via: 'trap' });
      return { outcome: 'caught', species: r.species, trait: r.trait, via: 'trap' };
    }
    if (r.outcome === 'escaped') return { outcome: 'done', trapResult: 'escaped', note: '套子动过，猎物挣脱跑了' };
    return { outcome: 'done', trapResult: 'empty', note: '陷阱空着，什么也没套住' };
  }
  if (intent.action === 'catch') {
    const r = await convexCall('mutation', 'husbandry:handCatch', { areaId });
    if (!r.ok) {
      const notes = {
        not_present: '这会儿没见着野兔', with_young: '那只野兔带着崽，抓不得',
        fled: '刚才惊跑了，这会儿逮不着', hands_full: '手里还抱着一只呢', no_game: '这儿没有能抓的',
      };
      return { outcome: 'nothing_to_do', reason: r.reason, note: notes[r.reason] || '没抓成' };
    }
    await pollAnimals().catch(() => {});
    if (r.caught) {
      emit('animalCaught', { species: r.species, trait: r.trait, via: 'hand' });
      return { outcome: 'caught', species: r.species, trait: r.trait, via: 'hand' };
    }
    return { outcome: 'escaped', note: '扑了个空，它窜进林子深处了' };
  }
  if (intent.action === 'lure') {
    const r = await convexCall('mutation', 'husbandry:lure', {
      areaId, species: intent.species || '', food: intent.food || '', foodCount: intent.count || 1,
    });
    if (!r.ok) {
      const notes = {
        not_present: '这会儿没见着它', with_young: '它带着崽，哄不得',
        hands_full: '手里还抱着一只呢', food_refused: '它对这口吃的没兴趣', not_lureable: '这不是能拿吃的哄回家的',
      };
      return { outcome: 'nothing_to_do', reason: r.reason, note: notes[r.reason] || '没哄成' };
    }
    await pollAnimals().catch(() => {});
    if (r.followed) {
      emit('animalCaught', { species: r.species, trait: r.trait, via: 'lure' });
      return { outcome: 'caught', species: r.species, trait: r.trait, via: 'lure', food: r.food, foodCount: r.foodCount, foodEaten: true };
    }
    return { outcome: 'escaped', species: r.species, food: r.food, foodCount: r.foodCount, foodEaten: !!r.foodEaten,
      note: r.foodEaten ? '它把吃的叼走了，没跟回来' : '它没理这口吃的，晃晃悠悠走开了' };
  }
  return { outcome: 'nothing_to_do', note: '这个抓捕动作还不会' };
}

async function runPenAction(intent) {
  if (intent.action === 'keep') {
    const r = await convexCall('mutation', 'husbandry:keepCarried', {});
    if (!r.ok) {
      const notes = { no_pen: '家里还没围出圈来', pen_full: '圈里住满了', not_carrying: '手里没抱着动物' };
      return { outcome: 'nothing_to_do', reason: r.reason, note: notes[r.reason] || '没安顿成' };
    }
    await pollAnimals().catch(() => {});
    emit('animalKept', { species: r.species, trait: r.trait });
    return { outcome: 'kept', species: r.species, trait: r.trait };
  }
  if (intent.action === 'release') {
    const r = await convexCall('mutation', 'husbandry:releaseCarried', {});
    if (!r.ok) return { outcome: 'nothing_to_do', reason: r.reason, note: '手里没抱着动物' };
    await pollAnimals().catch(() => {});
    emit('animalReleased', { species: r.species });
    return { outcome: 'released', species: r.species };
  }
  if (intent.action === 'feed') {
    const r = await convexCall('mutation', 'husbandry:feed', {});
    if (!r.ok) return { outcome: 'nothing_to_do', reason: r.reason, note: '圈里还没养动物' };
    await pollAnimals().catch(() => {});
    return { outcome: 'done', fed: r.fed };
  }
  if (intent.action === 'collect') {
    const r = await convexCall('mutation', 'husbandry:collectEggs', {});
    if (!r.ok || !r.eggs) return { outcome: 'nothing_to_do', reason: 'no_eggs', note: '圈里还没攒下蛋和奶' };
    await pollAnimals().catch(() => {});
    return { outcome: 'done', eggs: r.eggs, eggsByKind: r.byKind };
  }
  return { outcome: 'nothing_to_do', note: '这个饲养动作还不会' };
}

// Polls husbandry:state and diffs kept-animal changes into semantic
// events: growing up, going hungry (once a day per species), feeling
// unwell, eggs ready to collect. First snapshot after (re)start only
// establishes the baseline -- nothing is re-reported.
async function pollAnimals() {
  if (state.worldHealth !== 'up') return;
  try {
    const settled = await convexCall('mutation', 'husbandry:settleBreeding', {});
    for (const b of (settled && settled.born) || []) {
      emit('animalBorn', { species: b.species, trait: b.trait });
    }
  } catch { /* breeding settlement retries next poll */ }
  let s;
  try {
    s = await convexCall('query', 'husbandry:state', {});
  } catch {
    return;
  }
  if (!s || !s.exists) return;
  const prev = state.animalsPrev;
  if (prev) {
    const prevByKey = new Map((prev.kept || []).map((k) => [`${k.species}|${k.trait}`, k]));
    const todayKey = dayKeyLocal(new Date());
    for (const k of s.kept || []) {
      const old = prevByKey.get(`${k.species}|${k.trait}`);
      if (!old) continue;
      if (old.stage === 'young' && k.stage === 'adult') {
        emit('animalGrown', { species: k.species, trait: k.trait });
      }
      if (old.condition !== k.condition) {
        if (k.condition === 'unwell') {
          emit('animalUnwell', { species: k.species, trait: k.trait });
        } else if (k.condition === 'hungry' && state.hungryNoted[k.species] !== todayKey) {
          state.hungryNoted[k.species] = todayKey;
          emit('animalHungry', { species: k.species });
        }
      }
    }
    if ((prev.eggsPending || 0) === 0 && (s.eggsPending || 0) > 0) {
      emit('eggsReady', { count: s.eggsPending });
    }
    if ((prev.producePending || 0) === 0 && (s.producePending || 0) > 0) {
      emit('produceReady', { count: s.producePending });
    }
  }
  state.animals = s;
  state.animalsPrev = { kept: s.kept || [], eggsPending: s.eggsPending || 0, producePending: s.producePending || 0 };
}

function animalsSummary() {
  const s = state.animals;
  if (!s) return null;
  const present = [];
  if (state.wildlife) {
    for (const h of state.wildlife.habitats) {
      for (const sp of h.species || []) {
        if (sp.present) present.push({ species: sp.species, area: h.areaName, catchable: sp.catchable, lureable: !!sp.lureable, withYoung: sp.withYoung });
      }
    }
  }
  const keptText = (s.kept || []).map((k) => `那只${k.trait}${k.species}`).join('、');
  return {
    pen: s.pen,
    kept: s.kept,
    carrying: s.carrying,
    traps: s.traps,
    // TRAP-CAGES: cages owned / traps out / cap (semantic counts only)
    cages: typeof s.cages === 'number' ? s.cages : null,
    trapsOut: typeof s.trapsOut === 'number' ? s.trapsOut : (s.traps || []).length,
    trapCap: typeof s.trapCap === 'number' ? s.trapCap : null,
    eggsPending: s.eggsPending,
    producePending: s.producePending || 0,
    present,
    text: s.kept && s.kept.length ? `圈里养着${s.kept.length}只：${keptText}。` : '圈里还没养动物。',
  };
}

// ------------------------------------------------------------- belongings (TOOL-0)
// Her household tools. The ledger lives in the world (convex/belongings);
// this side only mirrors the names she holds. First contact seeds the row
// via belongings:ensure (the eight implements were already in the house --
// design WORLD-TOOLS SS3.1); after that the world row is the only truth.
async function pollBelongings() {
  if (state.worldHealth !== 'up') return;
  try {
    let s = await convexCall('query', 'belongings:state', {});
    if (s && !s.exists) {
      await convexCall('mutation', 'belongings:ensure', {});
      s = await convexCall('query', 'belongings:state', {});
    }
    if (s && s.exists && Array.isArray(s.tools)) {
      state.belongings = {
        tools: s.tools.filter((t) => typeof t === 'string' && t),
        // TRAP-CAGES: the one counted tool. An older world that does
        // not report it means the legacy single household cage.
        cages: typeof s.cages === 'number' ? Math.max(0, Math.min(4, Math.floor(s.cages))) : (s.tools.includes('捕兔笼') ? 1 : 0),
      };
    }
  } catch { /* keep last snapshot */ }
}

function belongingsSummary() {
  const b = state.belongings;
  if (!b) return null;
  // TRAP-CAGES: the cage is reported with its count once she owns more
  // than the one household cage (捕兔笼×3); a single cage keeps the
  // plain name it always had.
  const names = b.tools.map((t) => (t === '捕兔笼' && b.cages > 1 ? `捕兔笼×${b.cages}` : t));
  return {
    tools: b.tools,
    cages: b.cages,
    text: b.tools.length ? `屋里有这些家伙什：${names.join('、')}。` : '屋里还没有家伙什。',
  };
}

// Cage making (TRAP-CAGES, 2026-12-14): one work session in the yard
// turns wood from the material pile into one more rabbit cage. The
// world mutation is the only ledger (hammer held, wood enough, under
// the cap of 4); the bridge shapes the semantic result and refreshes
// every snapshot the making touched (belongings, materials, animals).
async function runCraftAction(intent) {
  const r = await convexCall('mutation', 'belongings:craftCage', {});
  if (!r || !r.ok) {
    const notes = {
      materials_short: '木材不够，做不了笼子',
      missing_tool: '家里没有锤子，做不了笼子',
      cage_cap: '笼子已经备够了，不用再做',
    };
    return { outcome: 'nothing_to_do', reason: r ? r.reason : 'error', note: (r && notes[r.reason]) || '没做成笼子' };
  }
  await pollBelongings().catch(() => {});
  await pollBuild().catch(() => {});
  await pollAnimals().catch(() => {});
  emit('cageMade', { cages: r.cages });
  return { outcome: 'done', cageMade: true, cages: r.cages };
}

// ------------------------------------------------------------- materials + buildings (BLD-1)
// Gathering and building actions. The world mutations decide every
// outcome (refresh rhythm, site choice, material sufficiency, the
// one-work-session-per-day rhythm); the bridge shapes semantic results
// only: material names, counts, building names, stage words. A gather
// also emits materialGathered; a start/work emits buildStage, a
// completion buildDone, a refused start for lack of materials
// materialShort (mirrors cropPlanted / animalCaught single-sourcing:
// stage changes are action-driven only, so the poll below never
// re-emits them).
async function runGatherAction(intent) {
  const kind = GATHER_KIND[intent.action];
  await convexCall('mutation', 'materials:ensure', {}).catch(() => {});
  const r = await convexCall('mutation', 'materials:gather', { kind });
  if (!r || !r.ok) {
    return { outcome: 'nothing_to_do', reason: r ? r.reason : 'error', note: (r && r.note) || '没拾成' };
  }
  await pollBuild().catch(() => {});
  emit('materialGathered', { material: r.materialName, count: r.count, via: r.kindZh });
  return { outcome: 'done', material: r.materialName, count: r.count, stock: r.stock };
}

async function runBuildAction(intent) {
  const buildingId = buildingIdOf(intent.building);
  if (!buildingId) return { outcome: 'nothing_to_do', note: '不认识这个建筑' };
  if (intent.action === 'planBuild') {
    const r = await convexCall('mutation', 'buildings:plan', { building: buildingId });
    if (!r || !r.ok) return { outcome: 'nothing_to_do', note: '没合计成' };
    return { outcome: 'done', building: r.name, note: r.note, zones: r.zones || [] };
  }
  if (intent.action === 'startBuild') {
    const r = await convexCall('mutation', 'buildings:start', { building: buildingId });
    if (!r || !r.ok) {
      if (r && r.reason === 'materials_short') {
        emit('materialShort', { building: BUILDINGS[buildingId], missing: r.missing });
      }
      return { outcome: 'nothing_to_do', reason: r ? r.reason : 'error', note: (r && r.note) || '没开成工' };
    }
    await pollBuild().catch(() => {});
    emit('buildProposed', { building: r.name, place: r.zoneWord });
    emit('buildStage', { building: r.name, stage: '开工' });
    return { outcome: 'done', building: r.name, note: r.note, stage: r.stageWord, place: r.zoneWord };
  }
  if (intent.action === 'work') {
    const r = await convexCall('mutation', 'buildings:work', { building: buildingId });
    if (!r || !r.ok) {
      return { outcome: 'nothing_to_do', reason: r ? r.reason : 'error', note: (r && r.note) || '没干成' };
    }
    await pollBuild().catch(() => {});
    if (r.done) emit('buildDone', { building: r.name });
    else emit('buildStage', { building: r.name, stage: r.stageWord });
    return {
      outcome: 'done', building: r.name, note: r.note, stage: r.stageWord, done: !!r.done,
    };
  }
  return { outcome: 'nothing_to_do', note: '这个建筑动作还不会' };
}

// Polls materials:state + buildings:state. Snapshots feed the summary
// and the /materials + /buildings endpoints; the sites also maintain
// the dynamic anchor table (site doors, the built dock's fishing spot,
// the buildsite plot's replacement standing spot). First snapshot
// after (re)start only establishes the baseline.
async function pollBuild() {
  if (state.worldHealth !== 'up') return;
  try {
    let m = await convexCall('query', 'materials:state', {});
    if (m && !m.exists) {
      await convexCall('mutation', 'materials:ensure', {});
      m = await convexCall('query', 'materials:state', {});
    }
    if (m) state.materials = { wood: m.wood, stone: m.stone, ready: m.ready };
  } catch { /* keep last snapshot */ }
  try {
    const b = await convexCall('query', 'buildings:state', {});
    if (b) {
      state.buildings = b;
      for (const k of Object.keys(DYN_ANCHORS)) delete DYN_ANCHORS[k];
      FISHING_ANCHORS.delete('fishing3');
      for (const s of b.sites || []) {
        if (s.status === 'building' && WORK_ANCHOR[s.buildingId] && WORK_ANCHOR[s.buildingId].startsWith('site_')) {
          DYN_ANCHORS[WORK_ANCHOR[s.buildingId]] = [s.door.x, s.door.y];
        }
        if (s.status === 'done') {
          if (s.buildingId === 'shelter' || s.buildingId === 'warehouse') {
            DYN_ANCHORS[s.buildingId] = [s.door.x, s.door.y];
          }
          if (s.buildingId === 'dock') {
            // The dock cell itself (bridge-internal, like habitat
            // centres); the site's door is the bank cell behind it.
            DYN_ANCHORS.fishing3 = [39, 20];
            FISHING_ANCHORS.add('fishing3');
          }
        }
        // A building on the buildsite plot retires the static
        // buildsite anchor; the building's door becomes the standing
        // spot for later plan/start visits.
        if (s.zone === 'buildsite') {
          DYN_ANCHORS.buildsite = [s.door.x, s.door.y];
        }
      }
    }
  } catch { /* keep last snapshot */ }
}

function materialsSummary() {
  const m = state.materials;
  if (!m) return null;
  return {
    wood: m.wood,
    stone: m.stone,
    text: `材料堆：木材${m.wood}份、石料${m.stone}份。`,
  };
}

function buildingsSummary() {
  const b = state.buildings;
  if (!b) return null;
  const parts = [];
  for (const s of b.sites || []) {
    if (s.status === 'building') parts.push(`${s.name}正在建（${s.stageWord}）`);
    else if (s.status === 'done') parts.push(`${s.name}建好了`);
  }
  return {
    sites: (b.sites || []).map((s) => ({
      building: s.name, status: s.status, stage: s.stageWord, place: s.zoneWord,
    })),
    catalog: (b.catalog || []).map((c) => ({
      building: c.name, buildable: c.buildable, status: c.statusWord,
    })),
    text: parts.length ? `建筑：${parts.join('；')}。` : '还没有建起的建筑。',
  };
}

// Polls the expansion states (fishing tally / orchard / land parcels /
// wildlife presence) and turns "she lingers in a habitat while its
// animal is about" into animalSpotted events -- at most once per area
// per day part, and only when she is settled (not walking through).
// Habitat centres/radii are bridge-internal (same trust zone as anchor
// coordinates); events carry species + area words only.
async function pollExpand() {
  if (state.worldHealth !== 'up') return;
  try {
    const f = await convexCall('query', 'fishing:state', {});
    if (f) {
      state.fishing = {
        season: f.season, weather: f.weather, dayPart: f.dayPart,
        attemptsToday: f.attemptsToday, catchesToday: f.catchesToday,
        caughtFish: f.caughtFish,
      };
    }
  } catch { /* keep last snapshot */ }
  try {
    let o = await convexCall('query', 'orchard:state', {});
    if (o && !o.exists) {
      await convexCall('mutation', 'orchard:ensure', {});
      o = await convexCall('query', 'orchard:state', {});
    }
    if (o && o.exists) {
      // Backfill species on pre-P2-3 rows once per bridge boot
      // (orchard:ensure is idempotent; state() already speaks species
      // names via the planting-order fallback either way).
      if (!state.orchardEnsured) {
        state.orchardEnsured = true;
        await convexCall('mutation', 'orchard:ensure', {}).catch(() => {});
        o = await convexCall('query', 'orchard:state', {}) || o;
      }
      state.orchard = {
        trees: o.trees, stageWord: o.stageWord, ripe: !!o.ripe,
        treeList: Array.isArray(o.treeList) ? o.treeList : [],
        text: typeof o.text === 'string' ? o.text : null,
        flowers: o.flowers || null,
      };
    }
  } catch { /* keep last snapshot */ }
  await pollAmbient().catch(() => {});
  try {
    const l = await convexCall('query', 'land:state', {});
    if (l && l.exists) state.land = { plots: l.plots };
  } catch { /* keep last snapshot */ }
  try {
    const w = await convexCall('query', 'wildlife:state', {});
    if (w && w.exists) {
      state.wildlife = { habitats: w.habitats };
      checkSpotting();
    }
  } catch { /* keep last snapshot */ }
  await pollAnimals().catch(() => {});
  await pollBelongings().catch(() => {});
  await pollBuild().catch(() => {});
}

function checkSpotting() {
  if (!state.pos || state.pathfinding || !state.wildlife) return;
  if (state.activity === 'moving') return;
  const partKey = `${dayKeyLocal(new Date())}|${state.dayPeriod}`;
  for (const h of state.wildlife.habitats) {
    const d = Math.hypot(state.pos.x - h.cx, state.pos.y - h.cy);
    if (d > h.radius + 0.6) continue;
    for (const sp of h.species || []) {
      if (!sp.present) continue;
      const key = `${h.areaId}:${sp.species}`;
      if (state.spotted[key] === partKey) continue;
      state.spotted[key] = partKey;
      emit('animalSpotted', { species: sp.species, area: h.areaName });
    }
  }
}

function fishingSummary() {
  const f = state.fishing;
  if (!f) return null;
  return {
    season: SEASON_ZH[f.season] || f.season,
    attemptsToday: f.attemptsToday,
    catchesToday: f.catchesToday,
    caughtFish: f.caughtFish,
    text: f.catchesToday
      ? `今天在河边钓到${f.catchesToday}条：${f.caughtFish.join('、')}。`
      : '今天还没钓到鱼。',
  };
}

function orchardSummary() {
  const o = state.orchard;
  if (!o) return null;
  return {
    trees: o.trees,
    stageWord: o.stageWord || null,
    ripe: !!o.ripe,
    treeList: (o.treeList || []).map((t) => ({
      species: t.species, treeName: t.treeName, fruitName: t.fruitName,
      stage: t.stage, stageWord: t.stageWord, ripe: !!t.ripe,
    })),
    flowers: o.flowers ? { blooming: !!o.flowers.blooming, list: (o.flowers.list || []).map((f) => ({ name: f.name, blooming: !!f.blooming, pickable: !!f.pickable, stageWord: f.stageWord })), text: o.flowers.text || '' } : null,
    text: o.text || `果树角有${o.trees}棵${o.stageWord || '小果树'}。`,
  };
}

// P2-3 ambient: season / weather / solar term / scenery from the world
// calendar (convex/seasons.ts). Diff events: weatherChanged on a sky
// change, seasonEvent once on a solar term's own day. seasonChanged
// stays with the garden poll (single source, not re-emitted here).
// First snapshot after (re)start only establishes the baseline.
async function pollAmbient() {
  if (state.worldHealth !== 'up') return;
  let a;
  try {
    a = await convexCall('query', 'seasons:ambient', {});
  } catch {
    return;
  }
  if (!a || !a.season) return;
  const prev = state.ambient;
  if (prev && prev.weather !== a.weather) {
    emit('weatherChanged', { from: prev.weather, to: a.weather, weatherZh: a.weatherZh, season: a.season });
  }
  if (a.solarTerm) {
    const dk = dayKeyLocal(new Date());
    if (state.ambientNoted.solarTermDay !== dk) {
      state.ambientNoted.solarTermDay = dk;
      // The day's first sighting after a restart also reports: the term
      // is today's fact either way, and the guard keeps it to once.
      emit('seasonEvent', { solarTerm: a.solarTerm, season: a.season, seasonZh: a.seasonZh });
    }
  }
  state.ambient = {
    season: a.season, seasonZh: a.seasonZh, weather: a.weather,
    weatherZh: a.weatherZh, solarTerm: a.solarTerm || null,
    scenery: a.scenery, text: a.text,
  };
}

function ambientSummary() {
  const a = state.ambient;
  if (!a) return null;
  return {
    season: a.season, seasonZh: a.seasonZh, weather: a.weather,
    weatherZh: a.weatherZh, solarTerm: a.solarTerm, scenery: a.scenery,
    text: a.text,
  };
}

function landSummary() {
  const l = state.land;
  if (!l) return null;
  return {
    plots: l.plots,
    text: l.plots.map((p) => `${p.name}：${p.stateWord}`).join('；'),
  };
}

// ---------------------------------------------------------------- world polling
async function pollWorld() {
  if (state.worldHealth !== 'up') return;
  let p;
  try {
    p = await fetchPlayer();
  } catch (e) {
    log(`poll failed: ${e.message}`);
    return;
  }
  state.pos = p.position;
  state.pathfinding = !!p.pathfinding;

  // settled-place tracking (only meaningful when not pathfinding)
  if (!state.pathfinding) {
    const here = nearestAnchor(p.position, CFG.placeRadius);
    if (here !== state.settledPlace) {
      const left = state.settledPlace;
      state.settledPlace = here;
      if (left) emit('leftPlace', { place: left });
      buildSummary();
    }
  }

  // active move watch
  const a = state.active;
  if (a && a.phase === 'moving') {
    const [ax, ay] = anchorXY(a.watch.anchor);
    const dist = Math.hypot(p.position.x - ax, p.position.y - ay);
    if (state.pathfinding) { a.watch.sawMoving = true; a.watch.stillPolls = 0; }
    if (!state.pathfinding && dist <= CFG.arrivalTol) {
      onArrived();
    } else if (!state.pathfinding && a.watch.sawMoving) {
      a.watch.stillPolls += 1;
      if (a.watch.stillPolls >= 2) onMoveFailed('stopped_short');
    } else if (Date.now() - a.watch.startedAt > CFG.moveTimeoutMs) {
      sendMove(null).catch(() => {});
      onMoveFailed('timeout');
    }
    if (state.active === a && Date.now() - a.watch.startedAt > CFG.moveTimeoutMs) {
      sendMove(null).catch(() => {});
      onMoveFailed('timeout');
    }
  }
}

function sweepTtl() {
  const now = Date.now();
  const kept = [];
  for (const q of state.queue) {
    if (now > q.expiresAt) dropIntent(q, 'ttl_expired', 'intentExpired');
    else kept.push(q);
  }
  state.queue = kept;
}

async function healthCheck() {
  let up = false;
  try {
    const status = await discoverWorld();
    up = status.status === 'running';
    if (up) {
      const p = await fetchPlayer();
      state.pos = p.position;
      state.pathfinding = !!p.pathfinding;
    }
  } catch { up = false; }
  const prev = state.worldHealth;
  state.worldHealth = up ? 'up' : 'down';
  if (prev !== state.worldHealth) {
    log(`world health: ${prev} -> ${state.worldHealth}`);
    emit('worldHealth', { state: state.worldHealth });
    if (up) {
      // reconcile: body position is whatever the world says it is
      if (state.pos && !state.pathfinding) {
        state.settledPlace = nearestAnchor(state.pos, CFG.placeRadius);
      }
      buildSummary();
      emit('summaryHeartbeat', { summary: state.lastSummary });
      pump();
    } else {
      buildSummary();
    }
  }
}

function ambientTick() {
  const dp = dayPeriodOf(new Date());
  if (state.dayPeriod === null) { state.dayPeriod = dp; return; }
  if (dp !== state.dayPeriod) {
    const from = state.dayPeriod;
    state.dayPeriod = dp;
    emit('ambientChanged', { from, to: dp });
    buildSummary();
  }
}

// ---------------------------------------------------------------- HTTP interface (core side)
function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'GET' && url.pathname === '/health') {
    return json(res, 200, {
      ok: true,
      bridge: 'world-sidecar',
      version: 1,
      worldHealth: state.worldHealth,
      uptimeSec: Math.floor((Date.now() - state.startedAt) / 1000),
      lastSeq: seq,
      queueLength: state.queue.length,
      activeIntent: state.active ? state.active.intent.id : null,
      currentPlace: state.settledPlace,
      activity: state.activity,
      garden: (() => {
        const s = gardenSummary();
        return s ? { season: s.season, ready: s.crops.filter((c) => c.ready > 0).map((c) => c.crop), needsWater: s.needsWater } : null;
      })(),
      furnish: state.furnish ? { placed: state.furnish.items.length } : null,
      fishing: state.fishing ? { catchesToday: state.fishing.catchesToday } : null,
      orchard: state.orchard ? { trees: state.orchard.trees, ripe: !!state.orchard.ripe } : null,
      ambient: state.ambient ? { season: state.ambient.season, weather: state.ambient.weather, solarTerm: state.ambient.solarTerm } : null,
      land: state.land ? { plots: state.land.plots.length } : null,
      wildlife: state.wildlife ? { habitats: state.wildlife.habitats.length } : null,
      animals: state.animals ? { kept: (state.animals.kept || []).length, carrying: !!state.animals.carrying } : null,
      belongings: state.belongings ? { tools: state.belongings.tools, cages: state.belongings.cages } : null,
      materials: state.materials ? { wood: state.materials.wood, stone: state.materials.stone } : null,
      buildings: state.buildings ? { sites: (state.buildings.sites || []).length } : null,
    });
  }
  if (req.method === 'GET' && url.pathname === '/fishing') {
    const s = fishingSummary();
    if (!s) return json(res, 503, { error: 'fishing_unavailable' });
    return json(res, 200, s);
  }
  if (req.method === 'GET' && url.pathname === '/orchard') {
    const s = orchardSummary();
    if (!s) return json(res, 503, { error: 'orchard_unavailable' });
    return json(res, 200, s);
  }
  if (req.method === 'GET' && url.pathname === '/ambient') {
    const s = ambientSummary();
    if (!s) return json(res, 503, { error: 'ambient_unavailable' });
    return json(res, 200, s);
  }
  if (req.method === 'GET' && url.pathname === '/land') {
    const s = landSummary();
    if (!s) return json(res, 503, { error: 'land_unavailable' });
    return json(res, 200, s);
  }
  if (req.method === 'GET' && url.pathname === '/wildlife') {
    if (!state.wildlife) return json(res, 503, { error: 'wildlife_unavailable' });
    return json(res, 200, {
      habitats: state.wildlife.habitats.map((h) => ({
        area: h.areaName,
        species: (h.species || []).map((sp) => ({
          species: sp.species, present: sp.present, catchable: sp.catchable, withYoung: sp.withYoung,
        })),
      })),
    });
  }
  if (req.method === 'GET' && url.pathname === '/animals') {
    const s = animalsSummary();
    if (!s) return json(res, 503, { error: 'animals_unavailable' });
    return json(res, 200, s);
  }
  if (req.method === 'GET' && url.pathname === '/belongings') {
    const s = belongingsSummary();
    if (!s) return json(res, 503, { error: 'belongings_unavailable' });
    return json(res, 200, s);
  }
  if (req.method === 'GET' && url.pathname === '/materials') {
    const s = materialsSummary();
    if (!s) return json(res, 503, { error: 'materials_unavailable' });
    return json(res, 200, { ...s, ready: state.materials.ready || null });
  }
  if (req.method === 'GET' && url.pathname === '/buildings') {
    const s = buildingsSummary();
    if (!s) return json(res, 503, { error: 'buildings_unavailable' });
    return json(res, 200, s);
  }
  if (req.method === 'GET' && url.pathname === '/items') {
    const f = furnishSummary();
    return json(res, 200, {
      items: Object.entries(ITEMS).map(([id, i]) => ({ id, name: i.name, areas: i.areas })),
      placed: f ? f.items : [],
      text: f ? f.text : null,
    });
  }
  if (req.method === 'GET' && url.pathname === '/garden') {
    const s = gardenSummary();
    if (!s) return json(res, 503, { error: 'garden_unavailable' });
    return json(res, 200, s);
  }
  if (req.method === 'GET' && url.pathname === '/crops') {
    const season = state.garden ? state.garden.season : null;
    return json(res, 200, {
      season,
      crops: Object.values(CROPS).map((c) => ({
        name: c.name,
        seasons: c.seasons.map((s) => SEASON_ZH[s] || s),
        inSeason: season ? c.seasons.includes(season) : null,
      })),
    });
  }
  if (req.method === 'GET' && url.pathname === '/shop') {
    return json(res, 200, { place: '村口小店', selfService: true, catalog: SHOP_CATALOG, text: '村口有个自助小店，没人看守，自己拿自己付：食材、种子、材料、工具、笼子、家具都有，活物不卖。' });
  }
  if (req.method === 'GET' && url.pathname === '/anchors') {
    return json(res, 200, {
      anchors: Object.keys({ ...ANCHORS, ...DYN_ANCHORS }).map((name) => ({
        name, label: PLACE_ZH[name] || name, dynamic: !!DYN_ANCHORS[name],
      })),
    });
  }
  if (req.method === 'GET' && url.pathname === '/summary') {
    return json(res, 200, buildSummary());
  }
  if (req.method === 'GET' && url.pathname === '/events') {
    const since = parseInt(url.searchParams.get('since') || '0', 10);
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '500', 10), 2000);
    const evs = eventRing.filter((e) => e.seq > since).slice(-limit);
    return json(res, 200, { events: evs, lastSeq: seq });
  }
  if (req.method === 'GET' && url.pathname === '/events/stream') {
    const since = parseInt(url.searchParams.get('since') || '0', 10);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    for (const e of eventRing) if (e.seq > since) res.write(`data: ${JSON.stringify(e)}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/anchor-health') {
    // Activity-health guard (2026-12-15): anchor-cross cover check +
    // idempotent auto-repair. Counts only; coordinates stay world-side.
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 4096) req.destroy(); });
    req.on('end', async () => {
      try {
        const before = await convexCall('query', 'buildings:anchorCoverState', {});
        const covered = Number(before && before.covered) || 0;
        let cleared = 0;
        if (covered > 0) {
          const r = await convexCall('mutation', 'buildings:repairAnchorCover', {});
          cleared = Number(r && r.cleared) || 0;
          log(`anchor-health: covered=${covered} cleared=${cleared}`);
        }
        return json(res, 200, { ok: true, covered, cleared });
      } catch (e) {
        return json(res, 503, { ok: false, error: 'anchor_health_unavailable' });
      }
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/intent') {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 65536) req.destroy(); });
    req.on('end', () => {
      let body;
      try { body = JSON.parse(raw); } catch { return json(res, 400, { error: 'bad_json' }); }
      for (const k of FORBIDDEN_KEYS) {
        if (Object.prototype.hasOwnProperty.call(body, k)) {
          return json(res, 400, { error: 'coordinates_not_accepted' });
        }
      }
      if (!INTENT_TYPES.has(body.type)) return json(res, 400, { error: 'unknown_intent_type' });
      if (body.type !== 'idle') {
        if (body.type === 'attend' && !body.anchor && !body.target) {
          return json(res, 400, { error: 'attend_needs_anchor_or_target' });
        }
        if (body.anchor !== undefined && !anchorXY(body.anchor) && body.anchor !== 'home') {
          return json(res, 400, { error: 'unknown_anchor' });
        }
        if ((body.type === 'moveTo' || body.type === 'interact') && !body.anchor) {
          return json(res, 400, { error: 'anchor_required' });
        }
        // Home furnishing intents (W-1): anchor=home is only meaningful
        // for interact place/remove with a catalog item. Unknown items
        // and actions are refused here so a typo never reaches the world.
        if (body.anchor === 'home') {
          if (body.type !== 'interact' || !HOME_ACTIONS.has(body.action || '')) {
            return json(res, 400, { error: 'home_needs_place_or_remove' });
          }
          if (body.item == null || !ITEM_NAMES.has(body.item)) {
            return json(res, 400, { error: 'unknown_item' });
          }
        }
        // Fishing intents (EXPANSION): anchor=fishing/fishing2 + action
        // fish. Anything else at a dock anchor (sitting by the river)
        // needs no validation. FIRST-ANIMAL: the docks are also trap
        // grounds (riverbank), so trap actions pass here too.
        if (body.type === 'interact' && FISHING_ANCHORS.has(body.anchor)) {
          if (body.action != null && !FISH_ACTIONS.has(body.action) && body.action !== 'setTrap' && body.action !== 'checkTrap' && body.action !== 'wander') {
            return json(res, 400, { error: 'unknown_fishing_action' });
          }
        }
        // Hunting / pen intents (FIRST-ANIMAL): trap & hand actions only
        // at the hunting grounds, hand grab only in the forest; pen
        // actions only at the yard. A typo'd pairing is refused here so
        // it never reaches the world.
        if (body.type === 'interact' && HUNT_ACTIONS.has(body.action || '')) {
          if (!AREA_BY_ANCHOR[body.anchor]) {
            return json(res, 400, { error: 'hunt_needs_hunting_ground' });
          }
          if (body.action === 'catch' && body.anchor !== 'forest') {
            return json(res, 400, { error: 'catch_only_in_forest' });
          }
          if (body.action === 'lure' && body.anchor !== 'meadow') {
            return json(res, 400, { error: 'lure_only_in_meadow' });
          }
          if ((body.action === 'setTrap' || body.action === 'checkTrap') && body.anchor === 'meadow') {
            return json(res, 400, { error: 'no_traps_for_livestock' });
          }
        }
        if (body.type === 'interact' && PEN_ACTIONS.has(body.action || '')) {
          if (body.anchor !== 'yard') {
            return json(res, 400, { error: 'pen_actions_at_yard' });
          }
        }
        // Cage making (TRAP-CAGES): a yard work session, nowhere else.
        if (body.type === 'interact' && body.action === 'craftCage') {
          if (body.anchor !== 'yard') {
            return json(res, 400, { error: 'craft_cage_at_yard' });
          }
        }
        if (body.type === 'interact' && SHOP_ACTIONS.has(body.action || '')) {
          if (body.anchor !== 'shop') return json(res, 400, { error: 'shop_actions_at_shop' });
          if (body.action !== 'browseShop' && !SHOP_BY_NAME[body.item]) return json(res, 400, { error: 'unknown_shop_item' });
        }
        // Orchard intents (P2-3): pickFruit belongs at the orchard corner.
        if (body.type === 'interact' && body.action === 'pickFruit') {
          if (body.anchor !== 'orchard') {
            return json(res, 400, { error: 'pick_fruit_at_orchard' });
          }
        }
        // Garden intents (P2-1): anchor=garden + action sow/water/harvest;
        // sow may carry a crop (Chinese name or id). Unknown values are
        // refused here so a typo never reaches the world.
        if (body.type === 'interact' && body.anchor === 'garden') {
          if (body.action != null && !GARDEN_ACTIONS.has(body.action)) {
            return json(res, 400, { error: 'unknown_garden_action' });
          }
          if (body.crop != null && !CROP_NAMES.has(body.crop)) {
            return json(res, 400, { error: 'unknown_crop' });
          }
        }
        // Gathering intents (BLD-1): wood work belongs in the forest,
        // stone work on the riverbank grounds (the bank anchor or any
        // dock -- same shore). A typo'd pairing is refused here.
        if (body.type === 'interact' && GATHER_ACTIONS.has(body.action || '')) {
          const okAnchor = body.action === 'gatherStone'
            ? ['riverbank', 'fishing', 'fishing2', 'fishing3'].includes(body.anchor)
            : body.anchor === 'forest';
          if (!okAnchor) {
            return json(res, 400, { error: 'gather_needs_its_ground' });
          }
        }
        // Building intents (BLD-1): plan/start are decided at the
        // buildsite plot and must name a catalog building (Chinese
        // name or id); a work session must name its building and stand
        // at that building's site anchor.
        if (body.type === 'interact' && BUILD_PLAN_ACTIONS.has(body.action || '')) {
          if (body.anchor !== 'buildsite') {
            return json(res, 400, { error: 'build_decided_at_buildsite' });
          }
          if (!buildingIdOf(body.building)) {
            return json(res, 400, { error: 'unknown_building' });
          }
        }
        if (body.type === 'interact' && body.action === 'work') {
          const bid = buildingIdOf(body.building);
          if (!bid || WORK_ANCHOR[bid] !== body.anchor) {
            return json(res, 400, { error: 'work_needs_its_site' });
          }
        }
      }
      const ttlMs = Math.min(Math.max(body.ttlMs ?? CFG.defaultTtlMs, 0), CFG.maxTtlMs);
      const durationMs = body.durationMs !== undefined
        ? Math.min(Math.max(body.durationMs, 0), CFG.maxInteractMs)
        : undefined;
      intentCounter += 1;
      const intent = {
        id: `in_${Date.now().toString(36)}_${intentCounter}`,
        type: body.type,
        anchor: body.anchor,
        action: body.action,
        target: body.target,
        crop: body.crop,
        item: body.item,
        building: body.building,
        count: typeof body.count === 'number' ? Math.max(1, Math.min(20, Math.floor(body.count))) : undefined,
        mood: body.mood,
        durationMs,
        createdAt: Date.now(),
        expiresAt: Date.now() + ttlMs,
      };
      enqueue(intent);
      return json(res, 202, { intentId: intent.id, status: 'accepted' });
    });
    return;
  }
  return json(res, 404, { error: 'not_found' });
});

// ---------------------------------------------------------------- boot
async function boot() {
  state.dayPeriod = dayPeriodOf(new Date());
  await healthCheck(); // sets worldHealth, reconciles, emits startup events
  buildSummary();
  server.listen(CFG.port, CFG.host, () => {
    log(`world-sidecar listening on http://${CFG.host}:${CFG.port} (world: ${state.worldHealth})`);
  });
  setInterval(() => { pollWorld().catch((e) => log(`poll error: ${e.message}`)); }, CFG.pollMs);
  setInterval(() => { pollGarden().catch((e) => log(`garden poll error: ${e.message}`)); }, CFG.gardenPollMs);
  setInterval(() => { pollFurnish().catch((e) => log(`furnish poll error: ${e.message}`)); }, CFG.gardenPollMs);
  setInterval(() => { pollExpand().catch((e) => log(`expand poll error: ${e.message}`)); }, CFG.gardenPollMs);
  setInterval(sweepTtl, CFG.ttlSweepMs);
  setInterval(() => { healthCheck().catch((e) => log(`health error: ${e.message}`)); }, CFG.healthMs);
  setInterval(ambientTick, 30000);
  setInterval(() => {
    buildSummary();
    emit('summaryHeartbeat', { summary: state.lastSummary });
  }, CFG.summaryMs);
}

process.on('SIGTERM', () => { log('SIGTERM received, exiting (world untouched)'); process.exit(0); });
process.on('SIGINT', () => { log('SIGINT received, exiting (world untouched)'); process.exit(0); });

boot().catch((e) => { log(`boot failed: ${e.message}`); process.exit(1); });

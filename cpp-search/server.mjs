import http from 'node:http';
import fs from 'node:fs';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { StringDecoder } from 'node:string_decoder';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const GRAPH_PATH = path.resolve(__dirname, 'graph.json');
const TAG_PATH = path.resolve(__dirname, 'tags.json');
const CONTRIB_PATH = path.resolve(__dirname, 'graph-contributions.json');
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const PORT = Number(process.env.PORT || 43210);
const HOST = process.env.HOST || '127.0.0.1';
const READ_ONLY = /^(1|true|yes)$/i.test(process.env.READ_ONLY || '');

const DATASET_CONFIG = [
  {
    key: 'cp33', label: 'CP33', preliminary: true, days: [],
  },
  {
    key: 'cp32', label: 'CP32',
    days: [
      { name: 'CP32-一期', label: '一期' },
      { name: 'CP32-二期', label: '二期' },
    ],
  },
  {
    key: 'cp31', label: 'CP31',
    days: [
      { name: 'CP31-D1', label: '第一天' },
      { name: 'CP31-D2', label: '第二天' },
    ],
  },
  {
    key: 'cp30', label: 'CP30',
    days: [
      { name: 'CP30 D1', label: '第一天' },
      { name: 'CP30 D2', label: '第二天' },
      { name: 'CP30 D3', label: '第三天' },
      { name: 'CP30 D4', label: '第四天' },
    ],
  },
  {
    key: 'cp29', label: 'CP29',
    days: [
      { name: 'CP29 D1', label: '第一天' },
      { name: 'CP29 D2', label: '第二天' },
    ],
  },
  {
    key: 'cp28', label: 'CP28',
    days: [
      { name: 'CP28-D1', label: '第一天' },
      { name: 'CP28-D2', label: '第二天' },
    ],
  },
];

const seedGraph = JSON.parse(fs.readFileSync(GRAPH_PATH, 'utf8'));

// Optional compact deployment: EVENT_KEYS=cp33 loads only selected events.
const selectedEventKeys = (process.env.EVENT_KEYS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);
if (selectedEventKeys.length) {
  const selected = DATASET_CONFIG.filter(cfg => selectedEventKeys.includes(cfg.key));
  DATASET_CONFIG.splice(0, DATASET_CONFIG.length, ...selected);
}

// Pinyin initials for the first characters currently used by IP titles.
// This lets Chinese and Latin titles interleave in a single A-Z order.
const IP_INITIALS = {};
for (const [letter, chars] of Object.entries({
  A: '阿凹奥艾', B: '白百宝崩博变边', C: '彩催初重', D: '代大弹刀盗第地电东',
  G: '灌光诡鬼', H: '海哈黑火', J: '假家剑金进九绝', K: '空',
  L: '蓝恋灵龙罗', M: '漫迷名明摩魔鸣', N: '哪逆女扭', O: '偶',
  P: '排霹', Q: '全', S: '赛三塞生神时世失守斯苏双', T: '天头',
  W: '王忘蔚未文无', X: '喜夏细新星邪雄', Y: '一阴英永游原燕异银',
  Z: '葬最咒',
})) {
  for (const ch of chars) IP_INITIALS[ch] = letter;
}

function ipSortInitial(name) {
  const s = String(name || '').trim();
  if (!s) return 'ZZ';
  if (/^\.hack/i.test(s)) return 'H';
  const ch = s.charAt(0);
  if (/^[\p{P}\p{S}\s]/u.test(ch)) return 'ZZ';
  if (/[0-9]/.test(ch)) return '0';
  if (/[a-z]/i.test(ch)) return ch.toUpperCase();
  return IP_INITIALS[ch] || 'ZZ';
}

function compareIpNames(a, b) {
  const ia = ipSortInitial(a);
  const ib = ipSortInitial(b);
  if (ia !== ib) return ia.localeCompare(ib);
  return String(a).localeCompare(String(b), 'zh-CN-u-co-pinyin', { numeric: true, sensitivity: 'base' });
}
const tagIndex = fs.existsSync(TAG_PATH)
  ? JSON.parse(fs.readFileSync(TAG_PATH, 'utf8'))
  : { tags: [], tag_count: 0 };
const tagKinds = {};
for (const t of tagIndex.tags || []) tagKinds[t.kind] = (tagKinds[t.kind] || 0) + 1;

function loadContributions() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONTRIB_PATH, 'utf8'));
    return {
      ipGroups: Array.isArray(raw.ipGroups) ? raw.ipGroups : [],
      characters: Array.isArray(raw.characters) ? raw.characters : [],
      cps: Array.isArray(raw.cps) ? raw.cps : [],
      history: Array.isArray(raw.history) ? raw.history : [],
    };
  } catch {
    return { ipGroups: [], characters: [], cps: [], history: [] };
  }
}
let contributions = READ_ONLY
  ? { ipGroups: [], characters: [], cps: [], history: [] }
  : loadContributions();

function allCharacters() {
  return [...(seedGraph.characters || []), ...(contributions.characters || [])];
}
function allCps() {
  return [...(seedGraph.cps || []), ...(contributions.cps || [])];
}

function normalize(s) {
  return String(s || '').normalize('NFKC').toLowerCase();
}

function resolveCover(raw) {
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  return 'https://imagecdn3.allcpp.cn/upload' + (raw.startsWith('/') ? raw : '/' + raw);
}

// ---------- lazy compact event loading (read-only deployment) ----------
const LITE_DIR = path.resolve(process.env.LITE_DIR || path.join(ROOT, 'datasets-lite'));
const liteMeta = JSON.parse(fs.readFileSync(path.join(LITE_DIR, 'meta.json'), 'utf8'));
const rawIpCounts = liteMeta.rawIpCounts;
const totalItems = Object.values(liteMeta.eventTotals).reduce((a, b) => a + b, 0);
const items = [];
const itemsById = new Map();
const eventCache = new Map();
const loadingEvents = new Map();
const MAX_CACHED_EVENTS = Math.max(1, Number(process.env.MAX_CACHED_EVENTS || 1));
const detailCache = new Map();
const MAX_CACHED_DETAILS = Math.max(1, Number(process.env.MAX_CACHED_DETAILS || 1));
let lastEventKey = null;
const eventMeta = DATASET_CONFIG.map(cfg => {
  let snapshotAt = null;
  const manifestFile = path.resolve(ROOT, 'datasets', cfg.key, 'manifest.json');
  if (fs.existsSync(manifestFile)) {
    try { snapshotAt = JSON.parse(fs.readFileSync(manifestFile, 'utf8')).retrieved_at || null; } catch {}
  }
  return { key: cfg.key, label: cfg.label, upcoming: !!cfg.upcoming, preliminary: !!cfg.preliminary, total: liteMeta.eventTotals[cfg.key] || 0, snapshotAt, days: cfg.days || [], dayLabels: new Map((cfg.days || []).map(d => [d.name, d.label])) };
});

async function eachGzLine(file, onLine) {
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  for await (const chunk of fs.createReadStream(file).pipe(zlib.createGunzip())) {
    buffer += decoder.write(chunk);
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line) onLine(line);
    }
  }
  buffer += decoder.end();
  if (buffer.trim()) onLine(buffer.trim());
}

async function loadEventItems(eventKey) {
  if (eventCache.has(eventKey)) {
    const value = eventCache.get(eventKey);
    eventCache.delete(eventKey); eventCache.set(eventKey, value);
    lastEventKey = eventKey;
    return value;
  }
  if (loadingEvents.has(eventKey)) return loadingEvents.get(eventKey);
  const promise = (async () => {
    while (eventCache.size >= MAX_CACHED_EVENTS) {
      const oldKey = eventCache.keys().next().value;
      for (const old of eventCache.get(oldKey) || []) itemsById.delete(old.id);
      eventCache.delete(oldKey);
    }
    const cfg = DATASET_CONFIG.find(x => x.key === eventKey);
    if (!cfg) return [];
    console.time('load ' + eventKey);
    const arr = [];
    await eachGzLine(path.join(LITE_DIR, 'records', eventKey + '.jsonl.gz'), line => {
      const it = JSON.parse(line);
      it.eventKey = cfg.key; it.eventLabel = cfg.label;
      arr.push(it); itemsById.set(it.id, it);
    });
    if (global.gc) global.gc();
    let idx = 0;
    await eachGzLine(path.join(LITE_DIR, 'search', eventKey + '.jsonl.gz'), line => {
      const pair = JSON.parse(line);
      const it = arr[idx++];
      if (it) it._text = pair[1] || '';
    });
    eventCache.set(eventKey, arr); lastEventKey = eventKey;
    if (process.env.MEM_LOG) console.log('memory before-gc', eventKey, JSON.stringify(process.memoryUsage()));
    if (global.gc) global.gc();
    console.timeEnd('load ' + eventKey);
    if (process.env.MEM_LOG) console.log('memory', eventKey, JSON.stringify(process.memoryUsage()));
    return arr;
  })();
  loadingEvents.set(eventKey, promise);
  try { return await promise; } finally { loadingEvents.delete(eventKey); }
}

function loadEventDetails(eventKey) {
  if (detailCache.has(eventKey)) {
    const value = detailCache.get(eventKey);
    detailCache.delete(eventKey); detailCache.set(eventKey, value);
    return value;
  }
  while (detailCache.size >= MAX_CACHED_DETAILS) {
    const oldest = detailCache.keys().next().value;
    detailCache.delete(oldest);
  }
  const map = new Map();
  const file = path.join(LITE_DIR, 'details', eventKey + '.jsonl.gz');
  if (fs.existsSync(file)) {
    const text = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const pair = JSON.parse(line);
      map.set(Number(pair[0]), pair[1] || '');
    }
  }
  detailCache.set(eventKey, map);
  if (global.gc) global.gc();
  if (process.env.MEM_LOG) console.log('memory details', eventKey, JSON.stringify(process.memoryUsage()));
  return map;
}
console.log(`lite metadata loaded: ${totalItems} exhibits across ${DATASET_CONFIG.length} events (lazy, max cached ${MAX_CACHED_EVENTS})`);

// ---------- graph indexes ----------
const typeAliases = new Map();
for (const [k, v] of Object.entries(seedGraph.typeAliases || {})) {
  typeAliases.set(normalize(k), v);
}
// Ensure every type literal present in the snapshot is selectable, even if a
// facet type was not separately listed in the seed graph.
for (const type of liteMeta.types || []) {
  const k = normalize(type);
  if (type && !typeAliases.has(k)) typeAliases.set(k, [type]);
}
const topics = new Map();
for (const [k, v] of Object.entries(seedGraph.topics || {})) {
  topics.set(normalize(k), v);
}
const ambiguous = new Map();
for (const [k, v] of Object.entries(seedGraph.ambiguous || {})) {
  ambiguous.set(normalize(k), v);
}

let groups = new Map(); // canonical -> {canonical, names:Set, displayNames:Map}
let aliasToGroup = new Map(); // normalized alias -> group object
let curatedGroups = new Map(); // canonical -> curated IP group
let seedCanonical = new Set();

// These names belong to non-IP graph types. Raw AllCPP themeAlias labels
// sometimes contain character/CP tags, so do not create fake IP nodes for them.
const nonIpEntityNames = new Set();
function refreshNonIpEntityNames() {
  nonIpEntityNames.clear();
  for (const c of allCharacters()) {
    for (const n of [c.name, ...(c.aliases || [])]) if (n) nonIpEntityNames.add(normalize(n));
  }
  for (const c of allCps()) {
    for (const n of [c.name, ...(c.aliases || [])]) if (n) nonIpEntityNames.add(normalize(n));
  }
  for (const t of seedGraph.themes || []) {
    for (const n of [t.name, ...(t.aliases || [])]) if (n) nonIpEntityNames.add(normalize(n));
    for (const c of [...(t.characters || []), ...(t.cps || [])]) {
      for (const n of [c.name, ...(c.aliases || [])]) if (n) nonIpEntityNames.add(normalize(n));
    }
  }
  for (const z of seedGraph.zones || []) {
    for (const n of [z.name, ...(z.aliases || [])]) if (n) nonIpEntityNames.add(normalize(n));
  }
  // Generic placeholders, user handles and punctuation are not IP entities.
  for (const n of seedGraph.nonIpLabels || []) if (n) nonIpEntityNames.add(normalize(n));
}
refreshNonIpEntityNames();

function addGroup(canonical, names) {
  if (!canonical) return null;
  let g = groups.get(canonical);
  if (!g) {
    g = { canonical, names: new Set(), displayNames: new Map() };
    groups.set(canonical, g);
  }
  for (const n of [canonical, ...(names || [])]) {
    const display = String(n || '').trim();
    const nn = normalize(display);
    if (!nn) continue;
    g.names.add(nn);
    if (!g.displayNames.has(nn)) g.displayNames.set(nn, display);
    if (!aliasToGroup.has(nn)) aliasToGroup.set(nn, g);
  }
  return g;
}

function rebuildGraphIndexes() {
  groups = new Map();
  aliasToGroup = new Map();
  curatedGroups = new Map();
  seedCanonical = new Set((seedGraph.ipGroups || []).map(g => g.canonical));

  // Seed groups first; user contributions are layered on top.
  for (const g of seedGraph.ipGroups || []) {
    const out = addGroup(g.canonical, g.names || []);
    if (out) {
      out.isSeed = true;
      curatedGroups.set(out.canonical, out);
    }
  }
  for (const c of contributions.ipGroups || []) {
    const out = addGroup(c.canonical, c.names || []);
    if (!out) continue;
    out.isUser = true;
    if (c.createdAt) out.userSince = c.createdAt;
    if (c.updatedAt) out.updatedAt = c.updatedAt;
    if (seedCanonical.has(out.canonical)) out.isSeed = true;
    curatedGroups.set(out.canonical, out);
  }

  // Give every raw IP label its own group if it isn't already an alias.
  for (const ip of Object.keys(rawIpCounts)) {
    const trimmed = String(ip || '').trim();
    if (!trimmed) continue;
    const key = normalize(trimmed);
    if (!aliasToGroup.has(key) && !nonIpEntityNames.has(key)) addGroup(trimmed, [trimmed]);
  }

  // A parent IP can expose smaller tag aliases. Those aliases stay narrow
  // when searched directly, while the parent canonical stays broad.
  for (const [canonical, tags] of Object.entries(seedGraph.ipSmallTags || {})) {
    const g = curatedGroups.get(canonical) || groups.get(canonical);
    if (g) g.smallTags = new Set((tags || []).map(normalize));
  }

  // Search names for an IP include its own aliases, descendant IPs, and the
  // characters/CPs attached to that family. That makes the parent query broad
  // while a specific small tag remains a direct keyword match.
  const childMap = new Map();
  for (const [child, parents] of Object.entries(seedGraph.ipParents || {})) {
    for (const parent of parents || []) {
      if (!childMap.has(parent)) childMap.set(parent, []);
      childMap.get(parent).push(child);
    }
  }
  const charsByIp = new Map();
  for (const c of allCharacters()) {
    if (!charsByIp.has(c.ip)) charsByIp.set(c.ip, []);
    charsByIp.get(c.ip).push(c);
  }
  const cpsByIp = new Map();
  for (const c of allCps()) {
    if (!cpsByIp.has(c.ip)) cpsByIp.set(c.ip, []);
    cpsByIp.get(c.ip).push(c);
  }
  for (const g of groups.values()) {
    const names = new Set();
    const stack = [g.canonical];
    const visited = new Set();
    while (stack.length) {
      const current = stack.pop();
      if (visited.has(current)) continue;
      visited.add(current);
      const curGroup = groups.get(current);
      if (curGroup) for (const n of curGroup.names) names.add(n);
      for (const c of charsByIp.get(current) || []) {
        for (const n of [c.name, ...(c.aliases || [])]) {
          if (n) names.add(normalize(n));
        }
      }
      for (const c of cpsByIp.get(current) || []) {
        for (const n of [c.name, ...(c.aliases || [])]) {
          if (n) names.add(normalize(n));
        }
      }
      for (const child of childMap.get(current) || []) stack.push(child);
    }
    g.searchNames = names;
  }
}

rebuildGraphIndexes();

function cleanEntityName(value, maxLen = 80) {
  if (value == null) return '';
  const s = String(value)
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || s.length > maxLen || /[<>]/.test(s)) return '';
  return s;
}

function splitAliases(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  return value.split(/[\n,，、]/).map(s => s.trim()).filter(Boolean);
}

function isReservedToken(norm) {
  return typeAliases.has(norm) || topics.has(norm) || ambiguous.has(norm);
}

function saveContributions() {
  const tmp = CONTRIB_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(contributions, null, 2), 'utf8');
  fs.renameSync(tmp, CONTRIB_PATH);
}

function addContributionGroup(canonical, aliases, now) {
  let entry = contributions.ipGroups.find(g => g.canonical === canonical);
  if (!entry) {
    entry = { canonical, names: [], createdAt: now };
    contributions.ipGroups.push(entry);
  }
  for (const alias of aliases) {
    if (!entry.names.includes(alias)) entry.names.push(alias);
  }
  entry.updatedAt = now;
}

function pushContributionHistory(entry) {
  contributions.history.push(entry);
  if (contributions.history.length > 1000) {
    contributions.history = contributions.history.slice(-1000);
  }
}

function validateAlias(alias, canonical, targetGroup) {
  const norm = normalize(alias);
  if (!alias) return { status: 400, error: '别名不能为空' };
  if (norm === normalize(canonical)) return { status: 400, error: '别名不能和 IP 名称相同' };
  if (isReservedToken(norm)) return { status: 400, error: '该词已被品类或歧义标签占用，不能作为 IP 别名' };
  if (nonIpEntityNames.has(norm)) return { status: 400, error: '该词属于角色、CP 或其他保留标签，不能作为 IP 别名' };
  const owner = aliasToGroup.get(norm);
  if (owner && owner.canonical !== canonical) {
    return { status: 409, error: `该别名已属于 IP「${owner.canonical}」` };
  }
  if (targetGroup && targetGroup.names.has(norm)) {
    return { status: 409, error: '该别名已经存在' };
  }
  return null;
}

function nodePayload(group, counts) {
  const aliases = [...group.names]
    .filter(n => n !== normalize(group.canonical))
    .map(n => group.displayNames.get(n) || n);
  return {
    canonical: group.canonical,
    aliases,
    count: counts?.get(group.canonical) || 0,
    isSeed: !!group.isSeed,
    isUser: !!group.isUser,
    updatedAt: group.updatedAt || group.userSince || null,
    parents: (seedGraph.ipParents || {})[group.canonical] || [],
  };
}

function countGroups() {
  const counts = new Map();
  for (const [rawIp, n] of Object.entries(rawIpCounts)) {
    const ip = normalize(rawIp);
    if (!ip) continue;
    const g = aliasToGroup.get(ip);
    if (!g) continue;
    counts.set(g.canonical, (counts.get(g.canonical) || 0) + n);
  }
  return counts;
}

function getGraphData() {
  const counts = countGroups();
  const characters = allCharacters();
  const cps = allCps();
  const themes = seedGraph.themes || [];
  const zones = seedGraph.zones || [];
  const streets = seedGraph.streets || [];
  const ipThemes = seedGraph.ipThemes || [];

  const charsByIp = new Map();
  for (const c of characters) {
    if (!charsByIp.has(c.ip)) charsByIp.set(c.ip, []);
    charsByIp.get(c.ip).push({ name: c.name, aliases: c.aliases || [] });
  }
  const cpsByIp = new Map();
  for (const c of cps) {
    if (!cpsByIp.has(c.ip)) cpsByIp.set(c.ip, []);
    cpsByIp.get(c.ip).push({ name: c.name, members: c.members || [], aliases: c.aliases || [] });
  }
  const themesByIp = new Map();
  for (const row of ipThemes) {
    if (!themesByIp.has(row.ip)) themesByIp.set(row.ip, []);
    for (const theme of row.themes || []) themesByIp.get(row.ip).push(theme);
  }

  const nodes = [...curatedGroups.values()]
    .map(g => {
      const node = nodePayload(g, counts);
      node.characters = charsByIp.get(g.canonical) || [];
      node.cps = cpsByIp.get(g.canonical) || [];
      node.themes = themesByIp.get(g.canonical) || [];
      return node;
    })
    .sort((a, b) => compareIpNames(a.canonical, b.canonical));

  const uncurated = [...groups.values()]
    .filter(g => !curatedGroups.has(g.canonical))
    .map(g => ({ canonical: g.canonical, count: counts.get(g.canonical) || 0 }))
    .filter(x => x.count > 0)
    .sort((a, b) => (b.count - a.count) || String(a.canonical).localeCompare(String(b.canonical), 'zh-CN'));

  const themeOut = themes.map(t => ({
    name: t.name,
    aliases: t.aliases || [],
    characters: t.characters || [],
    cps: t.cps || [],
    ips: ipThemes.filter(row => (row.themes || []).includes(t.name)).map(row => row.ip),
    zones: zones.filter(z => z.theme === t.name).map(z => ({
      name: z.name, event: z.event || '', aliases: z.aliases || [],
    })),
  }));

  const streetKinds = {};
  for (const s of streets) streetKinds[s.target_type] = (streetKinds[s.target_type] || 0) + 1;
  return {
    nodes,
    hot: uncurated,
    readOnly: READ_ONLY,
    themes: themeOut,
    zones,
    streets,
    stats: {
      nodes: nodes.length,
      aliases: nodes.reduce((n, x) => n + x.aliases.length, 0),
      totalUncurated: uncurated.length,
      characters: characters.length,
      cps: cps.length,
      themes: themes.length,
      zones: zones.length,
      streets: streets.length,
      streetKinds,
      tags: tagIndex.tags?.length || 0,
      tagKinds,
    },
  };
}

function addGraphIp(payload) {
  const canonical = cleanEntityName(payload?.canonical, 80);
  if (!canonical) return { status: 400, error: 'IP 名称不能为空，且不能包含 < >' };
  const normCanonical = normalize(canonical);
  if (isReservedToken(normCanonical)) {
    return { status: 400, error: '该词已被品类或歧义标签占用，不能作为 IP' };
  }
  if (nonIpEntityNames.has(normCanonical)) {
    return { status: 400, error: '该词属于角色、CP 或其他保留标签，不能作为 IP' };
  }
  const canonicalOwner = aliasToGroup.get(normCanonical);
  if (canonicalOwner && canonicalOwner.canonical !== canonical) {
    return { status: 409, error: `该名称已属于 IP「${canonicalOwner.canonical}」` };
  }
  if (curatedGroups.has(canonical)) {
    return { status: 409, error: '这个 IP 已经在图谱中，请直接添加别名' };
  }
  const targetGroup = groups.get(canonical) || null;

  const aliases = [];
  const seen = new Set();
  for (const raw of splitAliases(payload?.aliases)) {
    const alias = cleanEntityName(raw, 120);
    if (!alias) return { status: 400, error: '别名过长或包含非法字符' };
    const norm = normalize(alias);
    if (seen.has(norm)) continue;
    const problem = validateAlias(alias, canonical, targetGroup);
    if (problem) return problem;
    seen.add(norm);
    aliases.push(alias);
  }

  const now = new Date().toISOString();
  const undoId = randomUUID();
  addContributionGroup(canonical, aliases, now);
  pushContributionHistory({
    id: undoId, type: 'ip', canonical, aliases, at: now,
  });
  saveContributions();
  rebuildGraphIndexes();
  const counts = countGroups();
  const group = curatedGroups.get(canonical);
  return { status: 200, data: { node: group ? nodePayload(group, counts) : null, undoId } };
}

function addGraphAlias(payload) {
  const canonical = cleanEntityName(payload?.canonical, 80);
  const alias = cleanEntityName(payload?.alias, 120);
  if (!canonical) return { status: 400, error: 'IP 名称不能为空' };
  if (!alias) return { status: 400, error: '别名不能为空，且不能包含 < >' };
  const target = curatedGroups.get(canonical);
  if (!target) return { status: 404, error: '没有找到这个 IP' };
  const problem = validateAlias(alias, canonical, target);
  if (problem) return problem;

  const now = new Date().toISOString();
  addContributionGroup(canonical, [alias], now);
  pushContributionHistory({ type: 'alias', canonical, alias, at: now });
  saveContributions();
  rebuildGraphIndexes();
  const counts = countGroups();
  const group = curatedGroups.get(canonical);
  return { status: 200, data: { node: group ? nodePayload(group, counts) : null } };
}

function parseAddLines(value, maxLen = 120) {
  const raw = Array.isArray(value) ? value : String(value || '').split(/\r?\n/);
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const text = String(item || '').trim();
    if (!text) continue;
    const clean = cleanEntityName(text, maxLen);
    if (!clean) return { error: `「${text.slice(0, 30)}」过长或包含非法字符` };
    const norm = normalize(clean);
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(clean);
  }
  return { items: out };
}

// One atomic “添加” action: any combination of names (aliases), characters
// and CPs for an existing IP. A returned undoId can roll the whole action back.
function addGraphEntries(payload) {
  const canonical = cleanEntityName(payload?.canonical, 80);
  if (!canonical) return { status: 400, error: 'IP 名称不能为空' };
  const target = curatedGroups.get(canonical);
  if (!target) return { status: 404, error: '没有找到这个 IP' };

  const parsedNames = parseAddLines(payload?.names);
  const parsedChars = parseAddLines(payload?.characters);
  const parsedCps = parseAddLines(payload?.cps);
  if (parsedNames.error) return { status: 400, error: `名字/别名：${parsedNames.error}` };
  if (parsedChars.error) return { status: 400, error: `角色：${parsedChars.error}` };
  if (parsedCps.error) return { status: 400, error: `CP：${parsedCps.error}` };
  const names = parsedNames.items || [];
  const characters = parsedChars.items || [];
  const cps = parsedCps.items || [];
  if (!names.length && !characters.length && !cps.length) {
    return { status: 400, error: '请至少填写一个名字、角色或 CP' };
  }

  const claimed = new Set();
  for (const name of names) {
    const problem = validateAlias(name, canonical, target);
    if (problem) return problem;
    const norm = normalize(name);
    if (claimed.has(norm)) return { status: 409, error: `「${name}」在本轮添加中重复` };
    claimed.add(norm);
  }
  for (const name of characters) {
    const norm = normalize(name);
    if (isReservedToken(norm) || aliasToGroup.has(norm) || nonIpEntityNames.has(norm) || claimed.has(norm)) {
      return { status: 409, error: `「${name}」已被 IP、角色、CP 或保留标签占用，不能添加为角色` };
    }
    claimed.add(norm);
  }
  for (const name of cps) {
    const norm = normalize(name);
    if (isReservedToken(norm) || aliasToGroup.has(norm) || nonIpEntityNames.has(norm) || claimed.has(norm)) {
      return { status: 409, error: `「${name}」已被 IP、角色、CP 或保留标签占用，不能添加为 CP` };
    }
    claimed.add(norm);
  }

  const now = new Date().toISOString();
  const undoId = randomUUID();
  if (names.length) addContributionGroup(canonical, names, now);
  for (const name of characters) {
    contributions.characters.push({ name, ip: canonical, aliases: [], contributionId: undoId });
  }
  for (const name of cps) {
    contributions.cps.push({ name, ip: canonical, members: [], aliases: [], contributionId: undoId });
  }
  pushContributionHistory({
    id: undoId, type: 'add', canonical, names, characters, cps, at: now,
  });
  refreshNonIpEntityNames();
  saveContributions();
  rebuildGraphIndexes();
  const counts = countGroups();
  const group = curatedGroups.get(canonical);
  return {
    status: 200,
    data: {
      node: group ? nodePayload(group, counts) : null,
      undoId,
      added: { names, characters, cps },
    },
  };
}

function undoGraphContribution(payload) {
  const id = String(payload?.id || '').trim();
  if (!id) return { status: 400, error: '缺少要撤销的添加编号' };
  const history = contributions.history || [];
  const entry = history.find(x => x.id === id);
  if (!entry) return { status: 404, error: '这条添加已经撤销，或不存在' };
  const canonical = entry.canonical || '';

  if (entry.type === 'ip') {
    contributions.ipGroups = (contributions.ipGroups || []).filter(g => g.canonical !== canonical);
    contributions.characters = (contributions.characters || []).filter(c => c.ip !== canonical);
    contributions.cps = (contributions.cps || []).filter(c => c.ip !== canonical);
    contributions.history = history.filter(h => h.canonical !== canonical);
  } else if (entry.type === 'add') {
    for (const alias of entry.names || []) {
      const group = (contributions.ipGroups || []).find(g => g.canonical === canonical);
      if (!group) continue;
      group.names = (group.names || []).filter(n => n !== alias);
      if (!group.names.length) {
        contributions.ipGroups = contributions.ipGroups.filter(g => g !== group);
      }
    }
    contributions.characters = (contributions.characters || []).filter(c => c.contributionId !== id);
    contributions.cps = (contributions.cps || []).filter(c => c.contributionId !== id);
    contributions.history = history.filter(h => h.id !== id);
  } else {
    return { status: 400, error: '这条记录不是可由面板撤销的添加' };
  }
  refreshNonIpEntityNames();
  saveContributions();
  rebuildGraphIndexes();
  return { status: 200, data: { undone: true, canonical, type: entry.type } };
}

function parseQuery(raw) {
  const tokens = normalize(raw).trim().split(/\s+/).filter(Boolean)
    .map(t => t.replace(/^[「『“"'（(【\[]+|[」』”"'）)】\]]+$/g, ''))
    .filter(Boolean);
  const types = new Set();
  const ipGroups = new Set();
  const keywords = [];
  const expansions = [];
  const notices = [];
  const suggestions = [];
  const seen = new Set();

  let i = 0;
  while (i < tokens.length) {
    // Match the longest contiguous known IP alias, so names like
    // "Blue Lock" and "Final Fantasy XIV" work as one query token.
    let phraseMatch = null;
    for (let j = tokens.length - 1; j > i; j--) {
      const phrase = tokens.slice(i, j + 1).join(' ');
      const group = aliasToGroup.get(phrase);
      if (group) {
        phraseMatch = { group, end: j, from: phrase };
        break;
      }
    }
    if (phraseMatch) {
      const phraseNorm = normalize(phraseMatch.from);
      if (phraseMatch.group.smallTags?.has(phraseNorm)) {
        if (!seen.has(phraseNorm)) {
          seen.add(phraseNorm);
          keywords.push(phraseMatch.from);
          expansions.push({ kind: '标签', from: phraseMatch.from, to: phraseMatch.from });
        }
      } else if (!ipGroups.has(phraseMatch.group)) {
        ipGroups.add(phraseMatch.group);
        expansions.push({ kind: 'IP', from: phraseMatch.from, to: phraseMatch.group.canonical });
      }
      i = phraseMatch.end + 1;
      continue;
    }

    const token = tokens[i];
    i += 1;
    if (!token || seen.has(token)) continue;
    seen.add(token);

    if (typeAliases.has(token)) {
      for (const t of typeAliases.get(token)) types.add(t);
      expansions.push({ kind: '品类', from: token, to: typeAliases.get(token).join(' / ') });
      continue;
    }
    if (topics.has(token)) {
      const topic = topics.get(token);
      keywords.push(topic.value);
      expansions.push({ kind: '题材', from: token, to: topic.value });
      if (topic.notice) notices.push(topic.notice);
      continue;
    }
    if (ambiguous.has(token)) {
      keywords.push(token);
      suggestions.push(...ambiguous.get(token));
      continue;
    }
    if (aliasToGroup.has(token)) {
      const g = aliasToGroup.get(token);
      if (g.smallTags?.has(token)) {
        keywords.push(token);
        expansions.push({ kind: '标签', from: token, to: token });
      } else if (!ipGroups.has(g)) {
        ipGroups.add(g);
        expansions.push({ kind: 'IP', from: token, to: g.canonical });
      }
      continue;
    }
    // Price filters are not part of the current public snapshot fields. Ignore
    // explicit price-only tokens instead of turning the whole query into 0 hits.
    if (/^\d+(?:\.\d+)?(?:元|块|米)?(?:内|以内|以下)$/.test(token) ||
        /^(?:预算|价格|价位)\d+(?:\.\d+)?(?:元|块|米)?(?:内|以内|以下)?$/.test(token) ||
        /^[¥￥]\d+(?:\.\d+)?(?:内|以内|以下)?$/.test(token)) {
      notices.push(`价格条件“${token}”暂未支持，已忽略（当前快照未包含价格字段）。`);
      continue;
    }
    keywords.push(token);
  }
  return { types, ipGroups, keywords, expansions, notices, suggestions };
}

function parseExactQuery(rawQuery) {
  const text = normalize(rawQuery).trim();
  return {
    types: new Set(),
    ipGroups: new Set(),
    keywords: text ? [text] : [],
    expansions: text ? [{ kind: '精确', from: text, to: text }] : [],
    notices: [],
    suggestions: [],
  };
}

function itemMatches(it, parsed, day) {
  if (day && day !== 'all' && !(it.days || []).includes(day)) return false;
  if (parsed.types.size && !parsed.types.has(it.type)) return false;
  for (const g of parsed.ipGroups) {
    let ok = false;
    const names = g.searchNames || g.names;
    for (const name of names) {
      if (it._text.includes(name)) { ok = true; break; }
    }
    if (!ok) return false;
  }
  for (const kw of parsed.keywords) {
    if (!it._text.includes(kw)) return false;
  }
  return true;
}

function publicItem(it) {
  return {
    id: it.id, name: it.name, ip: it.ip, tags: it.tags, type: it.type,
    sell_status: it.sell_status, days: it.days, events: it.events,
    circle: it.circle, circle_id: it.circle_id || null, circle_logo: it.circle_logo || '',
    authors: it.authors,
    author_details: (it.author_details || []).map(a => ({
      id: a.id, name: a.name, faceUrl: a.faceUrl
    })),
    hot_count: it.hot_count, coverUrl: it.coverUrl, sourceUrl: it.sourceUrl
  };
}

async function runSearch(rawQuery, eventKey, day, page, pageSize, exact = false) {
  const parsed = exact ? parseExactQuery(rawQuery) : parseQuery(rawQuery);
  const event = eventMeta.find(e => e.key === eventKey);
  const eventItems = await loadEventItems(eventKey);
  const matched = [];
  for (const it of eventItems) {
    if (itemMatches(it, parsed, day)) matched.push(it);
  }
  matched.sort((a, b) => (b.hot_count - a.hot_count) || (a.id - b.id));

  const typeCounts = new Map();
  const ipCounts = new Map();
  for (const it of matched) {
    typeCounts.set(it.type || '未知', (typeCounts.get(it.type || '未知') || 0) + 1);
    const ip = it.ip || '未标注';
    ipCounts.set(ip, (ipCounts.get(ip) || 0) + 1);
  }
  const total = matched.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = Math.max(0, (page - 1) * pageSize);
  const pageItems = matched.slice(start, start + pageSize).map(publicItem);
  return {
    total,
    page,
    pageSize,
    totalPages,
    event: eventKey,
    eventLabel: event?.label || eventKey,
    upcoming: !!event?.upcoming,
    preliminary: !!event?.preliminary,
    day,
    dayLabel: day === 'all' ? '全部展品' : (event?.dayLabels?.get(day) || day),
    parsed: {
      ip: [...parsed.ipGroups].map(g => g.canonical),
      types: [...parsed.types],
      keywords: [...parsed.keywords],
      expansions: parsed.expansions,
      notice: [...new Set(parsed.notices)],
      suggestions: parsed.suggestions,
      rawQuery,
    },
    facets: {
      types: [...typeCounts.entries()].sort((a, b) => b[1] - a[1]),
      ips: [...ipCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14),
    },
    items: pageItems,
  };
}

// ---------- intro enrichment (lazy, cached) ----------
const introCache = new Map();

async function fetchIntro(id) {
  if (introCache.has(id)) return introCache.get(id);
  const url = `https://www.allcpp.cn/allcpp/djs/detail.do?doujinshiID=${encodeURIComponent(id)}`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Accept': 'application/json, text/plain, */*',
        'errorWrap': 'json',
        'Referer': 'https://www.allcpp.cn/'
      },
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const intro = (data?.result?.intro || '').replace(/\r/g, '').trim();
    if (introCache.size >= 5000) introCache.delete(introCache.keys().next().value);
    introCache.set(id, intro);
    return intro;
  } catch (err) {
    // do not cache transient failures
    return null;
  }
}

async function fetchIntros(ids) {
  const out = {};
  const wanted = new Set(ids.map(Number));
  const detailFile = lastEventKey ? path.join(LITE_DIR, 'details', lastEventKey + '.jsonl.gz') : null;
  if (detailFile && fs.existsSync(detailFile)) {
    await eachGzLine(detailFile, line => {
      const pair = JSON.parse(line);
      const id = Number(pair[0]);
      if (wanted.has(id)) out[id] = pair[1] || '';
    });
  }
  const queue = [...ids];
  // IDs found in the active event's external detail shard need no network call.
  const missing = queue.filter(id => !Object.prototype.hasOwnProperty.call(out, Number(id)));
  const workers = [];
  for (let i = 0; i < Math.min(6, missing.length); i++) {
    workers.push((async () => {
      while (missing.length) {
        const id = missing.shift();
        out[Number(id)] = await fetchIntro(id);
      }
    })());
  }
  await Promise.all(workers);
  return out;
}

// ---------- CSV export (all matches, not just a page) ----------
function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

async function buildCsv(rawQuery, eventKey, day, exact = false) {
  const parsed = exact ? parseExactQuery(rawQuery) : parseQuery(rawQuery);
  const eventItems = await loadEventItems(eventKey);
  const matched = [];
  for (const it of eventItems) if (itemMatches(it, parsed, day)) matched.push(it);
  matched.sort((a, b) => (b.hot_count - a.hot_count) || (a.id - b.id));
  const header = ['漫展', '展品ID', '名称', '原作', '标签', '展品简介', '类型', '状态', '场次', '社团', '作者',
                  '摊位', '热度', '封面', '原页链接', '检索词', '检索解释'];
  const exp = parsed.expansions.map(e => `${e.from}→${e.to}`).join('；');
  const rows = [header];
  for (const it of matched) {
    rows.push([
      it.eventLabel, it.id, it.name, it.ip, (it.tags || []).join('|'), it.intro || '', it.type, it.sell_status,
      (it.days || []).join('|'), it.circle, (it.authors || []).join('|'),
      (it.events || []).map(e => e.position || e.position_name || '').filter(Boolean).join('|'),
      it.hot_count, resolveCover(it.cover), `https://www.allcpp.cn/d/${it.id}.do`,
      rawQuery, exp
    ]);
  }
  return '\uFEFF' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
}

// ---------- HTTP ----------
function sendJson(res, code, obj) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': b.length,
    'Cache-Control': 'no-store'
  });
  res.end(b);
}

function readJsonBody(req, limit = 32 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(res, file) {
  const abs = path.resolve(PUBLIC_DIR, file);
  if (!abs.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403); res.end('forbidden'); return;
  }
  const ext = path.extname(abs).toLowerCase();
  const type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream';
  fs.readFile(abs, (err, buf) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, items: totalItems, events: eventMeta.length, cachedEvents: eventCache.size });
    }
    if (url.pathname === '/api/meta') {
      return sendJson(res, 200, {
        total: totalItems,
        events: eventMeta.map(e => ({
          key: e.key,
          label: e.label,
          upcoming: !!e.upcoming,
          preliminary: !!e.preliminary,
          total: e.total,
          snapshotAt: e.snapshotAt,
          days: e.days,
        })),
        note: 'AllCPP 公开展品快照；搜索基于所选漫展的全量快照，不截断结果集。'
      });
    }
    if (url.pathname === '/api/graph' && req.method === 'GET') {
      return sendJson(res, 200, getGraphData());
    }
    if (READ_ONLY && url.pathname.startsWith('/api/graph/') && req.method !== 'GET') {
      return sendJson(res, 403, { error: '公开只读版本，不开放图谱编辑' });
    }
    if (url.pathname === '/api/tags' && req.method === 'GET') {
      const q = normalize(url.searchParams.get('q') || '');
      const kind = url.searchParams.get('kind') || '';
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 50)));
      const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
      const matched = (tagIndex.tags || []).filter(t =>
        (!q || normalize(t.name).includes(q)) && (!kind || t.kind === kind)
      );
      return sendJson(res, 200, {
        total: matched.length,
        limit,
        offset,
        kinds: tagKinds,
        tags: matched.slice(offset, offset + limit),
      });
    }
    if (url.pathname === '/api/graph/ip' && req.method === 'POST') {
      let body;
      try { body = await readJsonBody(req); }
      catch { return sendJson(res, 400, { error: '请求格式错误' }); }
      const result = addGraphIp(body);
      return sendJson(res, result.status, result.status === 200 ? result.data : { error: result.error });
    }
    if (url.pathname === '/api/graph/alias' && req.method === 'POST') {
      let body;
      try { body = await readJsonBody(req); }
      catch { return sendJson(res, 400, { error: '请求格式错误' }); }
      const result = addGraphAlias(body);
      return sendJson(res, result.status, result.status === 200 ? result.data : { error: result.error });
    }
    if (url.pathname === '/api/graph/add' && req.method === 'POST') {
      let body;
      try { body = await readJsonBody(req); }
      catch { return sendJson(res, 400, { error: '请求格式错误' }); }
      const result = addGraphEntries(body);
      return sendJson(res, result.status, result.status === 200 ? result.data : { error: result.error });
    }
    if (url.pathname === '/api/graph/undo' && req.method === 'POST') {
      let body;
      try { body = await readJsonBody(req); }
      catch { return sendJson(res, 400, { error: '请求格式错误' }); }
      const result = undoGraphContribution(body);
      return sendJson(res, result.status, result.status === 200 ? result.data : { error: result.error });
    }
    if (url.pathname === '/api/search') {
      const q = url.searchParams.get('q') || '';
      const eventKey = url.searchParams.get('event') || 'cp32';
      const day = url.searchParams.get('day') || 'all';
      const page = Math.max(1, Number(url.searchParams.get('page') || 1));
      const pageSize = Math.min(48, Math.max(1, Number(url.searchParams.get('pageSize') || 12)));
      const exact = url.searchParams.get('exact') === '1';
      if (!eventMeta.some(e => e.key === eventKey)) {
        return sendJson(res, 400, { error: 'unknown event' });
      }
      return sendJson(res, 200, await runSearch(q, eventKey, day, page, pageSize, exact));
    }
    if (url.pathname === '/api/export') {
      const q = url.searchParams.get('q') || '';
      const eventKey = url.searchParams.get('event') || 'cp32';
      const day = url.searchParams.get('day') || 'all';
      const exact = url.searchParams.get('exact') === '1';
      if (!eventMeta.some(e => e.key === eventKey)) {
        return sendJson(res, 400, { error: 'unknown event' });
      }
      const body = Buffer.from(await buildCsv(q, eventKey, day, exact), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Length': body.length,
        'Content-Disposition': `attachment; filename="${eventKey}_search_export.csv"`,
        'Cache-Control': 'no-store'
      });
      return res.end(body);
    }
    if (url.pathname === '/api/details') {
      const ids = (url.searchParams.get('ids') || '').split(',').map(s => Number(s)).filter(Boolean).slice(0, 48);
      const intros = await fetchIntros(ids);
      return sendJson(res, 200, { intros });
    }

    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!file.includes('..')) return serveStatic(res, file);
    res.writeHead(404); res.end('not found');
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: 'internal error', detail: String(err?.message || err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`CPP EXHIBIT SEARCH listening on http://${HOST}:${PORT}`);
  console.log(`datasets: ${totalItems} items across ${eventMeta.length} events (lazy cache ${eventCache.size})`);
});

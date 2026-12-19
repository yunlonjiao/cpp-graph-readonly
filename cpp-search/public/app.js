const $ = (sel, root = document) => root.querySelector(sel);
const fmt = new Intl.NumberFormat('zh-CN');
const PAGE_SIZE = 12;

const dom = {
  form: $('#searchForm'),
  input: $('#searchInput'),
  eventSelect: $('#eventSelect'),
  eventTrigger: $('#eventTrigger'),
  eventSelection: $('#eventSelection'),
  eventMenu: $('#eventMenu'),
  searchBtn: $('#searchBtn'),
  clearInput: $('#clearInput'),
  resultTitle: $('#resultTitle'),
  countPill: $('#countPill'),
  exportBtn: $('#exportBtn'),
  facets: $('#facets'),
  cards: $('#cards'),
  empty: $('#empty'),
  emptyTitle: $('.empty-title'),
  emptySub: $('.empty-sub'),
  loadMoreWrap: $('#loadMoreWrap'),
  loadMoreBtn: $('#loadMoreBtn'),
  prefetchHint: $('#prefetchHint'),
  errorBox: $('#errorBox'),
  eyebrow: $('.eyebrow'),
  topStatusText: $('#topStatusText'),
  panelWatermark: $('#panelWatermark'),
  panelKicker: $('#panelKicker'),
  footerSnapshot: $('#footerSnapshot'),
};

const state = {
  seq: 0,
  q: '',
  event: 'cp32',
  eventLabel: 'CP32',
  eventUpcoming: false,
  eventPreliminary: false,
  day: 'all',
  dayLabel: '全部展品',
  page: 1,
  pageSize: PAGE_SIZE,
  total: 0,
  totalPages: 1,
  items: [],
  parsed: null,
  facets: null,
  cache: new Map(),
  pending: new Map(),
  intros: new Map(),
  loading: false,
  loadingMore: false,
  abort: null,
  meta: null,
};

function buildCover(it) {
  const wrap = document.createElement('div');
  wrap.className = 'card-cover';

  const fallback = document.createElement('div');
  fallback.className = 'cover-fallback';
  fallback.textContent = '展';
  wrap.appendChild(fallback);

  if (it.coverUrl) {
    const img = document.createElement('img');
    img.src = it.coverUrl;
    img.alt = it.name || '展品封面';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => {
      img.classList.add('broken');
    });
    wrap.appendChild(img);
  }

  if (it.type) {
    const badge = document.createElement('span');
    badge.className = 'cover-badge type';
    badge.textContent = it.type;
    wrap.appendChild(badge);
  }
  if (it.sell_status) {
    const badge = document.createElement('span');
    badge.className = 'cover-badge status';
    badge.textContent = it.sell_status;
    wrap.appendChild(badge);
  }
  return wrap;
}

function shortAuthors(authors) {
  const list = authors || [];
  if (!list.length) return '';
  if (list.length <= 3) return list.join(' / ');
  return list.slice(0, 3).join(' / ') + ` 等 ${list.length} 位`;
}

function buildBooth(it) {
  const positions = [];
  for (const ev of it.events || []) {
    const value = (ev.position || ev.position_name || '').trim();
    if (value) positions.push({ value, event: ev.event_name || '' });
  }
  if (!positions.length) return null;
  const row = document.createElement('div');
  row.className = 'card-booth';
  row.title = positions.map(p => [p.event, p.value].filter(Boolean).join(' ')).join(' · ');
  const pin = document.createElement('span');
  pin.className = 'booth-pin';
  pin.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11Z"></path><circle cx="12" cy="10" r="2.4"></circle></svg>';
  const label = document.createElement('span');
  label.className = 'booth-label';
  label.textContent = '摊位';
  const value = document.createElement('span');
  value.className = 'booth-value';
  value.textContent = positions.slice(0, 2).map(p => p.value).join(' / ') +
    (positions.length > 2 ? ` +${positions.length - 2}` : '');
  row.appendChild(pin);
  row.appendChild(label);
  row.appendChild(value);
  return row;
}

function buildAuthorAvatar(author) {
  const wrap = document.createElement(author.id ? 'a' : 'span');
  wrap.className = 'author-avatar';
  if (author.id) {
    wrap.href = `https://www.allcpp.cn/u/${author.id}.do`;
    wrap.target = '_blank';
    wrap.rel = 'noopener noreferrer';
    wrap.title = `作者：${author.name || ''}`;
  }
  const initial = (author.name || '?').slice(0, 1);
  if (author.faceUrl) {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.alt = author.name || '';
    img.src = author.faceUrl;
    img.addEventListener('error', () => {
      wrap.classList.add('fallback');
      img.remove();
      wrap.textContent = initial;
    });
    wrap.appendChild(img);
  } else {
    wrap.classList.add('fallback');
    wrap.textContent = initial;
  }
  return wrap;
}

function buildAuthorStrip(it) {
  const details = (it.author_details && it.author_details.length)
    ? it.author_details
    : (it.authors || []).map(name => ({ name, faceUrl: '', description: '' }));
  if (!details.length) return null;

  const strip = document.createElement('div');
  strip.className = 'author-strip';

  const faces = document.createElement('div');
  faces.className = 'author-faces';
  const visibleAuthors = details.slice(0, 3);
  for (const author of visibleAuthors) faces.appendChild(buildAuthorAvatar(author));
  if (details.length > visibleAuthors.length) {
    const more = document.createElement('span');
    more.className = 'author-avatar fallback more';
    more.textContent = `+${details.length - visibleAuthors.length}`;
    faces.appendChild(more);
  }
  strip.appendChild(faces);

  const text = document.createElement('div');
  text.className = 'author-text';
  const names = details.map(a => a.name).filter(Boolean);
  const name = document.createElement('div');
  name.className = 'author-names';
  name.textContent = names.length > 3
    ? names.slice(0, 3).join(' / ') + ` 等 ${names.length} 位`
    : names.join(' / ');
  text.appendChild(name);
  strip.appendChild(text);
  return strip;
}

function buildCard(it) {
  const card = document.createElement('article');
  card.className = 'card';
  card.dataset.itemId = it.id;

  card.appendChild(buildCover(it));

  const body = document.createElement('div');
  body.className = 'card-body';

  const title = document.createElement('h3');
  title.className = 'card-title';
  const titleLink = document.createElement('a');
  titleLink.href = it.sourceUrl || `https://www.allcpp.cn/d/${it.id}.do`;
  titleLink.target = '_blank';
  titleLink.rel = 'noopener noreferrer';
  titleLink.textContent = it.name || '未命名展品';
  title.appendChild(titleLink);
  body.appendChild(title);

  const booth = buildBooth(it);
  if (booth) body.appendChild(booth);

  const introWrap = document.createElement('div');
  introWrap.className = 'intro-wrap';
  const intro = document.createElement('p');
  intro.className = 'intro-text loading';
  intro.dataset.introId = it.id;
  intro.textContent = '简介加载中…';
  introWrap.appendChild(intro);
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'intro-toggle hidden';
  toggle.dataset.toggleIntro = it.id;
  toggle.textContent = '展开';
  toggle.addEventListener('click', () => {
    const expanded = intro.classList.toggle('expanded');
    toggle.textContent = expanded ? '收起' : '展开';
  });
  introWrap.appendChild(toggle);
  body.appendChild(introWrap);

  const tags = document.createElement('div');
  tags.className = 'card-tags';
  const allTags = it.tags || [];
  const visible = allTags.slice(0, 4);
  for (const tag of visible) {
    const el = document.createElement('span');
    el.className = 'card-tag';
    el.textContent = tag;
    tags.appendChild(el);
  }
  if (allTags.length > visible.length) {
    const more = document.createElement('span');
    more.className = 'card-tag more';
    more.textContent = `+${allTags.length - visible.length}`;
    tags.appendChild(more);
  }
  body.appendChild(tags);

  const authorStrip = buildAuthorStrip(it);
  if (authorStrip) body.appendChild(authorStrip);

  const div = document.createElement('div');
  div.className = 'card-divider';
  body.appendChild(div);

  const foot = document.createElement('div');
  foot.className = 'card-foot';
  const circle = document.createElement('div');
  circle.className = 'circle';
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  const circleName = it.circle || it.authors?.[0] || '未知社团';
  const fallbackInitial = (circleName || '?').slice(0, 1);
  if (it.circle_logo) {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.alt = circleName || '';
    img.src = it.circle_logo;
    img.addEventListener('error', () => {
      img.remove();
      avatar.classList.add('fallback');
      avatar.textContent = fallbackInitial;
    });
    avatar.appendChild(img);
  } else {
    avatar.textContent = fallbackInitial;
  }
  circle.appendChild(avatar);
  const circleText = document.createElement('div');
  circleText.className = 'circle-text';
  const cLabel = document.createElement('div');
  cLabel.className = 'circle-label';
  const cName = document.createElement('div');
  cName.className = 'circle-name';
  cName.title = circleName;
  cLabel.textContent = '社团';
  cName.textContent = circleName;
  circleText.appendChild(cLabel);
  circleText.appendChild(cName);
  circle.appendChild(circleText);
  foot.appendChild(circle);

  const link = document.createElement('a');
  link.className = 'source-link';
  link.href = it.sourceUrl || `https://www.allcpp.cn/d/${it.id}.do`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = '原页 ↗';
  foot.appendChild(link);

  body.appendChild(foot);
  card.appendChild(body);
  return card;
}

function applyIntroToDom(id, intro, exists) {
  const text = document.querySelector(`[data-intro-id="${id}"]`);
  const toggle = document.querySelector(`[data-toggle-intro="${id}"]`);
  if (!text) return;
  const value = intro || '';
  text.classList.remove('loading');
  text.textContent = value || '暂无简介';
  if (value.length > 100 && toggle) {
    toggle.classList.remove('hidden');
    if (toggle.textContent === '收起') {
      // keep expanded state
    } else {
      toggle.textContent = '展开';
    }
  }
}

async function loadIntros(items) {
  const ids = [...new Set(items.map(i => i.id))];
  const missing = ids.filter(id => !state.intros.has(id));
  if (!missing.length) {
    for (const id of ids) applyIntroToDom(id, state.intros.get(id), true);
    return;
  }
  try {
    const res = await fetch(`/api/details?ids=${missing.join(',')}`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const intros = data.intros || {};
    for (const id of missing) {
      const intro = intros[String(id)];
      if (typeof intro === 'string') state.intros.set(id, intro);
      else state.intros.set(id, '');
    }
  } catch {
    for (const id of missing) if (!state.intros.has(id)) state.intros.set(id, '');
  }
  for (const id of ids) applyIntroToDom(id, state.intros.get(id), true);
}

function renderHeader() {
  const eventLabel = state.eventLabel || 'CPP';
  if (state.eventUpcoming) {
    dom.eyebrow.textContent = `${eventLabel} · 预热中`;
    dom.topStatusText.textContent = `${eventLabel} 预热中`;
    dom.panelKicker.textContent = `${eventLabel} / 预热`;
    dom.footerSnapshot.textContent = `${eventLabel} 预热中 · 展品数据导入后自动可搜`;
    dom.emptyTitle.textContent = `${eventLabel} 预热中`;
    dom.emptySub.textContent = '展品数据尚未导入；可以先搜索往期展品找灵感。';
  } else if (state.eventPreliminary) {
    dom.eyebrow.textContent = `${eventLabel} · 初版数据`;
    dom.topStatusText.textContent = `${eventLabel} 初版数据`;
    dom.panelKicker.textContent = `${eventLabel} / 初版数据`;
    dom.footerSnapshot.textContent = `${eventLabel} 初版数据 · 持续补充中 · 封面与简介按需读取展品页`;
    dom.emptyTitle.textContent = '没有找到匹配的展品';
    dom.emptySub.textContent = '换个更宽的关键词，或检查一下圈内叫法。';
  } else {
    dom.eyebrow.textContent = state.day === 'all'
      ? `${eventLabel} · 公开展品`
      : `${eventLabel} · ${state.dayLabel || state.day} · 公开展品`;
    dom.topStatusText.textContent = `${eventLabel} 公开展品快照`;
    dom.panelKicker.textContent = `${eventLabel} / 展品检索`;
    dom.footerSnapshot.textContent = `${eventLabel} 公开展品快照 · 检索引擎 Demo · 封面与简介按需读取展品页`;
    dom.emptyTitle.textContent = '没有找到匹配的展品';
    dom.emptySub.textContent = '换个更宽的关键词，或检查一下圈内叫法。';
  }
  dom.panelWatermark.textContent = eventLabel.replace(/^CP/i, '');
  dom.resultTitle.textContent = state.q || '全部展品';
  dom.countPill.textContent = state.loading ? '检索中…' : `共 ${fmt.format(state.total)} 件`;
  if (!state.loading) {
    dom.exportBtn.disabled = state.total === 0;
    dom.exportBtn.textContent = state.total ? `导出全部 ${fmt.format(state.total)} 条` : '导出清单';
  }
}

function addFilterToken(token) {
  const current = dom.input.value.trim();
  const tokens = current.split(/\s+/).filter(Boolean);
  if (tokens.some(t => t.normalize('NFKC').toLowerCase() === token.normalize('NFKC').toLowerCase())) {
    return;
  }
  const next = current ? current + ' ' + token : token;
  dom.input.value = next;
  runSearch(next, { scroll: true });
}

function renderFacets(facets) {
  dom.facets.innerHTML = '';
  if (!facets) return;

  const makeRow = (label, list, formatter) => {
    if (!list?.length) return null;
    const row = document.createElement('div');
    row.className = 'facet-row';
    const lab = document.createElement('span');
    lab.className = 'facet-label';
    lab.textContent = label;
    row.appendChild(lab);
    for (const [name, count] of list.slice(0, 12)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'facet-chip';
      btn.textContent = formatter ? formatter(name) : name;
      const b = document.createElement('b');
      b.textContent = fmt.format(count);
      btn.appendChild(b);
      btn.addEventListener('click', () => addFilterToken(name));
      row.appendChild(btn);
    }
    return row;
  };

  const ipRow = makeRow('按原作', facets.ips);
  const typeRow = makeRow('按类型', facets.types);
  if (ipRow) dom.facets.appendChild(ipRow);
  if (typeRow) dom.facets.appendChild(typeRow);
  dom.facets.classList.toggle('hidden', !ipRow && !typeRow);
}

function clearCards() {
  dom.cards.innerHTML = '';
}

function appendCards(items) {
  const frag = document.createDocumentFragment();
  for (const it of items) frag.appendChild(buildCard(it));
  dom.cards.appendChild(frag);
  for (const it of items) {
    if (state.intros.has(it.id)) {
      applyIntroToDom(it.id, state.intros.get(it.id), true);
    }
  }
}

function updateLoadMore() {
  const remaining = Math.max(0, state.total - state.items.length);
  if (remaining > 0) {
    dom.loadMoreWrap.classList.remove('hidden');
    dom.loadMoreBtn.disabled = state.loadingMore;
    dom.loadMoreBtn.textContent = state.loadingMore
      ? '加载中…'
      : `加载更多（剩余 ${fmt.format(remaining)} 条）`;
    dom.prefetchHint.textContent = state.pending.has(state.page + 1)
      ? '正在预取下一页…'
      : (state.cache.has(state.page + 1) ? '下一页已预取' : '');
  } else {
    dom.loadMoreWrap.classList.add('hidden');
    dom.prefetchHint.textContent = '';
  }
}

function renderAll() {
  renderHeader();
  renderFacets(state.facets);

  clearCards();
  if (state.items.length) appendCards(state.items);

  dom.empty.classList.toggle('hidden', state.items.length > 0);
  updateLoadMore();
}

function showError(message) {
  dom.errorBox.textContent = message;
  dom.errorBox.classList.remove('hidden');
}
function hideError() {
  dom.errorBox.classList.add('hidden');
  dom.errorBox.textContent = '';
}

// ---------- search API ----------
function readSelection() {
  const [event, day] = String(dom.eventSelect.value || '').split('|');
  return { event: event || 'cp32', day: day || 'all' };
}

async function fetchSearch(q, event, day, page, pageSize, signal) {
  const params = new URLSearchParams({
    q: q || '',
    event: event || 'cp32',
    day: day || 'all',
    page: String(page),
    pageSize: String(pageSize),
  });
  const res = await fetch('/api/search?' + params.toString(), { signal });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function getPage(page, signal) {
  if (state.cache.has(page)) return Promise.resolve(state.cache.get(page));
  if (state.pending.has(page)) return state.pending.get(page);
  const seq = state.seq;
  const promise = fetchSearch(state.q, state.event, state.day, page, state.pageSize, signal)
    .then(data => {
      if (state.seq !== seq) return null;
      state.cache.set(page, data);
      return data;
    })
    .finally(() => {
      if (state.seq === seq) state.pending.delete(page);
    });
  state.pending.set(page, promise);
  return promise;
}

function prefetchNext() {
  const target = state.page + 1;
  if (target > state.totalPages) { updateLoadMore(); return; }
  if (state.cache.has(target)) { updateLoadMore(); return; }
  if (state.pending.has(target)) { updateLoadMore(); return; }
  const seq = state.seq;
  const q = state.q;
  const event = state.event;
  const day = state.day;
  const promise = fetchSearch(q, event, day, target, state.pageSize)
    .then(data => {
      if (state.seq !== seq) return null;
      state.cache.set(target, data);
      if (state.page + 1 === target) updateLoadMore();
      return data;
    })
    .catch(() => {
      if (state.seq === seq) dom.prefetchHint.textContent = '下一页预取失败，点击时重试';
    })
    .finally(() => {
      if (state.seq === seq) state.pending.delete(target);
    });
  state.pending.set(target, promise);
  updateLoadMore();
}

async function loadMore() {
  if (state.loadingMore) return;
  const target = state.page + 1;
  if (target > state.totalPages) return;
  const seq = state.seq;
  state.loadingMore = true;
  updateLoadMore();
  try {
    const data = await getPage(target);
    if (seq !== state.seq || !data) return;
    state.page = target;
    state.items.push(...data.items);
    appendCards(data.items);
    state.loading = false;
    renderHeader();
    updateLoadMore();
    prefetchNext();
    loadIntros(data.items);
  } catch (err) {
    if (seq === state.seq) {
      showError('加载下一页失败，请稍后重试。');
    }
  } finally {
    if (seq === state.seq) {
      state.loadingMore = false;
      updateLoadMore();
    }
  }
}

function setBusy(busy) {
  state.loading = busy;
  dom.searchBtn.disabled = busy;
  dom.searchBtn.textContent = busy ? '搜索中…' : '搜索';
  if (busy) dom.exportBtn.disabled = true;
}

// ---------- main search ----------
async function runSearch(rawQuery, options = {}) {
  const q = String(rawQuery || '').trim();
  const seq = ++state.seq;
  if (state.abort) state.abort.abort();
  const abort = new AbortController();
  state.abort = abort;
  const selection = readSelection();

  state.q = q;
  state.event = selection.event;
  state.day = selection.day;
  state.page = 1;
  state.total = 0;
  state.totalPages = 1;
  state.items = [];
  state.parsed = null;
  state.facets = null;
  state.cache = new Map();
  state.pending = new Map();
  state.loading = true;
  state.loadingMore = false;
  hideError();
  setBusy(true);
  renderHeader();
  clearCards();
  dom.empty.classList.add('hidden');
  dom.loadMoreWrap.classList.add('hidden');
  dom.facets.innerHTML = '';
  dom.facets.classList.add('hidden');

  try {
    const first = await fetchSearch(q, state.event, state.day, 1, state.pageSize, abort.signal);
    if (seq !== state.seq) return;
    state.total = first.total;
    state.totalPages = first.totalPages;
    state.eventLabel = first.eventLabel || state.eventLabel;
    state.eventUpcoming = !!first.upcoming;
    state.eventPreliminary = !!first.preliminary;
    state.dayLabel = first.dayLabel || state.dayLabel;
    state.parsed = first.parsed;
    state.facets = first.facets;
    state.items = first.items;
    state.cache.set(1, first);

    renderAll();
    setBusy(false);
    renderHeader();
    loadIntros(state.items);
    prefetchNext();
    if (options.scroll) {
      document.getElementById('resultsSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } catch (err) {
    if (seq !== state.seq) return;
    setBusy(false);
    state.total = 0;
    state.items = [];
    state.totalPages = 1;
    renderHeader();
    renderFacets(null);
    clearCards();
    dom.empty.classList.add('hidden');
    dom.loadMoreWrap.classList.add('hidden');
    showError('搜索失败：无法读取所选漫展快照。请稍后重试。');
  }
}

// ---------- export ----------
function exportCsv() {
  if (!state.total) return;
  const params = new URLSearchParams({
    q: state.q || '',
    event: state.event || 'cp32',
    day: state.day || 'all',
  });
  const a = document.createElement('a');
  a.href = '/api/export?' + params.toString();
  a.download = `${state.event || 'cpp'}_search_${Date.now()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// ---------- events ----------
function updateEventSelectionDisplay() {
  const option = dom.eventSelect.selectedOptions[0] || dom.eventSelect.options[dom.eventSelect.selectedIndex];
  if (!option) return;
  const group = option.parentElement?.tagName === 'OPTGROUP' ? option.parentElement.label : '';
  dom.eventSelection.textContent = group ? `${group} · ${option.textContent}` : option.textContent;
}

function buildEventMenu(events) {
  dom.eventMenu.innerHTML = '';
  for (const ev of events) {
    const group = document.createElement('div');
    group.className = 'event-menu-group';
    const label = document.createElement('div');
    label.className = 'event-menu-label';
    label.textContent = ev.upcoming ? `${ev.label} · 预热中` : (ev.preliminary ? `${ev.label} · 初版数据` : ev.label);
    group.appendChild(label);

    const addOption = (value, text) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'event-option';
      btn.setAttribute('role', 'option');
      btn.dataset.value = value;
      const labelEl = document.createElement('span');
      labelEl.textContent = text;
      const check = document.createElement('span');
      check.className = 'event-option-check';
      check.setAttribute('aria-hidden', 'true');
      check.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3.5 8.4 2.9 2.8 6.1-6.4"/></svg>';
      btn.appendChild(labelEl);
      btn.appendChild(check);
      btn.addEventListener('click', () => chooseEventValue(value));
      group.appendChild(btn);
    };

    addOption(`${ev.key}|all`, ev.upcoming ? '展品待导入' : '全部展品');
    for (const day of ev.days || []) addOption(`${ev.key}|${day.name}`, day.label);
    dom.eventMenu.appendChild(group);
  }
}

function syncEventMenuSelection() {
  for (const btn of dom.eventMenu.querySelectorAll('.event-option')) {
    const selected = btn.dataset.value === dom.eventSelect.value;
    btn.classList.toggle('selected', selected);
    btn.setAttribute('aria-selected', selected ? 'true' : 'false');
  }
}

function positionEventMenu() {
  const rect = dom.eventTrigger.getBoundingClientRect();
  const width = Math.min(Math.max(rect.width, 300), window.innerWidth - 24);
  let top = rect.bottom + 10;
  let maxHeight = Math.min(430, window.innerHeight - top - 12);
  if (maxHeight < 200) {
    maxHeight = Math.min(430, rect.top - 18);
    top = Math.max(12, rect.top - maxHeight - 10);
  }
  const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12));
  dom.eventMenu.style.width = `${width}px`;
  dom.eventMenu.style.left = `${left}px`;
  dom.eventMenu.style.top = `${top}px`;
  dom.eventMenu.style.maxHeight = `${Math.max(160, maxHeight)}px`;
}

function openEventMenu() {
  if (!dom.eventMenu.querySelector('.event-option')) return;
  positionEventMenu();
  dom.eventMenu.hidden = false;
  dom.eventTrigger.setAttribute('aria-expanded', 'true');
  syncEventMenuSelection();
  const selected = dom.eventMenu.querySelector('.event-option.selected');
  if (selected) {
    selected.focus({ preventScroll: true });
    selected.scrollIntoView({ block: 'nearest' });
  }
}

function closeEventMenu() {
  if (dom.eventMenu.hidden) return;
  dom.eventMenu.hidden = true;
  dom.eventTrigger.setAttribute('aria-expanded', 'false');
}

function chooseEventValue(value) {
  dom.eventSelect.value = value;
  const [event, day] = value.split('|');
  state.event = event;
  state.day = day;
  updateEventSelectionDisplay();
  syncEventMenuSelection();
  closeEventMenu();
  dom.eventTrigger.focus();
  runSearch(dom.input.value.trim(), { scroll: false });
}

async function loadEventOptions() {
  const res = await fetch('/api/meta');
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const meta = await res.json();
  state.meta = meta;
  const events = meta.events || [];
  const select = dom.eventSelect;
  select.innerHTML = '';
  for (const ev of events) {
    const group = document.createElement('optgroup');
    group.label = ev.upcoming ? `${ev.label} · 预热中` : (ev.preliminary ? `${ev.label} · 初版数据` : ev.label);
    const all = document.createElement('option');
    all.value = `${ev.key}|all`;
    all.textContent = ev.upcoming ? '展品待导入' : '全部展品';
    group.appendChild(all);
    for (const day of ev.days || []) {
      const opt = document.createElement('option');
      opt.value = `${ev.key}|${day.name}`;
      opt.textContent = day.label;
      group.appendChild(opt);
    }
    select.appendChild(group);
  }
  const options = [...select.options];
  const preferred = options.find(o => o.value === 'cp32|all') || options[0];
  if (preferred) {
    select.value = preferred.value;
    const [event, day] = preferred.value.split('|');
    state.event = event;
    state.day = day;
  }
  buildEventMenu(events);
  updateEventSelectionDisplay();
  syncEventMenuSelection();
  if (!options.length) throw new Error('no events');
}

async function init() {
  try {
    await loadEventOptions();
  } catch (err) {
    showError('无法加载漫展列表，请稍后重试。');
    return;
  }
  runSearch(dom.input.value.trim(), { scroll: false });
}

function bindEvents() {
  dom.form.addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(dom.input.value.trim(), { scroll: true });
  });
  dom.clearInput.addEventListener('click', () => {
    dom.input.value = '';
    runSearch('', { scroll: false });
    dom.input.focus();
  });
  dom.eventTrigger.addEventListener('click', () => {
    if (dom.eventMenu.hidden) openEventMenu();
    else closeEventMenu();
  });
  dom.eventTrigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      openEventMenu();
    }
  });
  dom.eventMenu.addEventListener('focusout', (e) => {
    if (!e.relatedTarget || dom.eventMenu.contains(e.relatedTarget)) return;
    closeEventMenu();
  });
  dom.eventMenu.addEventListener('keydown', (e) => {
    const options = [...dom.eventMenu.querySelectorAll('.event-option')];
    if (!options.length) return;
    const index = options.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      options[(index + step + options.length) % options.length].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      options[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      options[options.length - 1].focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeEventMenu();
      dom.eventTrigger.focus();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    if (dom.eventMenu.hidden) return;
    if (dom.eventMenu.contains(e.target) || dom.eventTrigger.contains(e.target)) return;
    closeEventMenu();
  });
  window.addEventListener('scroll', (e) => {
    if (dom.eventMenu.hidden) return;
    if (e.target instanceof Node && dom.eventMenu.contains(e.target)) return;
    closeEventMenu();
  }, true);
  window.addEventListener('resize', closeEventMenu);
  dom.exportBtn.addEventListener('click', exportCsv);
  dom.loadMoreBtn.addEventListener('click', loadMore);
}

bindEvents();
init();

/* 初星学園 名簿 —— 前端（全中文） */
'use strict';

const $ = s => document.querySelector(s);

// 数据文件版本：每次发布改了 data/*.json 就把 DATA_V +1，并同步 index.html 的 app.js?v
// 这样 JSON 可以吃 HTTP 缓存（Pages 是 max-age=600），不用每次进站都回源验证
const DATA_V = 30;
const dataUrl = name => `data/${name}.json?v=${DATA_V}`;
let IDOLS = [];
let SKINS = [];
let STYLES = {};
let filter = 'all';
let sortBy = 'order';
let keyword = '';
let depth = 0;              // 我们自己压入的历史层数

const isStaff = it => Object.keys(it.profile || {}).length === 0;
const num = (s, re) => { const m = String(s || '').match(re); return m ? +m[1] : 0; };

function birthdayKey(p) {
  const m = String(p['生日'] || '').match(/(\d+)月(\d+)日/);
  return m ? (+m[1]) * 100 + (+m[2]) : 9999;
}

let SONGS_LOADED = false;

// 歌曲数据只在进歌曲页时才拉
async function ensureSongs() {
  if (SONGS_LOADED) return;
  SONGS_LOADED = true;
  SONGS = await fetch(dataUrl('songs')).then(r => r.json()).catch(() => []);
}

async function boot() {
  const [raw, zh, skins, styles] = await Promise.all([
    fetch(dataUrl('idols')).then(r => r.json()),
    fetch(dataUrl('zh')).then(r => r.json()),
    fetch(dataUrl('skins')).then(r => r.json()).catch(() => []),
    fetch(dataUrl('styles')).then(r => r.json()).catch(() => []),
  ]);
  SKINS = skins;
  STYLES = Object.fromEntries(styles.map(s => [s.id, s]));
  IDOLS = raw.map(it => {
    const t = zh[it.slug] || {};
    return {
      ...it,
      name: t.name || it.nameJp,
      cv: t.cv || it.cv,
      quote: t.quote ?? it.quote,
      desc: t.desc || it.desc,
      profile: t.profile || {},
    };
  });
  render();
  const startParams = new URLSearchParams(location.search);
  const wantView = startParams.get('view');
  const wantPhoto = startParams.get('photo');
  if (wantView === 'songs') await setView('songs');
  else if (wantView === 'gallery') {
    await setView('gallery');
    if (wantPhoto) {
      const g = GALLERY.find(x => x.id === wantPhoto);
      if (g) openPhoto(g);
    }
  }
  syncFromUrl();            // 深链接进入时不压历史，返回一次即离开
  await restoreShareState();
}

/* ── 分享：把「当前页 + 展开的面板 + 正在放的歌」编进链接 ── */
function shareParams() {
  const p = new URLSearchParams(location.search);
  if (currentPhoto) {
    p.set('view', 'gallery');
    p.set('photo', currentPhoto.id);
    p.delete('idol'); p.delete('chorus'); p.delete('song');
    return p;
  }
  if (!$('#songsView').hidden) {
    p.set('view', 'songs');
    p.delete('photo');
    const soloKey = $('#soloPanel').dataset.key;
    const chorusKey = $('#chorusPanel').dataset.key;
    if (soloKey) { p.set('idol', soloKey); p.delete('chorus'); }
    else if (chorusKey) { p.set('chorus', '1'); p.delete('idol'); }
    else { p.delete('idol'); p.delete('chorus'); }
    if (currentSong) p.set('song', currentSong.id); else p.delete('song');
  } else if (!$('#galleryView').hidden) {
    p.set('view', 'gallery');
    p.delete('photo'); p.delete('idol'); p.delete('chorus'); p.delete('song');
  } else {
    p.delete('view'); p.delete('idol'); p.delete('chorus'); p.delete('song'); p.delete('photo');
  }
  return p;
}

function shareUrl() {
  const u = new URL(location.href);
  u.search = shareParams().toString();
  u.hash = '';
  return u.toString();
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* 落到下面的兜底 */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove();
  return ok;
}

function toast(msg, ms = 2200) {
  const el = $('#shareToast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), ms);
}

function openIdolPanel(slug) {
  const chip = document.querySelector(`#soloList .song-idol[data-key="${slug}"]`);
  if (chip) chip.click();
}

function openChorusPanel() {
  const chip = document.querySelector('#chorusList .song-idol');
  if (chip) chip.click();
}

// 分享进来的链接：还原面板 + 自动播放；被浏览器拦了就等第一次点击
function autoResumeIfBlocked(song) {
  setTimeout(() => {
    if (currentSong !== song || !songAudio.paused) return;
    toast('浏览器拦了自动播放，点一下页面开始播放', 6000);
    window.addEventListener('pointerdown', () => {
      if (songAudio.paused && currentSong === song) toggleSong(song);
    }, { once: true });
  }, 500);
}

async function restoreShareState() {
  const p = new URLSearchParams(location.search);
  const idol = p.get('idol');
  const chorus = p.get('chorus') === '1';
  const sid = p.get('song');
  if (!idol && !chorus && !sid) return;
  await ensureSongs();
  if (idol) openIdolPanel(idol);
  else if (chorus) openChorusPanel();
  if (!sid) return;
  const song = SONGS.find(s => s.id === sid);
  if (!song) return;
  if (!song._el) {                     // 不在刚开的面板里 → 按它自己的归属再开一次
    const ids = song.idols || [];
    if (ids.length === 1) openIdolPanel(ids[0]);
    else if (ids.length > 1) openChorusPanel();
  }
  if (!song._el) return;
  toggleSong(song);
  autoResumeIfBlocked(song);
}

/* ── 视频按需加载：不预热，点了才播 ── */

/* ── 名簿 ── */
function matches(it) {
  if (filter === 'student' && isStaff(it)) return false;
  if (filter === 'staff' && !isStaff(it)) return false;
  if (!keyword) return true;
  const k = keyword.toLowerCase();
  return [it.name, it.nameJp, it.nameEn, it.cv, it.slug].some(v => String(v || '').toLowerCase().includes(k));
}

function sortList(list) {
  const arr = [...list];
  if (sortBy === 'birthday') arr.sort((a, b) => birthdayKey(a.profile) - birthdayKey(b.profile));
  else if (sortBy === 'height') arr.sort((a, b) => num(a.profile['身高'], /(\d+)/) - num(b.profile['身高'], /(\d+)/));
  else if (sortBy === 'age') arr.sort((a, b) => num(a.profile['年龄'], /(\d+)/) - num(b.profile['年龄'], /(\d+)/));
  return arr;
}

function render() {
  const list = sortList(IDOLS.filter(matches));
  const grid = $('#grid');
  grid.innerHTML = '';
  $('#empty').hidden = list.length > 0;

  for (const it of list) {
    const card = document.createElement('article');
    card.className = 'card';
    card.innerHTML = `
      <div class="card-art"><img loading="lazy" decoding="async" src="${it.imgs.art.replace(/art\.\w+$/, 'card.webp')}"
        onerror="this.onerror=null;this.src='${it.imgs.art}'" alt="${it.name}"></div>
      <div class="card-meta">
        <div class="card-name">${it.name}</div>
        <div class="card-cv">CV：${it.cv || '—'}</div>
      </div>
      ${isStaff(it) ? '<span class="badge staff">教职员</span>' : '<span class="badge">学生</span>'}`;
    card.onclick = () => openSheet(it);
    grid.appendChild(card);
  }
}

/* ── 人物页 ── */
function openSheet(it, push = true) {
  $('#dEn').hidden = true;
  $('#dName').textContent = it.name;
  $('#dCv').textContent = it.cv ? `CV：${it.cv}` : '';
  $('#dQuote').textContent = it.quote || '';
  $('#dQuote').hidden = !it.quote;
  $('#dDesc').textContent = it.desc || '';
  $('#dArt').src = it.imgs.art || it.imgs.thumb;
  $('#sheetBg').style.backgroundImage = `url('${it.imgs.bg || it.imgs.art}')`;

  const dl = $('#dProfile');
  dl.innerHTML = '';
  const p = it.profile || {};
  const keys = Object.keys(p);
  if (!keys.length) {
    dl.style.gridTemplateColumns = '1fr';
    dl.innerHTML = `<div><dt>身份</dt><dd>${it.desc || '教职员'}</dd></div>`;
  } else {
    dl.style.gridTemplateColumns = '';
    for (const k of keys) {
      const row = document.createElement('div');
      row.innerHTML = `<dt>${k}</dt><dd>${p[k]}</dd>`;
      dl.appendChild(row);
    }
  }

  $('#dOfficial').href = it.url;
  renderSkinsFor(it);

  $('#sheet').classList.add('show');
  $('#sheet').setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';

  // 人物页每次从头开始（名簿本身保留滚动位置）
  const sheetScroll = $('#sheet').querySelector('.sheet-inner');
  if (sheetScroll) sheetScroll.scrollTop = 0;

  if (push) {
    history.pushState({ view: 'idol', id: it.slug }, '', '?id=' + it.slug);
    depth++;
  }
}

/* ── 皮肤 ── */
const RARITY_RANK = { SSR: 0, SR: 1, R: 2 };

function renderSkinsFor(it) {
  const list = SKINS
    .filter(s => s.idol === it.slug)
    .slice()
    .sort((a, b) => {
      const ra = RARITY_RANK[a.rarity] ?? 3;
      const rb = RARITY_RANK[b.rarity] ?? 3;
      return ra - rb;   // 同级保持原有顺序（加入先后）
    });
  const box = $('#dSkins'), grid = $('#skinGrid');
  box.hidden = list.length === 0;
  grid.innerHTML = '';
  for (const sk of list) {
    const card = document.createElement('div');
    card.className = 'skin-card rarity-' + String(sk.rarity || 'R').toLowerCase();
    card.innerHTML = `
      <img loading="lazy" decoding="async" src="${sk.base.replace(/\/(base|awakened)\.\w+$/, '/thumb.webp')}"
        onerror="this.onerror=null;this.src='${sk.base}'" alt="${sk.name}">
      <div class="sc-meta">
        <div class="sc-rarity">${sk.rarity}</div>
        <div>${sk.name}</div>
      </div>`;
    card.onclick = () => openSkin(sk, it);
    // 悬停 / 手指按下：先把详情页要用的两张图（立绘大图 + 视频封面）拉进缓存
    card.onmouseenter = () => prefetchSkin(sk);
    card.ontouchstart = () => prefetchSkin(sk);
    grid.appendChild(card);
  }
}

// 皮肤详情预取：只预取图，视频仍然是点了 ▶ 才加载
const pfSkins = new Set();
function prefetchSkin(sk) {
  if (!sk || pfSkins.has(sk.id)) return;
  pfSkins.add(sk.id);
  new Image().src = sk.base;
  if (sk.poster) new Image().src = sk.poster;
  else if (sk.awakenedType === 'image' && sk.awakened) new Image().src = sk.awakened;
}

function openSkin(sk, it, push = true) {
  const st = STYLES[sk.style] || {};
  $('#skRarity').textContent = sk.rarity || '';
  $('#skName').textContent = sk.nameZh ? `${sk.name}（${sk.nameZh}）` : (sk.name || '');
  $('#skIdol').textContent = it ? it.name : '';
  $('#skStyleName').textContent = st.nameZh || '';
  const icon = $('#skStyleIcon');
  if (st.icon) { icon.src = st.icon; icon.hidden = false; }
  else icon.hidden = true;
  $('#skStyle').hidden = !st.nameZh;

  $('#skBase').src = sk.base;

  document.querySelector('.skin-arts').classList.remove('single');
  document.querySelectorAll('.skin-arts figure').forEach(f => f.hidden = false);
  const wrap = $('#skAwakenedWrap');
  wrap.innerHTML = '';
  if (sk.awakenedType === 'video' && sk.awakened) {
    const v = document.createElement('video');
    v.src = sk.awakened;
    v.poster = sk.poster || '';
    v.preload = 'none';            // 不预载，点一下才拉视频
    v.loop = true; v.muted = true; v.playsInline = true;
    v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    wrap.classList.add('playable');
    v.addEventListener('playing', () => { v.classList.add('is-playing'); wrap.classList.remove('playable'); });
    v.addEventListener('pause', () => { v.classList.remove('is-playing'); wrap.classList.add('playable'); });
    v.onclick = () => { if (v.paused) v.play().catch(() => {}); else v.pause(); };
    wrap.appendChild(v);
    $('#skAwakenedCap').textContent = '特训三级（动态）';
  } else if (sk.awakenedType === 'none') {
    wrap.closest('figure').hidden = true;
    document.querySelector('.skin-arts figure figcaption').textContent = '立绘';
    document.querySelector('.skin-arts').classList.add('single');
  } else {
    const img = document.createElement('img');
    img.src = sk.awakened || sk.base;
    img.alt = '特训三级立绘';
    wrap.appendChild(img);
    $('#skAwakenedCap').textContent = '特训三级';
  }

  const sv = $('#skinView');
  sv.classList.add('show');
  sv.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  sv.scrollTop = 0;   // 皮肤详情每次从头开始

  if (push) {
    history.pushState({ view: 'skin', id: sk.id, idol: sk.idol }, '', `?id=${sk.idol}&skin=${sk.id}`);
    depth++;
  }
}

/* ── 显示层同步 ── */
function hideAll() {
  $('#sheet').classList.remove('show');
  $('#sheet').setAttribute('aria-hidden', 'true');
  $('#skinView').classList.remove('show');
  $('#skinView').setAttribute('aria-hidden', 'true');
  const v = $('#skinView').querySelector('video');
  if (v) v.pause();
  document.body.style.overflow = '';
}

function syncFromUrl() {
  const p = new URLSearchParams(location.search);
  const id = p.get('id');
  const sid = p.get('skin');
  hideAll();
  if (!id) return;
  const it = IDOLS.find(x => x.slug === id);
  if (!it) return;
  openSheet(it, false);
  if (sid) {
    const sk = SKINS.find(x => x.id === sid);
    if (sk) openSkin(sk, it, false);
  }
}

function goBack() {
  if (depth > 0) history.back();
  else hideAll();
}

window.addEventListener('popstate', () => {
  depth = Math.max(0, depth - 1);
  syncFromUrl();
});

$('#sheetClose').onclick = goBack;
$('#sheetBack').onclick = goBack;
$('#skinClose').onclick = goBack;
$('#skinBack').onclick = goBack;

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') goBack();
});

$('#chips').onclick = e => {
  const b = e.target.closest('.chip');
  if (!b) return;
  [...document.querySelectorAll('.chip')].forEach(c => c.classList.toggle('on', c === b));
  filter = b.dataset.filter;
  render();
};

$('#sort').onchange = e => { sortBy = e.target.value; render(); };
$('#q').oninput = e => { keyword = e.target.value.trim(); render(); };

boot();

/* ── 歌曲视图 ── */
let SONGS = [];
let currentSong = null;       // 当前正在播的卡片
const songAudio = new Audio();
songAudio.preload = 'metadata';

function fmt(s) {
  if (!isFinite(s)) return '0:00';
  return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
}

function idolNames(list) {
  return (list || []).map(slug => {
    const it = IDOLS.find(x => x.slug === slug);
    return it ? it.name : slug;
  }).join('・');
}

/* ── 歌曲分组：独唱（按人）/ 合唱 ── */
// 每个学生的专属主题色
const IDOL_COLORS = {
  saki: '#ee6e90', temari: '#7ec8e8', kotone: '#f2d22e', tsubame: '#4c9ed9',
  mao: '#b79bdd', lilja: '#93a9be', china: '#f59b4a', sumika: '#9bd69b',
  hiro: '#1f56b0', sena: '#f0b429', misuzu: '#5fb4e0', ume: '#e85456',
  rinami: '#f6a8c5', kanae: '#2f7a5f', asari: '#4aa86a',
};
const CHORUS_COLOR = '#f39800';

function tint(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/* ── 音频预取：面板打开时先拉前两首，悬停某张唱片再补它那首 ── */
const pfAudios = new Map();

function prefetchAudioUrl(url) {
  if (!url || pfAudios.has(url) || pfAudios.size >= 4) return;
  const a = new Audio();
  a.preload = 'auto';
  a.muted = true;
  a.src = url;
  a.load();
  pfAudios.set(url, a);
}

function stopPrefetch() {
  for (const a of pfAudios.values()) {
    try { a.pause(); a.removeAttribute('src'); a.load(); } catch (e) { /* 忽略 */ }
  }
  pfAudios.clear();
}

function createSongCard(song, showIdols) {
  const card = document.createElement('div');
  card.className = 'song-card';
  card.innerHTML = `
      <div class="disc-box">
        <div class="disc" data-id="${song.id}">
          <img loading="lazy" decoding="async" src="${song.poster}" alt="${song.title}">
        </div>
      </div>
      <div class="song-name">${song.titleZh ? `${song.title}（${song.titleZh}）` : song.title}</div>
      ${showIdols ? `<div class="song-idols">${idolNames(song.idols)}</div>` : ''}
      <div class="song-prog">
        <div class="song-prog-track"><div class="song-prog-fill"></div></div>
        <div class="song-prog-time"><span class="t-cur">0:00</span><span class="t-dur"></span></div>
      </div>
      ${song.inst ? `<div class="song-src" data-mode="orig">
        <button class="src-opt on" data-mode="orig">原曲</button>
        <button class="src-opt" data-mode="inst">伴奏</button>
      </div>` : ''}`;

  const disc = card.querySelector('.disc');
  const box = card.querySelector('.disc-box');
  const fill = card.querySelector('.song-prog-fill');
  const cur = card.querySelector('.t-cur');
  const dur = card.querySelector('.t-dur');
  const track = card.querySelector('.song-prog-track');
  const srcBox = card.querySelector('.song-src');

  song._el = { card, disc, box, fill, cur, dur, track, srcBox };

  disc.onclick = () => toggleSong(song);
  // 悬停 / 手指按下唱片时，先把这条音轨拉进缓存（点了不干等）
  disc.addEventListener('pointerenter', () => prefetchAudioUrl(songSrcOf(song)));
  disc.addEventListener('touchstart', () => prefetchAudioUrl(songSrcOf(song)), { passive: true });

  if (srcBox) {
    srcBox.onclick = e => {
      const b = e.target.closest('.src-opt');
      if (b) setSongSrc(song, b.dataset.mode);
    };
  }

  track.onclick = e => {
    if (currentSong !== song || !songAudio.duration) return;
    const r = track.getBoundingClientRect();
    songAudio.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * songAudio.duration;
  };

  return card;
}

// 收起面板时把这支歌停掉，避免「卡片没了但声音还在」
function closePanel(panel) {
  if (!panel || panel.hidden) return;
  stopPrefetch();
  const card = currentSong && currentSong._el && currentSong._el.card;
  if (card && panel.contains(card)) {
    songAudio.pause();
    stopSong(currentSong);
  }
  panel.hidden = true;
  panel.dataset.key = '';
  panel.innerHTML = '';
}

function fillPanel(panel, key, color, label, songs, showIdols) {
  closePanel(panel);
  panel.dataset.key = key;
  panel.style.setProperty('--c', color);
  panel.style.setProperty('--tint', tint(color, .12));
  panel.innerHTML = `<p class="song-panel-t">${label} · ${songs.length} 首</p><div class="song-grid"></div>`;
  const grid = panel.querySelector('.song-grid');
  songs.forEach(s => grid.appendChild(createSongCard(s, showIdols)));
  panel.hidden = false;
  // 等面板画出来再悄悄预取前两首，免得和封面图抢带宽
  setTimeout(() => {
    if (panel.dataset.key !== key) return;
    songs.slice(0, 2).forEach(s => prefetchAudioUrl(songSrcOf(s)));
  }, 250);
}

function renderSongs() {
  $('#songsEmpty').hidden = SONGS.length > 0;

  const solos = SONGS.filter(s => (s.idols || []).length === 1);
  const chorus = SONGS.filter(s => (s.idols || []).length > 1);

  // 独唱按演唱者聚合，顺序跟名簿走
  const byIdol = new Map();
  for (const s of solos) {
    const k = s.idols[0];
    if (!byIdol.has(k)) byIdol.set(k, []);
    byIdol.get(k).push(s);
  }
  const order = IDOLS.map(it => it.slug).filter(k => byIdol.has(k));
  for (const k of byIdol.keys()) if (!order.includes(k)) order.push(k);  // 名簿外的人排最后

  const soloList = $('#soloList');
  const soloPanel = $('#soloPanel');
  soloList.innerHTML = '';
  closePanel(soloPanel);
  $('#soloCount').textContent = `${byIdol.size} 人 · ${solos.length} 首`;

  for (const slug of order) {
    const it = IDOLS.find(x => x.slug === slug);
    const color = IDOL_COLORS[slug] || '#9a9a9a';
    const songs = byIdol.get(slug);
    const chip = document.createElement('button');
    chip.className = 'song-idol';
    chip.dataset.key = slug;
    chip.style.setProperty('--c', color);
    chip.style.setProperty('--tint', tint(color, .12));
    chip.innerHTML = `<i class="dot"></i><span class="nm">${it ? it.name : slug}</span><span class="cnt">${songs.length}</span>`;
    chip.onclick = () => {
      const open = soloPanel.dataset.key === slug && !soloPanel.hidden;
      soloList.querySelectorAll('.song-idol').forEach(c => c.classList.toggle('on', !open && c.dataset.key === slug));
      if (open) closePanel(soloPanel);
      else fillPanel(soloPanel, slug, color, it ? it.name : slug, songs, false);
    };
    soloList.appendChild(chip);
  }

  const chorusList = $('#chorusList');
  const chorusPanel = $('#chorusPanel');
  chorusList.innerHTML = '';
  closePanel(chorusPanel);
  $('#chorusCount').textContent = `${chorus.length} 首`;
  if (chorus.length) {
    const chip = document.createElement('button');
    chip.className = 'song-idol';
    chip.dataset.key = 'chorus';
    chip.style.setProperty('--c', CHORUS_COLOR);
    chip.style.setProperty('--tint', tint(CHORUS_COLOR, .12));
    chip.innerHTML = `<i class="dot"></i><span class="nm">合唱</span><span class="cnt">${chorus.length}</span>`;
    chip.onclick = () => {
      const open = chorusPanel.dataset.key === 'chorus' && !chorusPanel.hidden;
      chip.classList.toggle('on', !open);
      if (open) closePanel(chorusPanel);
      else fillPanel(chorusPanel, 'chorus', CHORUS_COLOR, '合唱', chorus, true);
    };
    chorusList.appendChild(chip);
  }
}

function stopSong(song, reset = true) {
  const el = song && song._el;
  if (!el) return;
  el.disc.classList.remove('spinning');
  glowOff(song);
  if (reset) {
    el.fill.style.width = '0%';
    el.cur.textContent = '0:00';
  }
}

// 这首歌当前该播哪条音轨（原曲 / 伴奏）
function songSrcOf(song) {
  return (song._src === 'inst' && song.inst) ? song.inst : song.audio;
}

// 切换原曲 / 伴奏：正在播就换音轨并保持进度
function setSongSrc(song, mode) {
  if (!song.inst || song._src === mode) return;
  song._src = mode;
  const el = song._el;
  if (el && el.srcBox) {
    el.srcBox.dataset.mode = mode;
    el.srcBox.querySelectorAll('.src-opt').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
  }
  if (currentSong !== song) return;
  const t = songAudio.currentTime;
  const playing = !songAudio.paused;
  if (el && el.dur) el.dur.textContent = '';
  songAudio.src = songSrcOf(song);
  songAudio.addEventListener('loadedmetadata', () => {
    try { songAudio.currentTime = Math.min(t, (songAudio.duration || t) - 0.05); } catch (e) { /* 忽略 */ }
    if (playing) songAudio.play().catch(() => {});
  }, { once: true });
  songAudio.load();
}

/* ── 播放中：整张唱片跟着鼓点胀缩 ── */
let audioCtx = null;
let analyser = null;
let freqData = null;
let glowRaf = 0;
let beatBase = 0;     // 低频能量的慢速基线（≈0.4 秒）
let beatV = 0;        // 当前的胀缩量（0~1，快起慢落）
let riseWin = [];     // 最近 2 秒的「突增」样本，用来做自适应阈值

function ensureAnalyser() {
  if (analyser) return Promise.resolve(true);
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return Promise.resolve(false);
  if (!audioCtx) {
    try { audioCtx = new Ctx(); } catch (e) { return Promise.resolve(false); }
  }
  // 只在上下文真的跑起来之后才接管音频，否则会变成没声音
  return audioCtx.resume().then(() => {
    if (audioCtx.state !== 'running' || analyser) return !!analyser;
    const srcNode = audioCtx.createMediaElementSource(songAudio);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.15;
    srcNode.connect(analyser);
    analyser.connect(audioCtx.destination);
    freqData = new Uint8Array(analyser.frequencyBinCount);
    return true;
  }).catch(() => false);
}

function glowOn(song) {
  const el = song && song._el;
  if (!el || !el.box) return;
  beatBase = 0; beatV = 0; riseWin.length = 0;   // 换歌重新起算
  if (song.inst) {
    // 有伴奏的歌：播起来后顺手把另一条也拉进缓存，拨滑块就不用等
    prefetchAudioUrl(songSrcOf(song) === song.inst ? song.audio : song.inst);
  }
  el.box.classList.add('playing', 'beat');   // 先给个 CSS 节拍，接上真实频谱再换掉
  ensureAnalyser().then(ok => {
    if (!ok || currentSong !== song || songAudio.paused) return;
    el.box.classList.remove('beat');
    if (!glowRaf) glowRaf = requestAnimationFrame(glowStep);
  });
}

function glowOff(song) {
  const el = song && song._el;
  if (el && el.box) {
    el.box.classList.remove('playing', 'beat');
    el.box.style.setProperty('--pulse', '1');
  }
  if (glowRaf && (!currentSong || songAudio.paused)) {
    cancelAnimationFrame(glowRaf);
    glowRaf = 0;
  }
}

function glowStep() {
  glowRaf = 0;
  const song = currentSong;
  if (!song || songAudio.paused || !analyser) return;
  const el = song._el;
  if (el && el.box) {
    analyser.getByteFrequencyData(freqData);

    // 只取 43~65 Hz（44.1k / 2048 ≈ 21.5 Hz 一格，第 2~3 格）＝ 底鼓最实的一段
    // 这一段人声基频、中高音基本不进门
    const e = (freqData[2] + freqData[3]) / 2;

    // 0.4 秒级的慢基线 = 一直垫在下面的贝斯/轰鸣
    beatBase = beatBase ? beatBase * 0.96 + e * 0.04 : e;

    // 只有明显高于基线才算「一记鼓」，阈值用最近 2 秒的 95 分位自适应
    const rise = Math.max(0, e - beatBase);
    riseWin.push(rise);
    if (riseWin.length > 120) riseWin.shift();
    const sorted = riseWin.slice().sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0.7;

    // 阈值抬一点：只有明显的一记鼓才触发，细小波动不跟着抖
    const thr = Math.max(p95 * 1.3, 1.0);
    const v = Math.min(1, rise / thr);
    // 快起慢落：鼓点瞬间放大，落得比之前慢，看着不那么“抖”
    beatV = Math.max(v, beatV * 0.92);

    el.box.style.setProperty('--pulse', (1 + beatV * 0.05).toFixed(4));
  }
  glowRaf = requestAnimationFrame(glowStep);
}

function toggleSong(song) {
  const el = song._el;

  // 点的是正在播的这首 → 暂停
  if (currentSong === song && !songAudio.paused) {
    songAudio.pause();
    el.disc.classList.remove('spinning');
    glowOff(song);
    return;
  }

  // 切歌：先把上一首复位
  if (currentSong && currentSong !== song) {
    stopSong(currentSong);
  }

  if (currentSong !== song) {
    songAudio.src = songSrcOf(song);
    currentSong = song;
  }

  songAudio.play().then(() => {
    el.disc.classList.add('spinning');
    glowOn(song);
  }).catch(() => {});
}

songAudio.onloadedmetadata = () => {
  if (currentSong && currentSong._el) currentSong._el.dur.textContent = fmt(songAudio.duration);
};

songAudio.ontimeupdate = () => {
  if (!currentSong || !currentSong._el || !songAudio.duration) return;
  const el = currentSong._el;
  el.fill.style.width = (songAudio.currentTime / songAudio.duration * 100).toFixed(2) + '%';
  el.cur.textContent = fmt(songAudio.currentTime);
};

songAudio.onended = () => {          // 播完就停，不循环、不接下一首
  if (currentSong) stopSong(currentSong);
};

/* ── 画册 ── */
let GALLERY_LOADED = false;
let GALLERY = [];
let currentPhoto = null;

async function ensureGallery() {
  if (GALLERY_LOADED) return;
  GALLERY_LOADED = true;
  GALLERY = await fetch(dataUrl('gallery')).then(r => r.json()).catch(() => []);
}

function renderGallery() {
  const grid = $('#galGrid');
  grid.innerHTML = '';
  $('#galEmpty').hidden = GALLERY.length > 0;
  for (const g of GALLERY) {
    const b = document.createElement('button');
    b.className = 'gal-item';
    b.innerHTML = `<img loading="lazy" decoding="async" src="${g.thumb}" alt="">`;
    b.onclick = () => openPhoto(g);
    grid.appendChild(b);
  }
}

function openPhoto(g) {
  currentPhoto = g;
  const img = $('#photoImg');
  img.src = g.file;                 // 点开才拉正图
  const box = $('#photoView');
  box.classList.add('show');
  box.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
}

function closePhoto() {
  const box = $('#photoView');
  if (!box.classList.contains('show')) return;
  box.classList.remove('show');
  box.setAttribute('aria-hidden', 'true');
  $('#photoImg').removeAttribute('src');
  document.body.style.overflow = '';
  currentPhoto = null;
  const p = new URLSearchParams(location.search);
  if (p.get('view') === 'gallery' && p.get('photo')) {
    p.delete('photo');
    history.replaceState(null, '', '?' + p.toString());
  }
}

$('#photoClose').onclick = closePhoto;
$('#photoView').onclick = e => { if (e.target.id === 'photoView') closePhoto(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') closePhoto(); });

function setView(view) {
  const isSongs = view === 'songs';
  const isGallery = view === 'gallery';
  const isRoster = view === 'roster';
  closePhoto();
  $('#rosterView').hidden = !isRoster;
  $('#songsView').hidden = !isSongs;
  $('#galleryView').hidden = !isGallery;
  $('#chips').style.display = isRoster ? '' : 'none';
  document.querySelector('.sort').style.display = isRoster ? '' : 'none';
  [...document.querySelectorAll('.tab')].forEach(t => t.classList.toggle('on', t.dataset.view === view));
  if (isSongs || isGallery) {
    const p = new URLSearchParams(location.search);
    p.set('view', view);
    p.delete('photo');
    if (isGallery) { p.delete('idol'); p.delete('chorus'); p.delete('song'); }
    history.replaceState(null, '', '?' + p.toString());
  } else {
    history.replaceState(null, '', location.pathname);
  }
  if (isSongs) return ensureSongs().then(renderSongs);
  if (isGallery) return ensureGallery().then(renderGallery);
}

$('#tabs').onclick = e => {
  const b = e.target.closest('.tab');
  if (b) setView(b.dataset.view);
};

$('#shareBtn').onclick = async () => {
  const url = shareUrl();
  history.replaceState(null, '', '?' + shareParams().toString());   // 地址栏也同步成可分享的状态
  const ok = await copyText(url);
  toast(ok ? '链接已复制' : '复制失败，已更新地址栏');
};

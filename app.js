/* 初星学園 名簿 —— 前端（全中文） */
'use strict';

const $ = s => document.querySelector(s);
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

async function boot() {
  const [raw, zh, skins, styles, songs] = await Promise.all([
    fetch('data/idols.json', { cache: 'no-cache' }).then(r => r.json()),
    fetch('data/zh.json', { cache: 'no-cache' }).then(r => r.json()),
    fetch('data/skins.json', { cache: 'no-cache' }).then(r => r.json()).catch(() => []),
    fetch('data/styles.json', { cache: 'no-cache' }).then(r => r.json()).catch(() => []),
    fetch('data/songs.json', { cache: 'no-cache' }).then(r => r.json()).catch(() => []),
  ]);
  SKINS = skins;
  STYLES = Object.fromEntries(styles.map(s => [s.id, s]));
  SONGS = songs;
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
  if (new URLSearchParams(location.search).get('view') === 'songs') setView('songs');
  syncFromUrl();            // 深链接进入时不压历史，返回一次即离开
}

/* ── 视频预加载 ── */
const prefetched = new Set();

function prefetchVideo(url) {
  if (!url || prefetched.has(url)) return;
  prefetched.add(url);
  const link = document.createElement('link');
  link.rel = 'prefetch';
  link.as = 'video';
  link.href = url;
  document.head.appendChild(link);
}

// 打开人物页后，按顺序把这个角色的视频逐个预热
// 按网络状况限制预热数量，避免移动流量爆掉
function prefetchBudget() {
  const nav = navigator;
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection;
  if (conn && conn.saveData) return 0;               // 省流模式：不预热
  if (conn && /2g|slow-2g|3g/.test(conn.effectiveType || '')) return 1; // 慢网：只预热 1 个
  return 3;                                          // WiFi / 4G：预热 3 个
}

function prefetchSkinsOf(it) {
  const budget = prefetchBudget();
  if (budget <= 0) return;
  const list = SKINS.filter(s => s.idol === it.slug && s.awakenedType === 'video' && s.awakened)
    .slice(0, budget);
  let i = 0;
  const step = () => {
    if (i >= list.length) return;
    prefetchVideo(list[i].awakened);
    i++;
    setTimeout(step, 320);
  };
  setTimeout(step, 180);
}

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
      <div class="card-art"><img loading="lazy" src="${it.imgs.art || it.imgs.thumb}" alt="${it.name}"></div>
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
  prefetchSkinsOf(it);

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
      <img src="${sk.base}" alt="${sk.name}">
      <div class="sc-meta">
        <div class="sc-rarity">${sk.rarity}</div>
        <div>${sk.name}</div>
      </div>`;
    card.onmouseenter = () => prefetchVideo(sk.awakened);
    card.ontouchstart = () => prefetchVideo(sk.awakened);
    card.onclick = () => openSkin(sk, it);
    grid.appendChild(card);
  }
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
    v.preload = 'auto';
    v.loop = true; v.muted = true; v.playsInline = true;
    v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    v.addEventListener('playing', () => v.classList.add('is-playing'));
    v.addEventListener('waiting', () => v.classList.remove('is-playing'));
    wrap.appendChild(v);
    const tryPlay = () => v.play().catch(() => {});
    v.addEventListener('canplay', tryPlay, { once: true });
    tryPlay();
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
  setupSong(sk);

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

/* ── 皮肤对应的歌 ── */
function fmtTime(sec) {
  if (!isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}

function setupSong(sk) {
  const bar = $('#songBar'), audio = $('#songAudio'), play = $('#songPlay');
  const icon = $('#songIcon'), fill = $('#songFill');
  const cur = $('#songCur'), dur = $('#songDur'), track = $('#songTrack');

  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  fill.style.width = '0%';
  cur.textContent = '0:00';
  dur.textContent = '0:00';
  icon.textContent = '▶';

  if (!sk.song || !sk.song.src) {
    bar.hidden = true;
    return;
  }

  bar.hidden = false;
  $('#songTitle').textContent = sk.song.title || sk.name;
  audio.src = sk.song.src;
  audio.preload = 'metadata';

  play.onclick = () => {
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  };
  audio.onplay = () => { icon.textContent = '❚❚'; };
  audio.onpause = () => { icon.textContent = '▶'; };
  audio.onloadedmetadata = () => { dur.textContent = fmtTime(audio.duration); };
  audio.ontimeupdate = () => {
    if (!audio.duration) return;
    fill.style.width = (audio.currentTime / audio.duration * 100).toFixed(2) + '%';
    cur.textContent = fmtTime(audio.currentTime);
  };
  audio.onended = () => { icon.textContent = '▶'; fill.style.width = '0%'; cur.textContent = '0:00'; };
  track.onclick = e => {
    if (!audio.duration) return;
    const r = track.getBoundingClientRect();
    audio.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * audio.duration;
  };
}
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

function renderSongs() {
  const grid = $('#songGrid');
  grid.innerHTML = '';
  $('#songsEmpty').hidden = SONGS.length > 0;

  for (const song of SONGS) {
    const card = document.createElement('div');
    card.className = 'song-card';
    card.innerHTML = `
      <div class="disc" data-id="${song.id}">
        <img src="${song.poster}" alt="${song.title}">
      </div>
      <div class="song-name">${song.titleZh ? `${song.title}（${song.titleZh}）` : song.title}</div>
      <div class="song-idols">${idolNames(song.idols)}</div>
      <div class="song-prog">
        <div class="song-prog-track"><div class="song-prog-fill"></div></div>
        <div class="song-prog-time"><span class="t-cur">0:00</span><span class="t-dur">0:00</span></div>
      </div>`;

    const disc = card.querySelector('.disc');
    const fill = card.querySelector('.song-prog-fill');
    const cur = card.querySelector('.t-cur');
    const dur = card.querySelector('.t-dur');
    const track = card.querySelector('.song-prog-track');

    song._el = { card, disc, fill, cur, dur, track };

    disc.onclick = () => toggleSong(song);

    track.onclick = e => {
      if (currentSong !== song || !songAudio.duration) return;
      const r = track.getBoundingClientRect();
      songAudio.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * songAudio.duration;
    };

    grid.appendChild(card);
  }
}

function stopSong(song, reset = true) {
  const el = song && song._el;
  if (!el) return;
  el.disc.classList.remove('spinning');
  if (reset) {
    el.fill.style.width = '0%';
    el.cur.textContent = '0:00';
  }
}

function toggleSong(song) {
  const el = song._el;

  // 点的是正在播的这首 → 暂停
  if (currentSong === song && !songAudio.paused) {
    songAudio.pause();
    el.disc.classList.remove('spinning');
    return;
  }

  // 切歌：先把上一首复位
  if (currentSong && currentSong !== song) {
    stopSong(currentSong);
  }

  if (currentSong !== song) {
    songAudio.src = song.audio;
    currentSong = song;
  }

  songAudio.play().then(() => {
    el.disc.classList.add('spinning');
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

function setView(view) {
  const isSongs = view === 'songs';
  $('#rosterView').hidden = isSongs;
  $('#songsView').hidden = !isSongs;
  $('#chips').style.display = isSongs ? 'none' : '';
  document.querySelector('.sort').style.display = isSongs ? 'none' : '';
  [...document.querySelectorAll('.tab')].forEach(t => t.classList.toggle('on', t.dataset.view === view));
  if (isSongs) { renderSongs(); probeDurations(); }
  history.replaceState(null, '', isSongs ? '?view=songs' : location.pathname);
}

$('#tabs').onclick = e => {
  const b = e.target.closest('.tab');
  if (b) setView(b.dataset.view);
};
// 渲染后后台取一次时长（只读元数据，不下载整首歌）
function probeDurations() {
  SONGS.forEach((song, i) => {
    setTimeout(() => {
      if (!song._el) return;
      const probe = new Audio();
      probe.preload = 'metadata';
      probe.src = song.audio;
      probe.onloadedmetadata = () => {
        song._el.dur.textContent = fmt(probe.duration);
        probe.src = '';
      };
    }, i * 120);
  });
}
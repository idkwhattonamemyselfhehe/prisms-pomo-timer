/* ==========================================================
   Prism's Pomo Timer
   ========================================================== */

const $  = sel => document.querySelector(sel);
const $$ = sel => document.querySelectorAll(sel);


/* ----------------------------------------------------------
   Your library
   All files sit in the same place as index.html.
   The file type (jpg, png, mp3, ...) is detected automatically.
   ---------------------------------------------------------- */

const LIBRARY = {
  images: [
    'airplane-window', 'beach-sunset', 'bookstore', 'cafe', 'chrome',
    'cozy-library', 'cube-floor', 'hexagon', 'lake', 'misty-forest',
    'mountain-cabin', 'night-city', 'night-sky', 'ocean', 'rainy-window',
    'stone-pattern', 'study-desk', 'subway', 'teal', 'train-window'
  ],

  music: [
    'airplane-cabin', 'beach', 'cafe-ambience', 'jungle', 'lofi', 'rain'
  ]
};

const IMAGE_TYPES = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'JPG', 'JPEG', 'PNG', 'WEBP'];
const AUDIO_TYPES = ['mp3', 'm4a', 'wav', 'ogg', 'aac', 'flac', 'opus', 'MP3', 'M4A', 'WAV'];


/* ----------------------------------------------------------
   State (saved in the browser's localStorage)
   ---------------------------------------------------------- */

const DEFAULTS = {
  focus: 25,
  short: 5,
  long: 15,
  color: '#ffffff',

  bg: null,            // key of the chosen background
  bgPane: 'images',
  customBgs: [],

  goal: 0,
  sessionCount: 0,
  totalSessions: 0,
  history: {},         // { '2026-12-03': minutes }

  tags: [],            // { id, name, color }
  tagMinutes: {},      // { tagId: minutes }
  focusTag: '',
  plans: [],           // { title, when, tag, pre, now }

  notif: true,
  chime: true,
  vol: 0.5,
  song: null
};

const state = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('prismPomo') || '{}') };

function save() {
  try {
    localStorage.setItem('prismPomo', JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}


/* ----------------------------------------------------------
   Small helpers
   ---------------------------------------------------------- */

const pad = n => String(n).padStart(2, '0');

const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());

const mmss = secs => `${pad(Math.floor(secs / 60))}:${pad(secs % 60)}`;

const safe = text => text.replace(/[&<>"]/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
));

const prettify = name => name.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

const tagOf = id => state.tags.find(t => t.id === id);


/* ----------------------------------------------------------
   Tab navigation
   ---------------------------------------------------------- */

$$('nav button').forEach(btn => {
  btn.onclick = () => showTab(btn.dataset.tab);
});

function showTab(name) {
  $$('nav button, .tab').forEach(el => el.classList.remove('active'));

  $(`nav [data-tab=${name}]`).classList.add('active');
  $('#' + name).classList.add('active');

  if (name === 'stats') drawStats();
  if (name === 'plan') { drawCalendar(); drawPlans(); }
}


/* ----------------------------------------------------------
   Sound effects
   ---------------------------------------------------------- */

let audioCtx;

function getAudioCtx() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

// Four rising notes after focus, two falling ones after a break
function playChime(afterFocus) {
  if (!state.chime) return;

  const ctx = getAudioCtx();
  const notes = afterFocus ? [659.25, 783.99, 1046.5, 1318.5] : [880, 659.25];
  const start = ctx.currentTime;

  notes.forEach((freq, i) => {
    const t = start + i * 0.2;

    [['sine', freq, 0.28], ['triangle', freq * 2, 0.08]].forEach(([type, hz, volume]) => {
      const osc  = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.value = hz;

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(volume, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(t);
      osc.stop(t + 1.7);
    });
  });
}


/* ----------------------------------------------------------
   Fullscreen
   ---------------------------------------------------------- */

let hideTimer;

function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen();
  } else {
    document.documentElement.requestFullscreen?.().catch(() => {});
  }
}

document.addEventListener('fullscreenchange', () => {
  const on = !!document.fullscreenElement;

  document.body.classList.toggle('fs', on);
  document.body.classList.remove('show');

  $('#fsBtn').textContent = on ? '✕ Exit fullscreen' : '⛶ Fullscreen';

  if (on) showTab('focus');
});

$('#fsBtn').onclick = toggleFullscreen;

// reveal the header for a moment when the mouse moves
document.addEventListener('mousemove', () => {
  if (!document.body.classList.contains('fs')) return;

  document.body.classList.add('show');
  clearTimeout(hideTimer);

  hideTimer = setTimeout(() => document.body.classList.remove('show'), 2500);
});

document.addEventListener('keydown', e => {
  const typing = ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName);
  if (typing) return;

  const key = e.key.toLowerCase();

  if (key === 'f') toggleFullscreen();
  if (key === 'm') toggleMusic();

  if (key === ' ') {
    e.preventDefault();
    $('#start').click();
  }
});


/* ----------------------------------------------------------
   Side cards: collapse to icons while the timer runs
   ---------------------------------------------------------- */

$$('.side .card .head').forEach(head => {
  head.onclick = () => {
    if (!document.body.classList.contains('running')) return;

    const card = head.parentElement;
    const wasOpen = card.classList.contains('open');

    $$('.side .card').forEach(c => c.classList.remove('open'));
    if (!wasOpen) card.classList.add('open');
  };
});


/* ----------------------------------------------------------
   Finding your files
   Each file is test-loaded, so this works on a web server
   and also when index.html is opened straight from a folder.
   ---------------------------------------------------------- */

// Checks whether a picture can be loaded from this address
function canLoadImage(url) {
  return new Promise(resolve => {
    const img = new Image();

    img.onload  = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = url;
  });
}

// Checks whether a sound file can be loaded from this address
function canLoadAudio(url) {
  return new Promise(resolve => {
    const clip = new Audio();
    const done = ok => { resolve(ok); clip.removeAttribute('src'); };

    clip.preload = 'metadata';
    clip.onloadedmetadata = () => done(true);
    clip.onerror = () => done(false);

    setTimeout(() => done(false), 4000);
    clip.src = url;
  });
}

// Tries each file type until one of them loads
async function findFile(name, types, canLoad) {
  for (const type of types) {
    const url = `${name}.${type}`;
    if (await canLoad(url)) return url;
  }

  return null;
}


/* ----------------------------------------------------------
   Backgrounds
   ---------------------------------------------------------- */

const GRADIENTS = [
  ['Aurora',   'background:linear-gradient(135deg,#0f0c29,#302b63,#24c6dc)'],
  ['Sunset',   'background:linear-gradient(160deg,#ff512f,#dd2476 55%,#2b1055)'],
  ['Forest',   'background:linear-gradient(135deg,#0b3d2e,#11998e 60%,#38ef7d)'],
  ['Midnight', 'background:radial-gradient(circle at 30% 20%,#2c3e75,#0a0f24 70%)'],
  ['Ocean',    'background:linear-gradient(180deg,#023e8a,#0077b6 50%,#00b4d8)'],
  ['Lavender', 'background:linear-gradient(135deg,#654ea3,#eaafc8)'],
  ['Ember',    'background:radial-gradient(circle at 70% 80%,#ff7e5f,#2b0f0f 65%)'],
  ['Mono',     'background:linear-gradient(135deg,#232526,#414345)'],
  ['Mint',     'background:linear-gradient(135deg,#134e5e,#71b280)'],
  ['Candy',    'background:conic-gradient(from 90deg at 50% 50%,#ff9a9e,#fad0c4,#a18cd1,#fbc2eb,#ff9a9e)'],
  ['Peach',    'background:linear-gradient(135deg,#ffecd2,#fcb69f)'],
  ['Royal',    'background:linear-gradient(135deg,#141e30,#243b55)'],
  ['Dawn',     'background:linear-gradient(180deg,#355c7d,#6c5b7b 50%,#c06c84)'],
  ['Lagoon',   'background:linear-gradient(135deg,#43cea2,#185a9d)'],
  ['Noir',     'background:radial-gradient(circle at 50% 30%,#2b2b3a,#050508 75%)']
];

const PLACEHOLDER = 'background:rgba(255,255,255,.08)';

let photos = [];                       // images found next to index.html
let layerIn = $('#bgB');               // layer that will fade in next
let layerOut = $('#bgA');
let bgRun = 0;                         // guards against out-of-order loads

const bgUrl = url => `background:url("${url}") center/cover no-repeat`;
const bgKey = () => state.bg || GRADIENTS[0][1];

// a key is either a css string or "custom:<index>" for uploaded images
const bgCss = key => key.startsWith('custom:')
  ? bgUrl(state.customBgs[+key.slice(7)] || '')
  : key;

async function applyBackground() {
  const run = ++bgRun;
  const css = bgCss(bgKey());
  const url = /url\("(.+?)"\)/.exec(css);

  // wait until the image is decoded so the fade never stutters
  if (url) {
    try {
      const img = new Image();
      img.src = url[1];
      await img.decode();
    } catch {}
  }

  if (run !== bgRun) return;

  layerIn.style.cssText = css;
  layerIn.style.opacity = 1;
  layerOut.style.opacity = 0;

  [layerIn, layerOut] = [layerOut, layerIn];
}

function markSelected() {
  $$('.sw').forEach(el => el.classList.toggle('sel', el._key === bgKey()));
}

function showPane() {
  $$('#bgTabs button').forEach(b => b.classList.toggle('active', b.dataset.pane === state.bgPane));

  $('#imgPane').hidden  = state.bgPane !== 'images';
  $('#gradPane').hidden = state.bgPane !== 'gradients';
}

// photos only load when they scroll into view
const lazyLoader = new IntersectionObserver(entries => {
  entries.forEach(entry => {
    if (!entry.isIntersecting) return;

    const sw = entry.target;

    sw.style.backgroundImage = `url("${sw._lazy}")`;
    sw.style.backgroundSize = 'cover';
    sw.style.backgroundPosition = 'center';

    lazyLoader.unobserve(sw);
  });
}, { rootMargin: '120px' });

function fillGrid(grid, items) {
  grid.innerHTML = '';

  if (!items.length) {
    grid.innerHTML = '<div class="empty">Nothing here yet.</div>';
    return;
  }

  const frag = document.createDocumentFragment();

  items.forEach(({ name, key, css, lazy }, i) => {
    const sw = document.createElement('div');

    sw.className = 'sw';
    sw._key = key;
    sw.title = name;
    sw.style.cssText = `${css};animation-delay:${Math.min(i, 12) * 25}ms`;

    if (name) sw.innerHTML = `<small>${safe(name)}</small>`;

    if (lazy) {
      sw._lazy = lazy;
      lazyLoader.observe(sw);
    }

    sw.onclick = () => {
      state.bg = key;
      save();
      markSelected();
      applyBackground();
    };

    frag.appendChild(sw);
  });

  grid.appendChild(frag);
}

function drawBackgrounds() {
  const photoItems = photos.map(p => ({
    name: p.name,
    key:  bgUrl(p.url),
    css:  PLACEHOLDER,
    lazy: p.url
  }));

  const customItems = state.customBgs.map((url, i) => ({
    name: `Custom ${i + 1}`,
    key:  `custom:${i}`,
    css:  bgUrl(url)
  }));

  const gradientItems = GRADIENTS.map(([name, css]) => ({ name, key: css, css }));

  fillGrid($('#imgGrid'), [...photoItems, ...customItems]);
  fillGrid($('#gradGrid'), gradientItems);

  markSelected();
  showPane();
}

$$('#bgTabs button').forEach(btn => {
  btn.onclick = () => {
    state.bgPane = btn.dataset.pane;
    save();
    showPane();
  };
});

// let people upload their own picture (shrunk so it fits in storage)
$('#bgUpload').onchange = e => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();

  reader.onload = () => {
    const img = new Image();

    img.onload = () => {
      const scale = Math.min(1, 1600 / img.width);
      const canvas = document.createElement('canvas');

      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);

      state.customBgs.push(canvas.toDataURL('image/jpeg', 0.8));
      state.bg = `custom:${state.customBgs.length - 1}`;

      if (!save()) {
        state.customBgs.pop();
        state.bg = null;
        alert('Browser storage is full. Remove some custom images first.');
        return;
      }

      applyBackground();
      drawBackgrounds();
    };

    img.src = reader.result;
  };

  reader.readAsDataURL(file);
};


/* ----------------------------------------------------------
   Music
   ---------------------------------------------------------- */

const player = new Audio();
player.loop = true;

let libSongs = [];     // audio found next to index.html
const ownSongs = [];   // added by the visitor this session

const allSongs = () => [...libSongs, ...ownSongs];
const isPlaying = () => !player.paused;

function playSong(id) {
  const song = allSongs().find(s => s.id === id) || allSongs()[0];
  if (!song) return;

  state.song = song.id;
  save();

  player.src = song.url;
  player.volume = state.vol;
  player.play().catch(() => {});

  drawSongs();
}

function toggleMusic() {
  if (!allSongs().length) return;

  if (isPlaying()) {
    player.pause();
  } else if (player.src) {
    player.play();
  } else {
    playSong(state.song);
    return;
  }

  drawSongs();
}

function drawSongs() {
  const row = s => `
    <div class="song ${s.id === state.song ? 'sel' : ''}" data-id="${s.id}">
      <i>${s.id === state.song && isPlaying() ? '♪' : '▸'}</i>${safe(s.name)}
    </div>`;

  $('#songs').innerHTML = allSongs().length
    ? allSongs().map(row).join('')
    : '<div class="empty">No music yet. Add some with the button below.</div>';

  $$('.song').forEach(el => el.onclick = () => playSong(el.dataset.id));

  $('#play').textContent = isPlaying() ? 'Pause' : 'Play';
}

player.onplay = player.onpause = () => {
  $('#play').textContent = isPlaying() ? 'Pause' : 'Play';
};

$('#play').onclick = toggleMusic;

$('#vol').value = state.vol;
$('#vol').oninput = e => {
  state.vol = +e.target.value;
  player.volume = state.vol;
  save();
};

$('#audioUpload').onchange = e => {
  [...e.target.files].forEach(file => {
    ownSongs.push({
      id: `own:${file.name}`,
      name: file.name.replace(/\.[^.]+$/, ''),
      url: URL.createObjectURL(file)
    });
  });

  drawSongs();
};


/* ----------------------------------------------------------
   Timer
   A Web Worker ticks every 250ms, because normal timers get
   slowed down heavily when the tab is in the background.
   ---------------------------------------------------------- */

const LABELS = { focus: 'Focus', short: 'Short break', long: 'Long break' };
const RING = 2 * Math.PI * 56;

let mode = 'focus';
let left = state.focus * 60;     // seconds remaining
let running = false;
let endsAt = 0;                  // timestamp when the timer should hit zero
let ticks = 0;

const lengths = () => ({
  focus: state.focus * 60,
  short: state.short * 60,
  long:  state.long * 60
});

let worker = null;

try {
  const code = 'setInterval(() => postMessage(1), 250)';
  worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
} catch {}

function onTick() {
  if (running) {
    const secs = Math.max(0, Math.round((endsAt - Date.now()) / 1000));

    if (secs <= 0) {
      left = 0;
      finish(true);
    } else if (secs !== left) {
      left = secs;
      drawTimer();
    }
  }

  // check planned sessions about every 15 seconds
  if (++ticks % 60 === 0) checkPlans();
}

if (worker) worker.onmessage = onTick;
else setInterval(onTick, 250);


function drawTimer() {
  document.body.classList.toggle('running', running);

  if (!running) $$('.side .card').forEach(c => c.classList.remove('open'));

  $('#time').textContent = mmss(left);
  $('#time').style.color = state.color;
  $('#mode').textContent = LABELS[mode];
  $('#start').textContent = running ? 'Pause' : 'Start';

  $('#prog').style.stroke = state.color;
  $('#prog').style.strokeDasharray = RING;
  $('#prog').style.strokeDashoffset = RING * (1 - left / lengths()[mode]);

  $('#dots').innerHTML = [0, 1, 2, 3]
    .map(i => `<span class="${i < state.sessionCount % 4 ? 'on' : ''}"></span>`)
    .join('');

  document.title = `${mmss(left)} · Prism's Pomo Timer`;
}

function startTimer() {
  if (running) return;

  running = true;
  endsAt = Date.now() + left * 1000;
  drawTimer();
}

function pauseTimer() {
  running = false;
  drawTimer();
}

function resetTimer() {
  pauseTimer();
  left = lengths()[mode];
  drawTimer();
}

// Called when the countdown ends (finished = true) or on Skip (false)
function finish(finished) {
  const was = mode;
  pauseTimer();

  if (mode === 'focus') {
    if (finished) {
      const tagKey = state.focusTag || '_none';

      state.history[today()] = (state.history[today()] || 0) + state.focus;
      state.tagMinutes[tagKey] = (state.tagMinutes[tagKey] || 0) + state.focus;
      state.totalSessions++;
      state.sessionCount++;
    }

    const longBreakDue = state.sessionCount > 0 && state.sessionCount % 4 === 0;
    mode = longBreakDue ? 'long' : 'short';
  } else {
    mode = 'focus';
  }

  left = lengths()[mode];

  save();
  drawTimer();
  drawStats();

  if (finished) {
    playChime(was === 'focus');
    notify(mode === 'focus' ? 'Break over' : 'Focus complete!', `Next: ${LABELS[mode]}`);
    startTimer();
  }
}

$('#start').onclick = () => {
  getAudioCtx();             // unlock sound while we have a user click
  askNotifications();

  if (running) pauseTimer();
  else startTimer();
};

$('#reset').onclick = resetTimer;
$('#skip').onclick = () => finish(false);


/* ----------------------------------------------------------
   Timer settings
   ---------------------------------------------------------- */

[
  ['#minFocus', 'focus'],
  ['#minShort', 'short'],
  ['#minLong',  'long']
].forEach(([sel, key]) => {
  $(sel).value = state[key];

  $(sel).onchange = e => {
    state[key] = Math.max(1, +e.target.value || DEFAULTS[key]);
    save();

    if (!running && mode === key) left = state[key] * 60;
    drawTimer();
  };
});

$('#color').value = state.color;
$('#color').oninput = e => {
  state.color = e.target.value;
  save();
  drawTimer();
};

$('#chime').checked = state.chime;
$('#chime').onchange = e => {
  state.chime = e.target.checked;
  save();

  if (state.chime) playChime(true);   // little preview
};

$('#tagPick').onchange = e => {
  state.focusTag = e.target.value;
  save();
};


/* ----------------------------------------------------------
   Notifications
   ---------------------------------------------------------- */

function notify(title, body) {
  const allowed = state.notif && 'Notification' in window && Notification.permission === 'granted';
  if (allowed) new Notification(title, { body, silent: true });
}

function askNotifications() {
  const canAsk = state.notif && 'Notification' in window && Notification.permission === 'default';
  if (canAsk) Notification.requestPermission();
}

$('#notifOn').checked = state.notif;
$('#notifOn').onchange = e => {
  state.notif = e.target.checked;
  save();
  askNotifications();
};


/* ----------------------------------------------------------
   Statistics
   ---------------------------------------------------------- */

function drawStats() {
  const todayMin = state.history[today()] || 0;
  const totalMin = Object.values(state.history).reduce((a, b) => a + b, 0);

  $('#today').textContent = todayMin;
  $('#total').textContent = totalMin;
  $('#sessions').textContent = state.totalSessions;

  // last 7 days
  const days = [...Array(7)].map((_, i) => {
    const d = new Date(Date.now() - (6 - i) * 864e5);
    return { key: ymd(d), label: d.toLocaleDateString(undefined, { weekday: 'short' }) };
  });

  const best = Math.max(1, ...days.map(d => state.history[d.key] || 0));

  $('#bars').innerHTML = days.map(d => {
    const mins = state.history[d.key] || 0;
    return `<div class="bar" style="height:${mins / best * 100}%" title="${mins} min"><small>${d.label}</small></div>`;
  }).join('');

  // daily goal
  $('#goal').value = state.goal;
  $('#goalText').textContent = state.goal
    ? `${todayMin} / ${state.goal * 60} min today (${Math.min(100, Math.round(todayMin / (state.goal * 60) * 100))}%)`
    : '';

  // minutes per tag
  const rows = Object.entries(state.tagMinutes)
    .filter(([, mins]) => mins > 0)
    .sort((a, b) => b[1] - a[1]);

  const most = Math.max(1, ...rows.map(r => r[1]));

  $('#tagStats').innerHTML = rows.map(([id, mins]) => {
    const tag   = tagOf(id);
    const name  = id === '_none' ? 'No tag' : tag ? tag.name : 'Deleted tag';
    const color = tag ? tag.color : '#9aa0b4';

    return `
      <div class="tagbar">
        <span class="name">${safe(name)}</span>
        <div class="track"><div class="fill" style="width:${mins / most * 100}%;background:${color}"></div></div>
        <span>${mins}m</span>
      </div>`;
  }).join('') || '<div class="empty">Finish a focus session to see this.</div>';
}

$('#goal').onchange = e => {
  state.goal = +e.target.value;
  save();
  drawStats();
};


/* ----------------------------------------------------------
   Tags
   ---------------------------------------------------------- */

const TAG_COLORS = ['#ff6b6b', '#4dabf7', '#51cf66', '#fcc419', '#cc5de8', '#ff922b', '#22b8cf', '#f06595'];

function nextTagColor() {
  return TAG_COLORS[state.tags.length % TAG_COLORS.length];
}

function drawTags() {
  const options = '<option value="">No tag</option>' +
    state.tags.map(t => `<option value="${t.id}">${safe(t.name)}</option>`).join('');

  const planned = $('#planTag').value;

  $('#planTag').innerHTML = options;
  $('#planTag').value = planned;

  $('#tagPick').innerHTML = options;
  $('#tagPick').value = tagOf(state.focusTag) ? state.focusTag : '';

  $('#tagChips').innerHTML = state.tags.map(t => `
    <span class="chip">
      <i style="background:${t.color}"></i>${safe(t.name)}
      <button data-del="${t.id}" title="Delete tag">×</button>
    </span>`).join('') || '<div class="empty">No tags yet. Add one like "Physics".</div>';

  $$('[data-del]').forEach(btn => {
    btn.onclick = () => {
      state.tags = state.tags.filter(t => t.id !== btn.dataset.del);
      save();

      drawTags();
      drawCalendar();
      drawPlans();
      drawStats();
    };
  });
}

function addTag() {
  const name = $('#tagName').value.trim();
  const duplicate = state.tags.some(t => t.name.toLowerCase() === name.toLowerCase());

  if (!name || duplicate) return;

  state.tags.push({ id: `t${Date.now()}`, name, color: $('#tagColor').value });
  save();

  $('#tagName').value = '';
  $('#tagColor').value = nextTagColor();

  drawTags();
}

$('#tagAdd').onclick = addTag;
$('#tagName').onkeydown = e => { if (e.key === 'Enter') addTag(); };
$('#tagColor').value = nextTagColor();


/* ----------------------------------------------------------
   Calendar & planned sessions
   ---------------------------------------------------------- */

let viewMonth = new Date();
viewMonth.setDate(1);

let pickedDay = null;   // 'YYYY-MM-DD' or null

function drawCalendar() {
  const year  = viewMonth.getFullYear();
  const month = viewMonth.getMonth();

  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth  = new Date(year, month + 1, 0).getDate();

  $('#calTitle').textContent = viewMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  let html = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(d => `<div class="dow">${d}</div>`).join('');

  for (let i = 0; i < firstWeekday; i++) html += '<div class="day blank"></div>';

  for (let day = 1; day <= daysInMonth; day++) {
    const key = `${year}-${pad(month + 1)}-${pad(day)}`;

    const dots = state.plans
      .filter(p => ymd(new Date(p.when)) === key)
      .slice(0, 4)
      .map(p => `<i style="background:${tagOf(p.tag)?.color || '#fff'}"></i>`)
      .join('');

    const classes = ['day', key === today() && 'today', key === pickedDay && 'sel'].filter(Boolean).join(' ');

    html += `<div class="${classes}" data-day="${key}">${day}<div class="pips">${dots}</div></div>`;
  }

  $('#calGrid').innerHTML = html;

  $$('.day[data-day]').forEach(cell => {
    cell.onclick = () => {
      pickedDay = pickedDay === cell.dataset.day ? null : cell.dataset.day;

      // pre-fill the form with that date
      if (pickedDay) {
        const hour = pickedDay === today() ? Math.min(23, new Date().getHours() + 1) : 9;
        $('#planWhen').value = `${pickedDay}T${pad(hour)}:00`;
      }

      drawCalendar();
      drawPlans();
    };
  });
}

$('#calPrev').onclick = () => { viewMonth.setMonth(viewMonth.getMonth() - 1); drawCalendar(); };
$('#calNext').onclick = () => { viewMonth.setMonth(viewMonth.getMonth() + 1); drawCalendar(); };

$('#calToday').onclick = () => {
  viewMonth = new Date();
  viewMonth.setDate(1);
  pickedDay = today();

  drawCalendar();
  drawPlans();
};

$('#planAll').onclick = () => {
  pickedDay = null;
  drawCalendar();
  drawPlans();
};


function drawPlans() {
  const oneHourAgo = Date.now() - 3600000;

  const list = state.plans
    .map((plan, index) => ({ plan, index }))
    .sort((a, b) => a.plan.when - b.plan.when)
    .filter(({ plan }) => pickedDay ? ymd(new Date(plan.when)) === pickedDay : plan.when >= oneHourAgo);

  $('#planHead').textContent = pickedDay
    ? new Date(`${pickedDay}T00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
    : 'Upcoming';

  $('#planAll').hidden = !pickedDay;

  $('#planList').innerHTML = list.map(({ plan, index }) => {
    const tag  = tagOf(plan.tag);
    const chip = tag ? `<span class="chip"><i style="background:${tag.color}"></i>${safe(tag.name)}</span>` : '';
    const when = new Date(plan.when).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

    return `
      <li>
        <div>
          <div>${safe(plan.title)}</div>
          <div class="meta">${when}</div>
        </div>
        <div class="row">
          ${chip}
          <button class="btn sm" onclick="removePlan(${index})">Remove</button>
        </div>
      </li>`;
  }).join('') || '<li><span class="meta">No planned sessions</span></li>';
}

function removePlan(index) {
  state.plans.splice(index, 1);
  save();

  drawCalendar();
  drawPlans();
}

$('#planAdd').onclick = () => {
  const title = $('#planTitle').value.trim();
  const when  = new Date($('#planWhen').value).getTime();

  if (!title || isNaN(when)) {
    alert('Enter a title and a time.');
    return;
  }

  state.plans.push({ title, when, tag: $('#planTag').value, pre: false, now: false });
  save();

  $('#planTitle').value = '';

  drawCalendar();
  drawPlans();
  askNotifications();
};

// reminders: 10 minutes before, and at the planned time
function checkPlans() {
  const now = Date.now();
  let changed = false;

  state.plans.forEach(plan => {
    const tag   = tagOf(plan.tag);
    const label = tag ? `[${tag.name}] ${plan.title}` : plan.title;

    if (!plan.pre && now >= plan.when - 600000 && now < plan.when) {
      plan.pre = changed = true;
      notify('Focus session in 10 minutes', label);
    }

    if (!plan.now && now >= plan.when) {
      plan.now = changed = true;
      notify('Time to focus!', label);
    }
  });

  if (changed) save();
}


/* ----------------------------------------------------------
   Start-up
   ---------------------------------------------------------- */

async function loadLibrary() {
  const [imageUrls, audioUrls] = await Promise.all([
    Promise.all(LIBRARY.images.map(name => findFile(name, IMAGE_TYPES, canLoadImage))),
    Promise.all(LIBRARY.music.map(name => findFile(name, AUDIO_TYPES, canLoadAudio)))
  ]);

  const missing = LIBRARY.images.filter((_, i) => !imageUrls[i]);
  if (missing.length) console.warn('Backgrounds not found:', missing);

  const missingMusic = LIBRARY.music.filter((_, i) => !audioUrls[i]);
  if (missingMusic.length) console.warn('Music not found:', missingMusic);

  photos = LIBRARY.images
    .map((name, i) => ({ name: prettify(name), url: imageUrls[i] }))
    .filter(p => p.url);

  libSongs = LIBRARY.music
    .map((name, i) => ({ id: `lib:${name}`, name: prettify(name), url: audioUrls[i] }))
    .filter(s => s.url);

  if (!allSongs().some(s => s.id === state.song)) {
    state.song = libSongs[0]?.id || null;
  }

  drawBackgrounds();
  drawSongs();
}

applyBackground();
drawBackgrounds();
drawSongs();
drawTags();
drawStats();
drawCalendar();
drawPlans();
drawTimer();

loadLibrary();

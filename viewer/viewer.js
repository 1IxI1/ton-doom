// One screen, one active contract. New sessions cancel both queued and in-flight requests.
(() => {
  const $ = id => document.getElementById(id);
  const panel = $('panel'), canvas = $('screen'), ctx = canvas.getContext('2d');
  const touch = matchMedia('(pointer:coarse)').matches;
  const DEMO_FPS = 15, FREE_AFTER = 120;
  const READ_AFTER_SEND_MS = 1200; // allow one block and time for it to reach the liteserver
  const demo = { ...window.DOOM_SERVERS.demo, watchOnly: true };
  const servers = window.DOOM_SERVERS.servers.map((s, i) => ({...s, number: i + 1, nextRelay: 0}));
  const custom = new URLSearchParams(location.search).get('addr');
  let choice = servers.find(s => s.addr === custom) || null;
  if (!choice && custom !== demo.addr && /^[A-Za-z0-9_-]{48}$/.test(custom || '')) {
    choice = { addr: custom, number: 0, nextRelay: 0 };
    servers.push(choice);
  }
  const number = sv => String(sv.number).padStart(2, '0');
  const copy = {
    en: {
      play: 'New game', server: 'Server', auto: 'Auto', controls: 'Controls', settings: 'Options',
      contract: 'Contract', block: 'Frame in TON block', screen: 'Screen', frameLink: 'Each frame is stored in a transaction in a TON block. View on Tonscan ↗',
      demo: 'AI demo', hangar: 'Hangar', pause: 'Pause', paused: 'Paused', resume: 'Resume',
      menu: 'Menu', expand: 'Fullscreen', shrink: 'Exit fullscreen', back: 'Back',
      servers: 'Servers', free: 'Free', busy: 'In use', offline: 'Offline', check: 'Checking…', refresh: 'Refresh',
      choose: 'Choose server', autoHelp: 'Auto picks a free server when you start a new game.',
      move: 'Move', turn: 'Turn', left: 'Turn left', right: 'Turn right', fire: 'Fire', space: 'Space', goal: 'Clear the hangar. Six hits take down an imp.',
      touchHelp: 'Move with the stick. Hold the left or right side of the screen to turn. Tap Fire to shoot.',
      language: 'Language', scanlines: 'Scanlines', api: 'TON Center key (optional)', done: 'Done',
      keyHelp: 'A testnet key speeds up controls. It stays in this tab until you reload.',
      activeKey: 'Key in use. Clear the field and press Done to remove it.',
      badKey: 'Key rejected. Playing without a key.',
      restart: 'Restart level', resetHelp: 'Return to the start and bring all six enemies back?', quit: 'Main menu',
      joining: 'E1M1 / Hangar', finding: 'Finding a free server…', entering: 'Entering server', cancel: 'Cancel',
      keysHelp: 'WASD to move · ← → to turn · Space to fire',
      failure: 'Cannot start', retry: 'Try again', taken: 'That server is in use. Pick another or use Auto.',
      full: 'All servers are in use. Try again in a minute.', network: 'Could not reach the game. Check your connection and try again.',
      reconnect: 'Reconnecting', waiting: 'Connecting', clear: 'Hangar cleared!', custom: 'Custom',
    },
    ru: {
      play: 'Новая игра', server: 'Сервер', auto: 'Авто', controls: 'Управление', settings: 'Настройки',
      contract: 'Контракт', block: 'Кадр в блоке TON', screen: 'Экран', frameLink: 'Кадр хранится в транзакции внутри блока TON. Открыть в Tonscan ↗',
      demo: 'Демо ИИ', hangar: 'Ангар', pause: 'Пауза', paused: 'Пауза', resume: 'Продолжить',
      menu: 'Меню', expand: 'На весь экран', shrink: 'Свернуть', back: 'Назад',
      servers: 'Серверы', free: 'Свободен', busy: 'Занят', offline: 'Недоступен', check: 'Проверка…', refresh: 'Обновить',
      choose: 'Выбрать сервер', autoHelp: 'В режиме «Авто» игра сама выберет свободный сервер при старте.',
      move: 'Движение', turn: 'Поворот', left: 'Повернуть влево', right: 'Повернуть вправо', fire: 'Огонь', space: 'Пробел', goal: 'Зачисти ангар. На каждого импа нужно шесть попаданий.',
      touchHelp: 'Двигайся джойстиком. Для поворота зажми левую или правую половину экрана. Стреляй кнопкой «Огонь».',
      language: 'Язык', scanlines: 'Эффект ЭЛТ', api: 'Ключ TON Center (необязательно)', done: 'Готово',
      keyHelp: 'Ключ тестнета ускоряет управление. Он действует в этой вкладке до перезагрузки.',
      activeKey: 'Ключ подключён. Чтобы убрать его, очисти поле и нажми «Готово».',
      badKey: 'Ключ отклонён. Игра продолжится без ключа.',
      restart: 'Начать заново', resetHelp: 'Вернуться в начало уровня и оживить всех шестерых врагов?', quit: 'Главное меню',
      joining: 'E1M1 / Ангар', finding: 'Ищем свободный сервер…', entering: 'Входим на сервер', cancel: 'Отмена',
      keysHelp: 'WASD — движение · ← → — поворот · Пробел — огонь',
      failure: 'Ошибка входа', retry: 'Повторить', taken: 'Этот сервер занят. Выбери другой или включи «Авто».',
      full: 'Все серверы заняты. Попробуй через минуту.', network: 'Нет связи с игрой. Проверь подключение и попробуй снова.',
      reconnect: 'Нет связи', waiting: 'Подключение', clear: 'Ангар зачищен!', custom: 'Свой',
    },
  };
  function pref(name, value) {
    try {
      if (value !== undefined) localStorage.setItem('doom.' + name, value);
      return localStorage.getItem('doom.' + name);
    } catch { return null; }
  }
  let lang = pref('lang') || (navigator.language.startsWith('ru') ? 'ru' : 'en');
  const t = id => copy[lang]?.[id] || copy.en[id];
  const serverName = sv => sv.number ? `${t('server')} ${number(sv)}` : t('custom');
  const previewLink = $('flow').href;
  let current = demo, page = '', paused = false, expanded = false, connected = 'wait';
  let session = new AbortController(), pollTimer, viewTimer, playTimers = [], listRequest;
  let lastLt = 0, lastShown = 0, queue = [], nextAt = 0;
  let noticeTimer;
  function notice(id) {
    clearTimeout(noticeTimer);
    $('notice').textContent = t(id);
    $('notice').hidden = false;
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 3500);
  }
  function icon(id, name, label) {
    $(id).querySelector('use').setAttribute('href', `#${name}-icon`);
    $(id).title = $(id).ariaLabel = t(label);
  }
  function status(state = connected) {
    connected = state;
    $('status').textContent = state === 'off' ? t('reconnect') : state === 'wait' ? t('waiting') :
      current.watchOnly ? t('demo') : serverName(current);
    $('lamp').dataset.state = paused ? 'off' : state;
  }
  function updateUI() {
    const show = current.watchOnly;
    document.documentElement.lang = lang;
    document.body.dataset.mode = show ? 'demo' : 'play';
    document.body.classList.toggle('expanded', expanded);
    document.body.classList.toggle('clean', !$('scanlines').checked);
    document.querySelectorAll('[data-t]').forEach(el => { el.textContent = t(el.dataset.t); });
    document.querySelectorAll('[data-label]').forEach(el => { el.title = el.ariaLabel = t(el.dataset.label); });
    $('selection').textContent = choice ? (choice.number ? number(choice) : t('custom')) : t('auto');
    $('pause').hidden = !show;
    $('menu').hidden = $('kills').hidden = show;
    $('overlay').hidden = !paused || !show;
    $('level').hidden = !show && innerWidth < 800;
    icon('pause', paused ? 'resume' : 'pause', paused ? 'resume' : 'pause');
    icon('fullscreen', expanded ? 'shrink' : 'expand', expanded ? 'shrink' : 'expand');
    status();
  }
  $('scanlines').checked = pref('scanlines') !== 'off';
  $('lang').value = lang;
  $('scanlines').onchange = () => {
    pref('scanlines', $('scanlines').checked ? 'on' : 'off');
    updateUI();
  };
  $('lang').onchange = () => {
    lang = $('lang').value;
    pref('lang', lang);
    updateUI();
    $('heading').textContent = t('settings');
    $('keyHelp').textContent = t(Ton.hasKey() ? 'activeKey' : 'keyHelp');
  };
  const mask = '••••••••';
  $('settings').onclick = () => {
    $('key').value = Ton.hasKey() ? mask : '';
    $('keyHelp').textContent = t(Ton.hasKey() ? 'activeKey' : 'keyHelp');
    showPanel('options');
  };
  $('key').onfocus = () => $('key').select();
  $('apply').onclick = () => {
    if ($('key').value !== mask) Ton.setKey($('key').value);
    back();
  };
  window.addEventListener('keyrejected', () => notice('badKey'));

  // Menu, dialogs and keyboard navigation.
  const titles = { servers:'servers', keys:'controls', options:'settings', 'pause-menu':'paused', confirm:'restart', joining:'joining', failure:'failure' };
  function select(button) {
    for (const other of button.parentElement.children) other.classList.toggle('selected', other === button);
  }
  document.querySelectorAll('.choices button').forEach(button => {
    button.onpointerenter = button.onfocus = () => select(button);
  });
  function showPanel(id) {
    listRequest?.abort();
    $('key').value = id === 'options' ? $('key').value : '';
    page = id;
    release();
    for (const section of panel.querySelectorAll('section')) section.hidden = section.id !== id;
    if (id) {
      $('heading').textContent = t(titles[id]);
      if (!panel.open) panel.showModal();
      const first = $(id).querySelector('button:not(:disabled), select');
      first?.focus({preventScroll: true});
    } else {
      panel.close();
      if (!current.watchOnly) canvas.focus({preventScroll: true});
    }
    syncDemo();
  }
  function back() {
    if (page === 'joining' || page === 'failure') return mainMenu();
    if (!current.watchOnly && page !== 'pause-menu') return showPanel('pause-menu');
    showPanel('');
  }
  panel.oncancel = e => { e.preventDefault(); back(); };
  $('back').onclick = $('cancel').onclick = $('resume').onclick = back;
  $('controls').onclick = $('how').onclick = () => showPanel('keys');
  $('menu').onclick = () => showPanel('pause-menu');
  $('reset').onclick = () => showPanel('confirm');
  $('pause').onclick = () => { paused = !paused; updateUI(); syncDemo(); };
  $('quit').onclick = mainMenu;
  function mainMenu() {
    endSession();
    current = demo;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    $('flow').href = previewLink;
    paused = false;
    expanded = false;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    select($('play'));
    showPanel('');
    updateUI();
    startPoll();
    $('play').focus({preventScroll: true});
  }
  function fullscreen() {
    expanded = !expanded;
    updateUI();
    // CSS focus mode also works on phones without the Fullscreen API.
    if (expanded) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (!current.watchOnly) canvas.focus({preventScroll: true});
  }
  document.addEventListener('fullscreenchange', () => { expanded = !!document.fullscreenElement; updateUI(); });
  $('fullscreen').onclick = fullscreen;
  window.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|SELECT/.test(e.target.tagName)) return;
    if (e.code === 'Enter' && e.repeat) { e.preventDefault(); return; }
    if (e.code === 'Escape' && !panel.open && !e.repeat) {
      e.preventDefault();
      if (expanded) fullscreen();
      else if (!current.watchOnly) showPanel('pause-menu');
      else $('pause').click();
      return;
    }
    if (!page && e.code === 'KeyF' && !e.repeat) { fullscreen(); return; }
    const menu = page ? $(page) : current.watchOnly && !expanded ? $('main-menu') : null;
    if (menu && ['ArrowDown','ArrowUp'].includes(e.code)) {
      e.preventDefault();
      const items = [...menu.querySelectorAll('button:not(:disabled)')];
      const selected = menu.querySelector('.selected') || document.activeElement;
      const at = items.indexOf(selected);
      items[(at + (e.code === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (menu && e.code === 'Enter' && e.target === document.body) {
      e.preventDefault();  // focus moves to Cancel in the loading dialog during this same keydown
      menu.querySelector('.selected')?.click();
    }
  });

  // A server has no exclusive lock. Re-check the actual contract before a new game.
  function available(sv, state) {
    const local = sv.own !== undefined && state && state.batch >= sv.own && state.batch <= (sv.submitted ?? sv.own);
    return state && !state.auto && (local || Date.now()/1000 - state.lastStep > FREE_AFTER);
  }
  function listServers(states) {
    const list = $('list');
    list.replaceChildren();
    for (const [i, sv] of [null, ...servers].entries()) {
      const state = states?.[i-1];
      const free = sv && available(sv, state);
      const button = document.createElement('button');
      button.textContent = sv ? serverName(sv) : t('auto');
      button.disabled = !!sv && !free;
      button.classList.toggle('active', choice === sv);
      button.classList.toggle('free', !!free);
      const tag = document.createElement('small');
      tag.textContent = !sv ? (choice ? '' : '✓') : !states ? t('check') : !state ? t('offline') : t(free ? 'free' : 'busy');
      button.append(tag);
      button.onclick = () => { choice = sv; updateUI(); back(); };
      list.append(button);
    }
  }
  async function refreshServers() {
    listRequest?.abort();
    const request = listRequest = new AbortController();
    listServers(null);
    $('refresh').disabled = true;
    $('availability').textContent = t('autoHelp');
    try {
      const states = await Ton.states(servers, request.signal);
      if (!request.signal.aborted) listServers(states);
    } catch {
      if (request.signal.aborted) return;
      listServers([]);
      $('availability').textContent = t('network');
    } finally { if (listRequest === request) $('refresh').disabled = false; }
  }
  $('server').onclick = $('pick').onclick = () => {
    if (page === 'failure') mainMenu();
    showPanel('servers');
    refreshServers();
  };
  $('refresh').onclick = refreshServers;

  // Decode only confirmed transactions. The little diagram opens the transaction
  // for the frame being displayed, including when playback is paused.
  const off = document.createElement('canvas');
  off.width = 80; off.height = 120;
  const pixels = off.getContext('2d'), picture = pixels.createImageData(80, 120);
  ctx.imageSmoothingEnabled = false;
  function draw(f) {
    const d = picture.data;
    for (let x = 0; x < f.w; x++) {
      const col = f.columns[x];
      for (let y = 0; y < f.h; y++) {
        const bit = (col[y >> 3] >> (7 - (y & 7))) & 1;
        const i = (y * f.w + x) * 4;
        d[i] = bit ? 241 : 12;
        d[i+1] = bit ? 231 : 11;
        d[i+2] = bit ? 211 : 12;
        d[i+3] = 255;
      }
    }
    pixels.putImageData(picture, 0, 0);
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
    if (current.watchOnly) {
      const hex = Array.from(Boc.fromBase64(f.hash), b => b.toString(16).padStart(2, '0')).join('');
      $('flow').href = 'https://testnet.tonscan.org/tx/' + hex;
    } else {
      if (f.kills === 6 && $('score').textContent !== '6 / 6') notice('clear');
      $('score').textContent = `${f.kills} / 6`;
    }
    lastShown = f.no;
  }
  function tick(ts) {
    requestAnimationFrame(tick);
    if (page || paused || ts < nextAt || !queue.length) return;
    const fps = current.watchOnly ? DEMO_FPS : (Ton.hasKey() ? 25 : 15) * (queue.length > 4 ? 3 : queue.length > 1 ? 1.5 : 1);
    if (ts - nextAt > 1000 / fps) nextAt = ts;
    nextAt += 1000 / fps;
    draw(queue.shift());
  }
  requestAnimationFrame(tick);

  // Visible viewers renew one shared on-chain budget. Cancelling also drops a VIEW
  // waiting behind a keyless poll, without stopping anybody else's demo.
  let watcher;
  function syncDemo() {
    clearInterval(viewTimer);
    watcher?.abort();
    if (!current.watchOnly || !pollTimer || paused || page || document.hidden) return;
    watcher = new AbortController();
    const {signal} = watcher;
    let pending = false;
    async function renew() {
      if (pending || signal.aborted) return;
      pending = true;
      try { await Ton.view(demo, signal); }
      catch (e) {
        if (!signal.aborted && e.message !== 'exit 132') status('off');
      } finally { pending = false; }
    }
    renew();
    viewTimer = setInterval(renew, 3500);
  }
  function endSession() {
    session.abort();
    session = new AbortController();
    clearTimeout(pollTimer);
    pollTimer = null;
    syncDemo();
    playTimers.forEach(clearInterval);
    playTimers = [];
    release();
    sent = []; pending = [];
    readDue = false;
    queuedFrames = 0;
    lastLt = lastShown = nextAt = 0;
    queue = [];
    connected = 'wait';
  }
  async function readFrames(sv, signal) {
    const history = !lastLt;
    const txs = await Ton.transactions(sv, lastLt, signal);
    if (signal.aborted) return;
    for (const tx of txs) {
      if (Number(tx.lt) <= lastLt) continue;
      lastLt = Number(tx.lt);
      if (!sv.watchOnly) landed(Ton.commandId(tx));
      const f = Ton.frame(tx);
      if (f && f.no > (queue.at(-1)?.no || lastShown)) {
        queue.push(f);
        if (!sv.watchOnly) queuedFrames = f.queued;
      }
    }
    if (history) queue = queue.slice(-4 * DEMO_FPS);
    if (sv.watchOnly && queue.length > 10 * DEMO_FPS) queue = queue.slice(-6 * DEMO_FPS);
    if (lastShown || queue.length) status('on');
  }
  function startPoll() {
    const {signal} = session;
    const sv = current;
    let failures = 0;
    async function read() {
      // The input loop schedules its own reads when every request costs a slot.
      if (signal.aborted || (!sv.watchOnly && !Ton.hasKey())) return;
      let delay = Ton.hasKey() ? (sv.watchOnly ? 650 : 320) : 1100;
      if (!paused && !page && !document.hidden) {
        try {
          await readFrames(sv, signal);
          if (signal.aborted) return;
          failures = 0;
        } catch {
          if (signal.aborted) return;
          status('off');
          delay = Math.min(8000, 1000 * 2 ** (++failures));
        }
      }
      pollTimer = setTimeout(read, delay);
    }
    pollTimer = setTimeout(read, 0);
    syncDemo();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !current.watchOnly && !page) showPanel('pause-menu');
    syncDemo();
  });

  // RSET resets the level but emits no frame. Wait for its confirmation and
  // request one stationary tick so a fresh game is visible without pressing a key.
  async function enter(sv, state, signal) {
    const id = Math.max(state.batch, sv.submitted || 0) + 1;
    let lt = state.lt;
    for (const reset of [true, false]) {
      const batch = reset ? id : id + 1;
      let confirmed = false;
      for (let attempt = 0; attempt < 6 && !confirmed; attempt++) {
        signal.throwIfAborted();
        if (attempt === 0 || attempt === 3) {
          if (reset) await Ton.reset(sv, batch, signal);
          else await Ton.inputs(sv, batch, [[0,0,0,0]], signal, attempt > 0);
        }
        if (Ton.hasKey()) await new Promise(resolve => setTimeout(resolve, 600));
        const txs = await Ton.transactions(sv, lt, signal);
        signal.throwIfAborted();
        for (const tx of txs) {
          lt = Number(tx.lt);
          if (Ton.commandId(tx, reset ? Ton.RESET : undefined) !== batch) continue;
          confirmed = true;
          sv.own = sv.submitted = batch;
          if (!reset) {
            const f = Ton.frame(tx);
            if (!f) throw new Error('network');
            lastLt = lt;
            lastAck = batch;
            return f;
          }
          break;
        }
      }
      if (!confirmed) throw new Error('network');
    }
  }
  async function startGame(restart = false) {
    const requested = restart ? current : choice;
    endSession();
    const {signal} = session;
    paused = false;
    $('join-status').textContent = t('finding');
    $('briefing').textContent = t(touch ? 'touchHelp' : 'keysHelp');
    showPanel('joining');
    try {
      const candidates = requested ? [requested] : servers.filter(s => s.number);
      const states = await Ton.states(candidates, signal);
      signal.throwIfAborted();
      const free = candidates.map((sv,i) => ({sv, state:states[i]})).filter(({sv,state}) => available(sv,state));
      if (!free.length) throw new Error(!states.some(Boolean) ? 'network' : requested ? 'taken' : 'full');
      const {sv,state} = free[Math.floor(Math.random()*free.length)];
      $('join-status').textContent = `${t('entering')} ${number(sv)}…`;
      const first = await enter(sv, state, signal);
      signal.throwIfAborted();
      current = sv;
      connected = 'on';
      updateUI();
      showPanel('');
      draw(first);
      startPoll();
      lastSend = -Infinity;
      holdUntil = 0;
      sending = false;
      playTimers = [setInterval(sample, 100), setInterval(ack, Ton.hasKey() ? 3000 : 16000)];
    } catch (e) {
      if (signal.aborted) return;
      $('problem').textContent = t(['full','taken'].includes(e.message) ? e.message : 'network');
      showPanel('failure');
    }
  }
  $('play').onclick = $('retry').onclick = () => startGame();
  $('confirm-reset').onclick = () => startGame(true);

  // Sample controls at 10 Hz. Batches are ordered by the contract and acknowledged
  // by the confirmed transactions; resend a missing one once with a fresh nonce.
  const bindings = {ArrowUp:'fwd',KeyW:'fwd',ArrowDown:'back',KeyS:'back',ArrowLeft:'left',ArrowRight:'right',
    KeyA:'sleft',KeyD:'sright',Space:'fire',ControlLeft:'fire'};
  const held = new Set(), taps = new Set(), pointers = new Map();
  let pending = [], sent = [], lastAck = 0, lastSend = 0, holdUntil = 0, sending = false;
  let readDue = false, queuedFrames = 0;
  let fireEdge = false, cooldown = 0, tail = 0, stickId = null;
  const active = () => !current.watchOnly && !page && !document.hidden;
  function release() {
    held.clear(); taps.clear(); pointers.clear();
    fireEdge = false; cooldown = tail = 0;
    stickId = null;
    $('knob').style.transform = '';
  }
  function onKey(e, down) {
    const key = bindings[e.code];
    if (!key || !active() || e.metaKey || e.altKey || e.target.closest('button,a,input,select')) return;
    e.preventDefault();
    if (down && key === 'fire' && !held.has('fire')) fireEdge = true;
    if (down) { held.add(key); taps.add(key); } else held.delete(key);
  }
  window.addEventListener('keydown', e => onKey(e, true));
  window.addEventListener('keyup', e => onKey(e, false));
  window.addEventListener('blur', release);
  // Keep taps shorter than the 100 ms input interval for one movement sample.
  const pressed = key => held.has(key) || taps.has(key);
  function sample() {
    if (!active()) return;
    const turn = (pressed('left') - pressed('right')) * 12;
    const fwd = (pressed('fwd') - pressed('back')) * 2;
    const side = (pressed('sright') - pressed('sleft')) * 2;
    taps.clear();
    const keyless = !Ton.hasKey();
    const fire = fireEdge || (held.has('fire') && --cooldown <= 0);
    if (fire) { fireEdge = false; cooldown = 4; tail = 24; }
    else if (fwd || side || (!keyless && turn)) tail = Math.max(tail, keyless ? 1 : 2);
    if (fire || turn || fwd || side || tail > 0) {
      pending.push([turn, fwd, side, fire ? 1 : 0]);
      if (!fire && !(turn || fwd || side)) tail--;
      if (pending.length > 40) pending.shift();
    }
    const now = performance.now();
    if (sending || now < holdUntil) return;
    const missing = sent.find(batch => !batch.landed);
    const retry = missing && !missing.resent && now - missing.at > (keyless ? 6000 : 1800);
    if (keyless) {
      // One shared 1 req/s budget. Take samples right up to the actual send slot;
      // the next slot always goes to the frame read, even while a key is held.
      if (!Ton.ready()) return;
      const canSend = retry || (pending.length && sent.length < 6);
      if (readDue || (!canSend && (sent.length || queuedFrames))) {
        if (now - lastSend >= READ_AFTER_SEND_MS) pollAfterInput();
        return;
      }
    } else if (now - lastSend < (current.relays?.length ? 300 : 500)) return;
    if (retry) {
      missing.resent = true;
      sendBatch(missing);
    } else if (pending.length && sent.length < 6) {
      const batch = {id:lastAck + sent.length + 1, inputs:pending.splice(0,29), at:now};
      // Include the idle ticks that settle the gun or animate a kill in the same
      // message. Otherwise a single tap would consume a second send/read cycle.
      if (keyless && !pending.length) {
        while (tail > 0 && batch.inputs.length < 29) {
          batch.inputs.push([0,0,0,0]);
          tail--;
        }
      }
      sent.push(batch);
      sendBatch(batch);
    }
  }
  async function pollAfterInput() {
    const {signal} = session;
    sending = true;
    try {
      await readFrames(current, signal);
      if (!signal.aborted) readDue = false;
    } catch {
      if (signal.aborted) return;
      status('off');
      holdUntil = performance.now() + 1500;
    } finally { if (!signal.aborted) sending = false; }
  }
  async function sendBatch(batch) {
    const {signal} = session;
    sending = true;
    lastSend = performance.now();
    try {
      await Ton.inputs(current, batch.id, batch.inputs, signal, batch.resent);
      if (signal.aborted) return;
      readDue = !Ton.hasKey();
      current.submitted = Math.max(current.submitted, batch.id);
    } catch {
      if (signal.aborted) return;
      if (!batch.resent && sent.includes(batch)) {
        sent = sent.filter(other => other !== batch);
        pending.unshift(...batch.inputs);
      }
      holdUntil = performance.now() + 1500;
      status('off');
    } finally { if (!signal.aborted) sending = false; }
  }
  function landed(id) {
    const batch = sent.find(b => b.id === id);
    if (!batch) return;
    batch.landed = true;
    while (sent[0]?.landed && sent[0].id === lastAck + 1) lastAck = sent.shift().id;
    current.own = lastAck;
    holdUntil = 0;
  }
  async function ack() {
    if (!active() || !sent.length) return;
    if (!Ton.hasKey() && (sending || readDue || performance.now() - sent[0].at < 12000)) return;
    const {signal} = session;
    try {
      const id = await Ton.lastBatch(current, signal);
      if (signal.aborted || id <= lastAck) return;
      lastAck = id;
      sent = sent.filter(b => b.id > id);
      current.own = id;
      holdUntil = 0;
    } catch { /* The next poll can still confirm the batch. */ }
  }

  // Touch: stick to move, left/right half of the picture to turn, pistol or button to fire.
  const stick = $('stick');
  function stickMove(e) {
    if (e.pointerId !== stickId) return;
    const r = stick.getBoundingClientRect();
    let dx = 2 * (e.clientX - r.left) / r.width - 1, dy = 2 * (e.clientY - r.top) / r.height - 1;
    const len = Math.max(1, Math.hypot(dx, dy));
    dx /= len; dy /= len;
    $('knob').style.transform = `translate(${dx * 100}%,${dy * 100}%)`;
    for (const k of ['fwd','back','sleft','sright']) held.delete(k);
    if (dy < -.35) held.add('fwd'); else if (dy > .35) held.add('back');
    if (dx < -.45) held.add('sleft'); else if (dx > .45) held.add('sright');
  }
  stick.onpointerdown = e => {
    if (!active()) return;
    stickId = e.pointerId;
    stick.setPointerCapture(stickId);
    stickMove(e);
  };
  stick.onpointermove = stickMove;
  stick.onlostpointercapture = e => {
    if (stickId !== e.pointerId) return;
    stickId = null; $('knob').style.transform = '';
    for (const k of ['fwd','back','sleft','sright']) held.delete(k);
  };
  for (const target of [canvas, $('fire'), $('left'), $('right')]) {
    target.onpointerdown = e => {
      if (!active()) return;
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const x = (e.clientX-r.left)/r.width, y = (e.clientY-r.top)/r.height;
      const key = target !== canvas ? target.id :
        e.pointerType === 'mouse' || (x>.33 && x<.64 && y>.55) ? 'fire' : x < .5 ? 'left' : 'right';
      target.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, key);
      held.add(key);
      taps.add(key);
      if (key === 'fire') fireEdge = true;
    };
    target.onlostpointercapture = e => {
      const key = pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if (![...pointers.values()].includes(key)) held.delete(key);
    };
  }

  updateUI();
  startPoll();
})();

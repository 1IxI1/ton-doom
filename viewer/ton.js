// Testnet transport. One shared request queue for reads and inputs in keyless mode.
const Ton = (() => {
  const url = 'https://testnet.toncenter.com/api/v3/';
  const TICK = 0x444f4f4d, RESET = 0x52534554, VIEW = 0x56494557, FRAME = 0x4652414d;
  const jobs = [];
  let busy = false, next = 0;
  let key = window.DOOM_CONFIG?.key || '';
  const hasKey = () => !!key;

  function pump() {
    if (busy || !jobs.length) return;
    busy = true;
    setTimeout(async () => {
      const job = jobs.shift();
      if (!job.signal?.aborted) next = performance.now() + 1200;
      try { job.resolve(await job.fn()); } catch (e) { job.reject(e); }
      busy = false;
      pump();
    }, Math.max(0, next - performance.now()));
  }

  function request(path, body, signal, priority = 1) {
    async function fn() {
      signal?.throwIfAborted();
      const headers = {};
      if (key) headers['X-API-Key'] = key;
      if (body) headers['Content-Type'] = 'application/json';
      const timeout = new AbortController();
      const cancel = () => timeout.abort();
      const timer = setTimeout(cancel, 12000);
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        const res = await fetch(url + path, {
          method: body ? 'POST' : 'GET', body: JSON.stringify(body), headers,
          signal: timeout.signal, cache: 'no-store', redirect: 'error',
        });
        if (res.ok) return await res.json();
        if ((res.status === 401 || res.status === 403) && key && headers['X-API-Key'] === key) {
          key = '';
          window.dispatchEvent(new Event('keyrejected'));
          return fn();
        }
        const exit = /exitcode=(\d+)/i.exec(await res.text());
        throw new Error(exit ? `exit ${exit[1]}` : `HTTP ${res.status}`);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
      }
    }
    if (hasKey()) return fn();
    return new Promise((resolve, reject) => {
      jobs.push({ fn, resolve, reject, signal, priority });
      jobs.sort((a, b) => b.priority - a.priority);
      pump();
    });
  }

  // Read all four play servers in one request. Parse only the shared Storage header
  // (contracts/Doom.tolk); a missing/invalid response must never mark a server free.
  async function states(servers, signal) {
    const params = new URLSearchParams({ include_boc: 'true' });
    for (const sv of servers) params.append('address', sv.addr);
    const { accounts } = await request('accountStates?' + params, undefined, signal, 2);
    return servers.map(sv => {
      const raw = Boc.beginCell().storeAddress(sv.addr).endCell().beginParse().loadAddress();
      const row = accounts.find(a => a.address.toLowerCase() === raw);
      if (row?.status !== 'active' || !row.data_boc || Number(row.balance) <= 400000000) return null;
      try {
        const s = Boc.parse(Boc.fromBase64(row.data_boc)).beginParse();
        s.skipBits(32 + 32 + 32 + 16);
        const batch = s.loadUint(32);
        s.skipBits(8 + 1 + 1);
        s.loadAddress();
        const auto = s.loadUint(1);
        s.skipBits(8 + 32);
        const lastStep = s.loadUint(32);
        return { batch, auto, lastStep, lt: Number(row.last_transaction_lt) };
      } catch { return null; }
    });
  }

  async function lastBatch(sv, signal) {
    const r = await request('runGetMethod', {address: sv.addr, method: 'lastBatch', stack: []}, signal);
    return parseInt(r.stack[0].value, 16);
  }

  async function transactions(sv, after, signal) {
    const desc = sv.watchOnly || !after;
    const params = new URLSearchParams({ account: sv.addr, sort: desc ? 'desc' : 'asc', limit: after ? 120 : 60 });
    if (after) params.set('start_lt', String(after + 1));
    const r = await request('transactions?' + params, undefined, signal);
    return desc ? r.transactions.reverse() : r.transactions;
  }

  const slice = msg => Boc.parse(Boc.fromBase64(msg.message_content.body)).beginParse();
  function commandId(tx, opcode = TICK) {
    if (tx.description?.aborted) return null;
    try {
      const s = slice(tx.in_msg);
      return s.loadUint(32) === opcode ? s.loadUint(32) : null;
    } catch { return null; }
  }
  function frame(tx) {
    for (const msg of tx.out_msgs || []) {
      if (msg.destination || !msg.message_content?.body) continue;
      const s = slice(msg);
      if (s.loadUint(32) !== FRAME) continue;
      const no = s.loadUint(32), w = s.loadUint(16), h = s.loadUint(16);
      if (w !== 80 || h !== 120) continue;
      s.skipBits(32 + 32 + 16 + 16 + 8 + 16);
      const kills = s.remainingBits >= 8 ? s.loadUint(8) : 0;
      const columns = [];
      let c = s.loadRef();
      while (c && columns.length < w) {
        const col = c.beginParse();
        while (col.remainingBits >= h && columns.length < w) columns.push(col.loadBits(h));
        c = col.remainingRefs ? col.loadRef() : null;
      }
      if (columns.length === w) return { no, w, h, columns, kills, hash: tx.hash };
    }
    return null;
  }

  // The relay needs the destination first; VIEW goes directly to the demo.
  function send(sv, payload, signal, priority = 3) {
    const relay = sv.relays?.length ? sv.relays[sv.nextRelay++ % sv.relays.length] : null;
    const b = Boc.beginCell();
    if (relay) b.storeAddress(sv.addr);
    const msg = Boc.beginCell().storeUint(2, 2).storeUint(0, 2).storeAddress(relay || sv.addr)
      .storeCoins(0).storeBit(0).storeBit(1).storeRef(payload(b).endCell()).endCell();
    return request('message', { boc: Boc.toBase64(Boc.serialize(msg)) }, signal, priority);
  }
  function inputs(sv, id, samples, signal, resend = false) {
    return send(sv, b => {
      b.storeUint(TICK, 32).storeUint(id, 32).storeUint(samples.length, 8);
      for (const [t,f,s,fire] of samples) b.storeInt(t, 8).storeInt(f, 8).storeInt(s, 8).storeUint(fire, 8);
      if (resend) b.storeUint((Math.random() * 0xffffffff) >>> 0, 32);
      return b;
    }, signal, resend ? 2 : 3);
  }
  function reset(sv, id, signal) {
    return send(sv, b => b.storeUint(RESET, 32).storeUint(id, 32)
      .storeInt(1056 << 16, 32).storeInt(-3616 << 16, 32).storeUint(128, 16), signal);
  }
  function view(sv, signal) {
    return send(sv, b => b.storeUint(VIEW, 32).storeUint(Math.floor(Date.now() / 1000), 32), signal, 2);
  }
  return { states, transactions, lastBatch, commandId, frame, inputs, reset, view, RESET,
    hasKey, setKey: value => { key = value.trim(); } };
})();

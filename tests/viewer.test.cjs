// node --test tests/viewer.test.cjs — no browser, network or wallet required.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Boc = require('../viewer/boc.js');
const {demo, servers} = require('../assets/servers.json');
const source = fs.readFileSync(require.resolve('../viewer/ton.js'), 'utf8');
const raw = addr => Boc.beginCell().storeAddress(addr).endCell().beginParse().loadAddress();
const encode = cell => Boc.toBase64(Boc.serialize(cell));

function client(reply) {
  const fetch = async (url, opts) => ({ok: true, json: () => reply(new URL(url), opts)});
  return vm.runInNewContext(source + '\nTon', {
    Boc, window: {}, AbortController, URLSearchParams, fetch, performance, setTimeout, clearTimeout,
  });
}

test('one snapshot request matches servers by address and leaves missing accounts unavailable', async () => {
  const data = Boc.beginCell().storeUint(0, 112).storeUint(50, 32).storeUint(0, 10)
    .storeAddress(demo.addr).storeBit(0).storeUint(0, 40).storeUint(12345, 32).endCell();
  const ton = client(url => {
    assert.deepEqual(url.searchParams.getAll('address'), servers.map(s => s.addr));
    const row = {status:'active', balance:'1000000000', data_boc:encode(data), last_transaction_lt:'100'};
    return {accounts:[
      {...row, address:raw(servers[2].addr), status:'frozen'},
      {...row, address:raw(servers[1].addr).toUpperCase()},
      {...row, address:raw(servers[0].addr), balance:'1'},
    ]};
  });
  const states = await ton.states(servers);
  // Bring objects created in the browser VM into this test's realm.
  assert.deepEqual(structuredClone(states), [null, {batch:50, auto:0, lastStep:12345, lt:100}, null, null]);
});

test('the demo renews directly; reset and the first stationary tick go through play relays', async () => {
  const sv = {...servers[0], nextRelay:0};
  const messages = [];
  const ton = client((url, opts) => {
    assert.equal(url.href, 'https://testnet.toncenter.com/api/v3/message');
    const root = Boc.parse(Boc.fromBase64(JSON.parse(opts.body).boc));
    const addr = root.beginParse().skipBits(4).loadAddress();
    messages.push({addr, body:root.refs[0].beginParse()});
  });
  ton.setKey('fixture');
  await ton.view(demo);
  await ton.reset(sv, 7);
  await ton.inputs(sv, 8, [[0,0,0,0]]);
  const [view, reset, tick] = messages;
  assert.equal(view.addr, raw(demo.addr));
  assert.equal(view.body.loadUint(32), 0x56494557);
  assert.equal(view.body.remainingBits, 32);
  assert.equal(reset.addr, raw(sv.relays[0]));
  assert.equal(tick.addr, raw(sv.relays[1]));
  for (const msg of [reset,tick]) assert.equal(msg.body.loadAddress(), raw(sv.addr));
  assert.equal(reset.body.loadUint(32), 0x52534554);
  assert.equal(reset.body.loadUint(32), 7);
  assert.equal(tick.body.loadUint(32), 0x444f4f4d);
  assert.equal(tick.body.loadUint(32), 8);
  assert.equal(tick.body.loadUint(8), 1);
  assert.equal(tick.body.loadUint(32), 0);
});

test('a cancelled keyless request never reaches the network', async () => {
  const controller = new AbortController();
  let requests = 0;
  const ton = client(() => requests++);
  const pending = ton.view(demo, controller.signal);
  controller.abort();
  await assert.rejects(pending, {name:'AbortError'});
  assert.equal(requests, 0);
});

test('polling preserves frame order, kills and transaction identity for the explorer link', async () => {
  let next;
  for (let i=0; i<10; i++) {
    const b = Boc.beginCell().storeUint(1, 960);
    if (next) b.storeRef(next);
    next = b.endCell();
  }
  const body = encode(Boc.beginCell().storeUint(0x4652414d,32).storeUint(12,32)
    .storeUint(80,16).storeUint(120,16).storeUint(0,120).storeUint(3,8).storeRef(next).endCell());
  const ton = client(url => {
    assert.equal(url.searchParams.get('sort'), 'desc');
    assert.equal(url.searchParams.get('start_lt'), '101');
    return {transactions:[{lt:103,hash:'example',out_msgs:[{message_content:{body}}]},{lt:102}]};
  });
  const txs = await ton.transactions({...demo,watchOnly:true},100);
  assert.equal(txs[0].lt,102);
  const frame = ton.frame(txs[1]);
  assert.equal(frame.columns.length,80);
  assert.equal(frame.kills,3);
  assert.equal(frame.no,12);
  assert.equal(frame.hash,'example');
});

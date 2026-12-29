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

test('long holds and retries fit a cell and preserve all inputs at the relay boundary', async () => {
  const sv = {...servers[0], nextRelay:0};
  const sent = [];
  const ton = client((url, opts) => {
    const root = Boc.parse(Boc.fromBase64(JSON.parse(opts.body).boc));
    sent.push({target:root.beginParse().skipBits(4).loadAddress(), body:root.refs[0]});
  });
  ton.setKey('fixture');
  for (const n of [20,21,25,29]) {
    const inputs = Array.from({length:n}, (_, i) => [12,2,-2,i%2]);
    for (const retry of [false,true]) {
      await ton.inputs(sv,n,inputs,undefined,retry);
      const {target,body} = sent.at(-1);
      assert.ok(body.nbits <= 1023);
      const s = body.beginParse();
      if (n <= 20) {
        assert.notEqual(target,raw(sv.addr));
        assert.equal(s.loadAddress(),raw(sv.addr));
      } else assert.equal(target,raw(sv.addr));
      assert.equal(s.loadUint(32),0x444f4f4d);
      assert.equal(s.loadUint(32),n);
      assert.equal(s.loadUint(8),n);
      for (const input of inputs) {
        assert.deepEqual([s.loadInt(8),s.loadInt(8),s.loadInt(8),s.loadUint(8)],input);
      }
      assert.equal(s.remainingBits,retry ? 16 : 0);
    }
  }
  assert.throws(() => ton.inputs(sv,1,Array(30)), /Invalid input count/);
});

test('keyless play reads newer raw transactions in order and recognizes the relay acknowledgement', async () => {
  const command = encode(Boc.beginCell().storeUint(0x444f4f4d,32).storeUint(17,32).endCell());
  const ton = client(url => {
    assert.equal(url.pathname, '/api/v2/getTransactions');
    assert.equal(url.searchParams.get('address'), servers[0].addr);
    assert.equal(url.searchParams.get('to_lt'), '100');
    return {ok:true, result:[103,101,100].map(lt => ({
      transaction_id:{ lt:String(lt), hash:`hash${lt}` },
      in_msg:{msg_data:{body:command}},
      out_msgs:[{destination:'', msg_data:{body:'out'}}],
    }))};
  });
  const txs = await ton.transactions(servers[0],100);
  assert.deepEqual(txs.map(tx => tx.lt), ['101','103']);
  assert.equal(ton.commandId(txs[0]), 17);
  assert.equal(txs[1].out_msgs[0].message_content.body, 'out');
  assert.equal(ton.ready(), false);
});

test('a full raw page falls back to forward pagination without skipping any LTs', async () => {
  const paths = [];
  const ton = client(url => {
    paths.push(url.pathname);
    if (paths.length === 1) return {ok:true, result:Array(64).fill({})};
    assert.equal(url.searchParams.get('start_lt'), '201');
    assert.equal(url.searchParams.get('sort'), 'asc');
    return {transactions:[{lt:201}]};
  });
  assert.deepEqual(await ton.transactions(servers[0],200), [{lt:201}]);
  assert.deepEqual(paths, ['/api/v2/getTransactions','/api/v3/transactions']);
});

test('polling preserves frame order, kills and transaction identity for the explorer link', async () => {
  let next;
  for (let i=0; i<10; i++) {
    const b = Boc.beginCell().storeUint(1, 960);
    if (next) b.storeRef(next);
    next = b.endCell();
  }
  const body = encode(Boc.beginCell().storeUint(0x4652414d,32).storeUint(12,32)
    .storeUint(80,16).storeUint(120,16).storeUint(0,104).storeUint(9,16).storeUint(3,8).storeRef(next).endCell());
  const ton = client(url => {
    assert.equal(url.searchParams.get('sort'), 'desc');
    assert.equal(url.searchParams.get('start_lt'), '101');
    return {transactions:[{lt:103,hash:'example',out_msgs:[{message_content:{body}}]},{lt:102}]};
  });
  const txs = await ton.transactions({...demo,watchOnly:true},100);
  assert.equal(txs[0].lt,102);
  const frame = ton.frame(txs[1]);
  assert.equal(frame.columns.length,80);
  assert.equal(frame.queued,9);
  assert.equal(frame.kills,3);
  assert.equal(frame.no,12);
  assert.equal(frame.hash,'example');
});

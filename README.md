<p align="center"><img src="viewer/logo.png" alt="Doom on TON" width="246"></p>

# Doom on TON

![Doom E1M1 rendered on-chain, played back live from testnet](docs/demo.gif)

*Live playback from testnet: every frame is rendered by the smart contract in the TVM and read back
from the chain by the viewer (right); on the left, the frame transactions arriving in the explorer
([mp4](docs/demo.mp4)). **[Play DOOM on TON](https://1ixi1.github.io/ton-doom/)** — choose **New game**.
The game picks a free server and starts you at the hangar entrance. Move with WASD, turn with the left/right
arrows and fire with Space. Press Esc for the menu, including **Restart level**, or F for fullscreen.
On a phone use the stick, hold either side of the picture to turn, and tap Fire. Open the page to watch
the 15 fps AI demo.*

Doom E1M1 rendered **inside the TVM** on TON testnet. The smart contract keeps the player state and the
level's BSP tree, receives player inputs as external messages, renders 1-bit frames on-chain and emits
each frame as an external-out message. The browser polls TON Center for confirmed transactions.
Click the diagram under the menu to inspect the current frame on Tonscan.

The TVM renders every frame. In the demo the AI also decides where to move and when to shoot.
Viewers only signal that someone is watching.

Live AI demo on Tonscan (testnet): [`kQBeNVI4qNTVo65k3PHlhkqh7K3MvK74927XWzOXpSDJekU6`](https://testnet.tonscan.org/address/kQBeNVI4qNTVo65k3PHlhkqh7K3MvK74927XWzOXpSDJekU6).
The demo and four play servers are listed in `assets/servers.json`.

## How it works

```
 inputs (4 bytes/frame) or VIEW ───▶ Doom.tolk ──┬─▶ FrameEvent (ext-out, 80x120 1-bit)  ──▶ toncenter ──▶ viewer
                                       ▲          └─▶ Continue (internal to itself, 0.1 TON)
                                       └──────────────────┘   one frame per transaction, up to ~10 per block
```

* `contracts/Doom.tolk` — the renderer (Tolk 1.4.2). Doom's algorithm: front-to-back BSP walk,
  bbox culling, solid-column mask, per-column wall/portal drawing with ceiling/floor clips packed into a
  257-bit integer per screen column, ordered dithering by distance and sector light.
  `contracts/render-asm.tolk` — the hot column loops as hand-written TVM assembly, generated and verified
  by `tools/asmgen.py` + `tools/stacksim.py`.
* External `DOOM` message: `op:32 batchId:32 count:8 (turn:int8 fwd:int8 side:int8 flags:uint8) x count`
  (flags bit 0 = fire). Batch ids are consecutive: `lastBatch + 1` is applied at once, batches that arrive
  ahead of it (same block, random order) wait in a 3-slot reorder buffer, and when the buffer is full or
  the oldest waited 2 s the batches before it are declared lost and skipped, like a game over UDP; old or
  duplicate ids are rejected before `ACCEPT` (free). Inputs are queued in the contract state; every
  transaction pops one input, moves the player (blockmap collisions, sliding along walls like Doom),
  renders and emits the frame, then sends itself a `CONT` message if the queue is not empty. Frames
  therefore continue across blocks at up to the block gas limit (~10 frames per 0.4 s block).
* **Input relays** (`contracts/Relay.tolk`): the mempool caps pending external messages per address and
  sometimes never delivers one, which made a player's input stream stall. A relay takes an external
  `dest:address` + command and forwards the command to that address as an internal message (same block,
  no extra latency); the Doom contract accepts the same commands from internal messages. The viewer sends
  batches to 50 relays in turn (`scripts/deploy-relays.tolk` deploys them with the same top address bits
  as the Doom contract, so a shard split keeps them together). Testnet toy: any destination, no signature.
* A gas guard keeps every transaction under 1M gas: when the budget (900k for rendering) is hit, the frame
  is emitted partial (`flags & 1`, far walls or sprites missing) instead of failing. Busy hangar views with
  several targets in sight are partial about a quarter of the time.
* **AI demo on demand** (`DOOM_DEMO=1` at deployment): a visible, unpaused viewer sends
  `VIEW` (`0x56494557`, `sentAt:uint32` Unix seconds) every 3.5 s. The contract replenishes a single shared
  budget at 15 frames per elapsed **blockchain** second. It starts with at most 90 frames and caps the
  remaining work at 90, even after long idle periods. A frame consumes one unit even if it bounces.
  Blocks deliver frames in bursts; the viewer buffers them and plays at 15 fps with or without an API key.
  Closing the last viewer lets the batch finish and the demo goes idle. Anyone can send `VIEW` on testnet;
  a client that keeps sending requests can keep the demo running. Replays, stale timestamps, renewals
  less than two chain seconds apart and commands for a play server are rejected before `ACCEPT`.
  `demoState()` returns (fps, last renewal time, frames remaining). Rendering stops at the 0.4 GRAM reserve.
* **Wanderer AI on-chain**: three probes (ahead, ±45°) against a Doom-style blockmap of blocking lines,
  turning on the spot when blocked, steering away from walls while walking, a little random drift (LCG in
  state). `tools/ai.py` + `tools/blockmap.py` are the bit-exact reference. Ordinary play deployments retain
  the optional uncapped `STRT` / `STOP` controls.
* **Pistol**: the weapon sprite (PISGA0 + muzzle flash PISFA0 from the WAD, downscaled and dithered by
  `tools/sprites.py`, stored in the level cell) is composited over every frame on-chain; it bobs while
  walking and fires now and then (a two-frame flash when the state LCG hits 1/64). No ammo.
* **Targets** (`tools/monsters.py`): six imps stand in the hangar. A shot hits the nearest living one within
  20 map units of the view axis and not behind a wall; six hits kill it (pain frame, five death frames,
  the corpse stays). Sprites (TROO from the WAD, 7 frames x 9 scales, dithered with a black outline) are
  drawn *inside* the BSP walk when their subsector is visited: front to back, into the still-open rows of
  their columns, so nearer walls hide them and they hide farther walls without a depth buffer. About 6k gas
  per visible sprite plus ~0.7k per column; sprites are skipped when the gas budget runs low.
* `tools/render.py` — the reference renderer in Python, bit-exact with the contract (the tests compare
  frame hashes). `tools/golden.py` builds golden frames, `tools/level_encode.py` packs E1M1 into cells,
  `tools/wad.py` parses the WAD, `tools/boc.py` is a dependency-free BOC/cell library.
* `viewer/index.html` — English and Russian menus. **Server → Auto** chooses among four public play
  contracts, listed in `viewer/servers.js` (generated from `assets/servers.json`). Availability is checked
  again on entry. Two minutes without movement counts as free; there is no exclusive lock. Starting a
  game sends `RSET`, waits for confirmation, then requests one stationary frame.
* `viewer/ton.js` handles confirmed REST polling, server state and the shared request queue. The menu
  initially shows [demo frame 11](https://testnet.tonscan.org/tx/270f90f7f6358aaf452a03fd57b4919eac03136e4a888d2d528eccb78efca2e7)
  until the first frames arrive. `viewer/viewer.js` samples input at 10 Hz with double steps. Batches
  of up to 20 inputs use a relay. Longer batches (up to 29) go straight to the game contract so the
  message still fits one cell, including a retry nonce. Without a key, [TON Center limits requests
  to one per second](https://docs.ton.org/api/rate-limit). The client alternates input batches with frame
  reads, and stops polling once all commands and frames are accounted for. It reads recent play frames
  from the [v2 liteserver API](https://docs.ton.org/api/v2/transactions/get-transactions) and falls back
  to the v3 indexer for long gaps. The demo and keyed play use v3. An optional TON Center testnet key
  under **Options** speeds up play. A key entered in the menu lives only in memory until reload.
* `tools/doom.py` — CLI: send inputs, run the autopilot demo feeder, dump frames as PNG.

## Running

```bash
acton build && acton test                  # emulator: golden-frame tests, gas numbers
node --test tests/viewer.test.cjs          # browser transport and frame decoding, offline
acton run deploy-testnet                   # deploy (wallet main-w9), prints DOOM_ADDRESS and a Tonscan link
DOOM_DEMO=1 acton run deploy-testnet       # dedicated watch-only server
# After changing demo.addr in assets/servers.json, regenerate the public server list:
python3 tools/servers_config.py
acton script scripts/topup.tolk --net testnet --explorer tonscan <addr> 50000  # scripts/withdraw.tolk takes it back
DOOM_ADDRESS=<addr> RELAY_COUNT=50 RELAY_GRAMS=100 acton script scripts/deploy-relays.tolk --net testnet --explorer tonscan
python3 tools/doom.py start                        # uncapped AI on a play server only (stop: doom.py stop)
python3 tools/doom.py demo --rate 25 --batch 29   # feed the scripted E1M1 walk (address from .env)
python3 tools/viewer_config.py && open viewer/index.html   # viewer config (address, key) from .env
```

`.env` (not committed) holds `TONCENTER_TESTNET_API_KEY=...`, `DOOM_ADDRESS=...` (printed by the deploy
script) and, for play mode, `DOOM_RELAYS=a,b,c` (printed by `scripts/deploy-relays.tolk`). Needs `assets/doom1.wad` (shareware; `python3 tools/wad.py assets/doom1.wad E1M1 --json assets/e1m1.json`,
then `python3 tools/level_encode.py assets/e1m1.json assets/e1m1-level.boc` packs the level, blockmap and sprite).

## Numbers (testnet, 80x120 shown at 4:3)

* ~700k gas per frame on average, max ~980k (guarded); ~0.05 TON per frame. Vertical resolution is free (cost is per column).
* Frame latency depends on block time, indexing and the polling interval.
* External messages to one address are rate-limited by the mempool (~30 per 10 s), hence batches of
  20–40 inputs per external and the self-message chain for rendering.

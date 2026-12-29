// Deploy the Doom contract with the E1M1 level data.
//   acton script scripts/deploy.tolk                 -> local emulation (dry run)
//   acton script scripts/deploy.tolk --net testnet   -> testnet, paid by the global wallet "main-w9"
// Set DOOM_DEMO=1 to deploy the 15 fps watch-only demo instead of a play server.
import "@acton/io"
import "@acton/fs"
import "@acton/boc"
import "@acton/env"
import "@acton/build"
import "@acton/emulation/network"
import "@acton/emulation/scripts"
import "@acton/testing/assert"

import "@contracts/Doom"

// level root ref3 = assets: ref0 gun, ref1 monster sprites, ref2 initial monsters (tools/level_encode.py)
fun initialMonsters(level: cell): cell {
    return level.beginParse().refAt(3).beginParse().refAt(2);
}

fun main() {
    val walletName = env<string>("DOOM_WALLET") ?? "main-w9";
    val wallet = scripts.wallet(walletName);
    println("wallet: {} ({}) broadcasting={}", wallet.address, walletName, net.isBroadcasting());

    val bytes = fs.readBytes("assets/e1m1-level.boc");
    if (bytes == null) {
        Assert.fail("assets/e1m1-level.boc not found (run: python3 tools/level_encode.py assets/e1m1.json assets/e1m1-level.boc)");
    }
    val level = boc.decode(bytes!);
    if (level == null) {
        Assert.fail("cannot decode level boc");
    }
    var salt = env<int>("DOOM_SALT") ?? 0;   // change to get a fresh contract address
    val prefix = env<int>("DOOM_PREFIX");     // optional: top 2 bits of the address (0..3), the salt is bumped until it matches
    val code = build("Doom");
    val demo = (env<int>("DOOM_DEMO") ?? 0) == 1;
    println("watch-only demo: {}", demo);
    var stateInit: ContractState = { code, data: beginCell().endCell() };
    var addr = wallet.address;
    var more = true;
    while (more) {
        stateInit = {
            code,
            // player 1 start of E1M1: (1056, -3616), facing north (90 deg = 128 angle units)
            data: Storage { frameNo: salt, px: 1056 << 16, py: -3616 << 16, angle: 128, lastBatch: 0, qpos: 0, queue: null, held: null, owner: wallet.address, auto: false, turnDir: 0, rnd: 1, lastStep: 0, gun: 0, monsters: initialMonsters(level!), level: level!, demo: demo ? DemoClock {} : null }.toCell(),
        };
        addr = AutoDeployAddress { stateInit }.calculateAddress();
        val (_, h) = addr.getWorkchainAndHash();
        more = (prefix != null) && ((h >> 254) != prefix!);
        if (more) {
            salt += 1;
        }
    }
    println("salt {}", salt);
    println("doom address: {}", addr);
    println("DOOM_ADDRESS={}", addr);

    if (scripts.isContractDeployed(addr)) {
        println("already deployed");
    } else {
        val value = env<coins>("DOOM_DEPLOY_VALUE_NANOS") ?? grams("2000");
        val msg = createMessage({ bounce: false, value, dest: { workchain: BASECHAIN, stateInit } });
        val res = net.send(wallet.address, msg);
        val tx = res.waitForFirstTransaction();
        if (tx == null) {
            Assert.fail("deploy transaction not found");
        }
        println("deployed with {:gram}", value);
    }
    println("frameNo = {}", net.runGetMethod<int>(addr, "frameNo"));
    val (fps, _, _) = net.runGetMethod<(int, int, int)>(addr, "demoState");
    println("demo fps = {}", fps);
}

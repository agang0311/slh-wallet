# N3 — Hot UTXO synchronization on TN10

**Watch changes** opens a dedicated read-only connection. The displayed balance is provisional. A node can miss a notification or return a snapshot that overlaps the event stream. The wallet cannot prove a gap-free history, spendability or acceptance from this cache. **Refresh balance** performs an independent address scan. A signed payment's normal input check always performs another fresh read, including at confirmation. No cache update can initiate submission.

## Wire contract

Source checked against rusty-kaspa v2.1.0 at `01b532e8b553523216471682649693af92f0fd16` in the VM dependency checkout. The application baseline is `2f6c0ba9db6e8e14975b32ac98d4e9c9b98e4c94`. See the [source locations](../evidence/n23/sync/pinned-source.txt).

| Pinned source | Implication for JSON wRPC |
| --- | --- |
| [Client](https://github.com/kaspanet/rusty-kaspa/blob/01b532e8b553523216471682649693af92f0fd16/rpc/wrpc/client/src/client.rs#L134), [router](https://github.com/kaspanet/rusty-kaspa/blob/01b532e8b553523216471682649693af92f0fd16/rpc/wrpc/server/src/router.rs#L85), [scope](https://github.com/kaspanet/rusty-kaspa/blob/01b532e8b553523216471682649693af92f0fd16/notify/src/scope.rs#L157) | Send `subscribe` or `unsubscribe` with a single `UtxosChanged` scope and a nonempty address array. The scope is case-sensitive. |
| [Response](https://github.com/kaspanet/rusty-kaspa/blob/01b532e8b553523216471682649693af92f0fd16/rpc/core/src/model/message.rs#L3663) | The subscription acknowledgement contains a u64 `params.id`. It identifies the connection. It provides no snapshot cursor. |
| [Connection](https://github.com/kaspanet/rusty-kaspa/blob/01b532e8b553523216471682649693af92f0fd16/rpc/wrpc/server/src/connection.rs#L161), [operation](https://github.com/kaspanet/rusty-kaspa/blob/01b532e8b553523216471682649693af92f0fd16/rpc/core/src/api/ops.rs#L52), [notification enum](https://github.com/kaspanet/rusty-kaspa/blob/01b532e8b553523216471682649693af92f0fd16/rpc/core/src/api/notifications.rs#L38) | Read `utxosChangedNotification` with `params.UtxosChanged`. Both `added` and `removed` are arrays of full address UTXO entries. [The index conversion](https://github.com/kaspanet/rusty-kaspa/blob/01b532e8b553523216471682649693af92f0fd16/rpc/core/src/convert/notification.rs#L144) can leave the address null. Exact SPK matching remains mandatory. |
| [Address query](https://github.com/kaspanet/rusty-kaspa/blob/01b532e8b553523216471682649693af92f0fd16/rpc/core/src/api/rpc.rs#L363) | `getUtxosByAddresses` takes addresses only. There is no server pagination parameter or direct Outpoint lookup here. |

Illustrative frames use a synthetic public P2SH address. The notification shows only the envelope shape.

```jsonl
{"id":3,"method":"subscribe","params":{"UtxosChanged":{"addresses":["kaspatest:pqeryv3jxgeryv3jxgeryv3jxgeryv3jxgeryv3jxgeryv3jxgeryfhyj40tg"]}}}
{"id":3,"params":{"id":123}}
{"method":"utxosChangedNotification","params":{"UtxosChanged":{"added":[],"removed":[]}}}
```

## Lifecycle and failure handling

1. `createCoinSync({url,watch,onUpdate,onStale})` binds one preset endpoint and one public watch to a single session. `await sync.start()` checks the network and DAG, sync status and UTXO index before subscribing. The subscription client permits only `getServerInfo`, `getBlockDagInfo`, `subscribe` and `getUtxosByAddresses`. An explicit RPC subscription error allows snapshot-only operation. A malformed acknowledgement, timeout or wrong identity fails the read.
2. The socket stays in Hot on the main thread. An ordered queue passes raw text to a dedicated Blob Worker. The Worker uses the project's lossless parser and `coins.js` validator. It buffers changes received around the initial snapshot and during subsequent snapshot requests, then applies removals and additions in arrival order. The Map key is `transactionId:index`. Repeated identical adds and absent removals have no effect. Conflicting data, duplicates within one list, both adding and removing the same key in one event, malformed rows or overflow invalidate the entire session. Reorgs can remove then restore an output in successive events. No partial result is published on failure.
3. `start()` returns the first `{rows,coins,count,balance,observedAt,subscribed}`. Later changes call `onUpdate(data)`. `observedAt` is the local time in milliseconds of the most recent processed snapshot or effective change. An unchanged notification does not refresh it. UI delivery coalesces changes for 250 ms. A 60-second timer after each successful snapshot triggers identity checks and another full scan, including when the feed is silent or subscription was declined. Timestamps and periodic reads cannot establish completeness.
4. Initial failure rejects `start()`. After the first successful snapshot, invalidation destroys the Worker and socket and calls `onStale(error, exhausted)`. The UI should immediately clear the balance, retain the last observation time and label the cache stale. A fresh connection, identity check, subscription and snapshot are attempted after 2, 5 and 15 seconds on the same endpoint. The flag is `false` while a retry is scheduled and `true` when all three retries failed. Each successful snapshot resets this budget immediately. After exhaustion, start a new instance manually.
5. `sync.stop()` cancels retries, pending work, socket and Worker synchronously. Use it on watch or node change, page hide, mode switch or cancellation. Discard callbacks from previous instances. Start a new session on resumption. The application closes the entire dedicated connection to end its subscription. Cold receives no Worker, socket or cache from this module. The build embeds the script only in Hot, including the sandboxed Hot document in Combined. No policy or sandbox changes are made by the packer.

`fetchCoins(rpc,watch,target)` uses a request-scoped `parseFrame` on the independent read. The entire list is validated even when the Worker returns just one requested row. `balance` and `count` still cover the entire validated response. P0 makes this read on its own checked socket so bulk read failure cannot silently replace the action connection. No background retry applies to live checks or writes. The unbundled Node test adapter accepts already decoded fixtures. Browser builds fail closed if Worker construction, message delivery or parsing fails.

Any response with both a non-null error and non-null params fails as `RPC_MESSAGE` and closes the connection. Such an envelope cannot establish rejection, input eligibility or exact mempool absence. Oversize address frames receive `LIMIT` even above the general RPC frame ceiling. Distinguish that failure from a missing or mismatched target. Only the separate payment flow can decide whether a verified historical input and explicit advanced confirmation are available.

## Resource boundaries

| Resource | Bound |
| --- | --- |
| Full response, Map, DOM page | 10,000 rows, 10,000 entries, 100 options |
| Bulk text frame | 8 MiB UTF-8, with an early 8 Mi character cutoff. The unrelated general RPC default is 64 Mi characters. |
| Worker parser | 160,000 JSON values, depth 256, duplicate keys rejected. Unsigned UTXO values reject fractional and exponent literals. Non-bulk replies through this parser have a 65,536-character cap. |
| Ordered raw frames | 64 frames and 12 Mi UTF-16 code units in total, including the frame being parsed |
| Changes buffered for a snapshot | 64 events, 2,048 total added and removed rows. A single event also has a 2,048-row cap. |
| Deadlines | 10 s per Worker operation and the default 15 s per connect or RPC call |
| Snapshot file | Existing 8 MiB / 160,000 values / depth 10 public file reader. The provisional cache is excluded from snapshot export. |

The browser still receives the complete frame before these checks. The Worker reduces UI parsing work. It cannot prevent browser receive allocation, structured-clone costs or the remaining work of updating the list and breakdown. The application does not retain unbounded event history. No higher address capacity is claimed.

## Reproduction

Run from the project root with the locked web dependencies installed.

```sh
node --test base/src/rpc.test.mjs slh-wallet/web/coin-sync.test.mjs slh-wallet/web/policy.test.mjs slh-wallet/web/prevout.test.mjs
node evidence/n23/sync/smoke.mjs
```

The second command builds isolated temporary HTML, checks the Cold bundle statically and runs Chromium with offline mock WebSockets on a three-entry Hot watch. It writes `evidence/n23/sync/chromium.json`. The optional network probe `node slh-wallet/web/coin-sync-probe.mjs` contacts preset TN10 nodes until the first successful read-only subscribe, query and unsubscribe sequence using the fixed synthetic address. It accepts no wallet or node input.

For desktop and Android workload measurements, use a fresh foreground Hot page per size, with outside traffic blocked. `tools/browser/stress.mjs` uses the injectable helper in `slh-wallet/web/coin-sync-stress.mjs`. Run the desktop harness with `node tools/browser/stress.mjs slh-wallet` or use the configured Moto harness with `node tools/browser/stress.mjs moto`. The helper also works through Playwright or CDP in a page that has finished journal initialization.

```js
const watch = await frame.evaluate(installCoinStress, 10000);
await pick(frame, 'importWatch', json(watch));
await wait(frame, 'account');
await frame.evaluate(() => coinStress.run('follow'));
await frame.waitForFunction(() => document.getElementById('balance').textContent === '10000');
const metrics = await frame.evaluate(() => coinStress.finish());
await frame.evaluate(() => coinStress.removeLast());
await frame.waitForFunction(() => document.getElementById('balance').textContent === '9999');
```

Use `coinStress.run()` for an independent refresh. At 10,001, 50,000 and 100,000 expect the limit warning, an unavailable balance and zero options. Wait for completion or the warning plus two animation frames before collecting metrics. Record browser, device, file digest, frame size, elapsed time, maximum frame gap and memory. The fixture is generated before timing. `performance.memory` is optional and its sampled JS heap excludes important browser and Worker allocations. Capture process memory separately where available. This helper belongs only in a test page and replaces its WebSocket constructor until reload.

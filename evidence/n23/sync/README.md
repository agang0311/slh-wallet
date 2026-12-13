# N3 synchronization checks

Executed from the project root. The implementation and the device test recipe are in [N3-SYNC.md](../../../docs/N3-SYNC.md).

| Status | Scope | Evidence |
| --- | --- | --- |
| PASS | Checked the local rusty-kaspa checkout at `01b532e8b553523216471682649693af92f0fd16`, with no tracked changes under `rpc` or `notify`. | [Source locations](pinned-source.txt) |
| PASS | Node v22.23.2, 51 tests passed, zero failed or skipped. Includes 7 RPC tests, 11 Hot Worker/sync tests and the policy and prevout suites. Simulated sockets and separate worker threads. | [TAP](tests.tap) |
| PASS | Chromium 156, local Hot file with its production Blob Worker, offline mock WebSocket, three rows, removal to two, Stop cleared the provisional balance. Cold checked statically for its connection policy and absence of the Hot worker. | [Chromium](chromium.json), [isolated build and smoke script](smoke.mjs) |
| PASS | Real TN10 `vector-10.kaspa.green` reported 2.1.0. Identity, subscribe acknowledgement, empty snapshot and unsubscribe on a fixed synthetic P2SH address. The probe permits five read and subscription methods. No transaction submission. | [Initial probe](tn10.json), [final probe](tn10-final.json) |
| NOT_RUN | Real funded-address change or reorganization. Both public probes observed zero notifications. Changes, duplicates, reorgs, races and disconnects were simulated. | [TAP](tests.tap) |
| NOT_RUN | Desktop and phone large-list performance measurements in this test set. The browser smoke case was small. No inferred device capacity or peak RSS. | [Injectable workload](../../../slh-wallet/web/coin-sync-stress.mjs) |

The Node tests include a 10,000-entry snapshot and targeted live check, a 10,001-entry failure, non-ASCII byte overflow, address text frames beyond 64 MiB, conflicting error/result envelopes, abort, delayed response, failed Worker, reconnect exhaustion and successful retry reset. The combined suite was rerun after concurrent edits to the P0 replay tests. The TAP file records the final run.

```sh
node --test base/src/rpc.test.mjs slh-wallet/web/coin-sync.test.mjs slh-wallet/web/policy.test.mjs slh-wallet/web/prevout.test.mjs
node evidence/n23/sync/smoke.mjs
node slh-wallet/web/coin-sync-probe.mjs
```

The Chromium script uses a temporary profile and build output under this directory. It runs as root here with Chromium's process sandbox disabled, on local generated HTML with network emulation offline. Document CSP remains active. It does not exercise the Combined iframe sandbox. The final command uses a real public TN10 endpoint.

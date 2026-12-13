# N2 / N3 固定 V2 离线 VM 回归

**PASS · 144/144 项符合预期，两个静态上界均在 400 CBU 内。** 采用 2026-12-13 01:57:32 至 01:57:50 UTC 的复跑结果（本机时钟）。90 项进入真实 `TxScriptEngine`，其中 66 项为完整 V2 交易。两轮重复同一套用例，按 144 项计。

## 版本和输入

- 仓库 HEAD `2f6c0ba9db6e8e14975b32ac98d4e9c9b98e4c94`。本次使用工作树中 [inputs.sha256](inputs.sha256) 列出的 36 个文件，包含探针、工具、生成器、公开向量和交叉验证代码。复跑开始时清单内跟踪文件相对 HEAD 仅有 Web 两个包清单的版本号变化。结束后对 36 项复算 SHA-256，全部一致。此记录不覆盖后续应用改动。
- 复用 `vm/.build/target/release/slh-p2sh-probe` 0.1.0，SHA-256 `8efc80106bce8bb4fe9c0652f5bbe6cab6590b7014dca2e060af6526ba594a9a`。`vm/Cargo.lock` 锁定 `kaspa-txscript` 和 `kaspa-consensus-core` 2.1.0，rusty-kaspa `01b532e8b553523216471682649693af92f0fd16`。本机 Cargo 依赖路径指向该检出，跟踪文件与该提交相符。核对了探针符号、构建依赖记录及现有 rustc 1.93.1 元数据，未重新构建，未验证可复现编译。
- Linux x86_64，Python 3.13.5，OpenSSL 3.5.10，Node v22.23.2，`@noble/post-quantum` 0.8.0，`@noble/hashes` 2.5.0，esbuild 0.28.2。版本、路径、符号和计量常量见 [environment.log](environment.log)。
- [首轮记录](first/run.log)中两条测试命令均退出 0，144 项及上界均 PASS。首轮结束时输入一致性检查 **FAIL**，`slh-wallet/web/package.json` 和 `package-lock.json` 在并行工作中从 0.1.1 变为 0.1.2，[差异](first/version.diff)仅涉及版本号。保留原始日志和运行前清单于 `first/`，随后完整复跑。复跑的[执行日志](run.log)显示命令退出码和输入一致性均 PASS。

## 结果

[tests.jsonl](tests.jsonl) 包含 144 个不同用例及末行汇总。PASS 表示各项达到预期，包括预期拒绝。`vm/vm-probe check -` 通过标准输入接收夹具。`vm/src/harness.rs` 在 `TESTNET_PARAMS` 下填充前序输出，建立 `CovenantsContext`，按每个输入的 `allowed_script_units()` 调用 `TxScriptEngine::from_transaction_input_with_script_units_limit` 和 `execute()`，另算质量与承诺。

| 阶段 | 项数 | 复跑观察 |
|---|---:|---|
| VM 完整 V2 | 66 | 脚本成功 23，预期拒绝 43。覆盖交易绑定、签名和见证变异、预算及质量边界 |
| VM 公开向量片段 | 8 | 成功 1，预期拒绝 7 |
| VM P2SH 独立边界脚本 | 16 | 成功 5，预期拒绝 11 |
| covenant 上下文 | 2 | 执行前按预期拒绝 |
| 夹具解析及适配 | 7 | 无效输入按预期拒绝 |
| 对照和断言 | 45 | 包括 Python、OpenSSL、Node、摘要及质量对照 |

23 项 V2 脚本成功中，5 项按预期未通过质量检查，分别为 65,535 CBU 超限、两项存储质量承诺偏差和两项存储质量超限。更宽的签名 push 可通过 VM，JS 规范编码检查拒绝该变体。复跑中双输出基准消耗 1,631,844 单位，163 CBU 通过，162 CBU 返回 `ExceededCommittedScriptUnits`。本轮 V2 脚本成功项中最大实测值为 1,715,165 单位（`max_output_script`）。临时密钥与签名每轮变化，实测值也会变化。

## 静态上界复核

[bounds.jsonl](bounds.jsonl) 由 `vm/bound.py` 重新解析规范路径生成。公开向量的 redeem SHA-256 为 `6bf17800b20e0819629d33c2c2921893e755b42291cf4c25d581d3e5aae9bffa`。范围限于固定版本计量、TN10 V2 单输入、规范见证 89,623 字节、一个收款输出（脚本至多 10,000 字节）及可选同锁定脚本找零的成功路径。计入全部 3,675 个可选 WOTS+ 步骤，两种形状的合并栈峰值均为 126，最大元素 81,759 字节。两轮上界一致。

| 输出数 | 见证 | P2SH | 绑定 | 验证器 | 上界（单位） | 覆盖上界的 CBU | 400 CBU 余量（单位） |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 89,615 | 163,583 | 21,492 | 2,314,296 | 2,588,986 | 258 | 1,421,013 |
| 2 | 89,615 | 163,583 | 22,132 | 2,314,296 | 2,589,626 | 258 | 1,420,373 |

按固定源码 `consensus/core/src/mass/units.rs` 和 `tx.rs`，每 CBU 为 100 × 100 单位，每输入另有 9,999 单位，故 `400 × 10,000 + 9,999 = 4,009,999`。覆盖上界所需 CBU 取 `floor(上界 / 10,000)`。保留协议 400 CBU。[check.py](check.py) 仅复核本目录两轮原始日志的用例、分类、质量例外、预算边界、分阶段与分项加总及余量，结果见 [check.log](check.log)。

## 命令与边界

从仓库根目录执行。运行时先确认已有可执行探针，避免包装器触发构建。以下复现命令另建输出子目录，保留本次记录。两轮均使用 `unshare --net`，运行中仅见 `lo`。

```bash
set -eu
out=$(mktemp -d "$PWD/evidence/n23/vm/replay.XXXXXX")
export TMPDIR="$out" PYTHONDONTWRITEBYTECODE=1 GIT_OPTIONAL_LOCKS=0 CARGO_NET_OFFLINE=true
unset NODE_COMPILE_CACHE NODE_V8_COVERAGE PYTHONPYCACHEPREFIX
ulimit -c 0
test -x vm/.build/target/release/slh-p2sh-probe
sha256sum --check --quiet evidence/n23/vm/inputs.sha256
unshare --net -- bash -eu <<'VM'
python3 -B -c 'import socket; print(socket.if_nameindex()); assert socket.if_nameindex()==[(1,"lo")]'
cd vm
python3 -B bound.py > "$TMPDIR/bounds.jsonl"
python3 -B test_vm.py > "$TMPDIR/tests.jsonl"
VM
sha256sum --check --quiet evidence/n23/vm/inputs.sha256
```

对已归档的两轮日志可单独运行 `python3 -B evidence/n23/vm/check.py`。在本目录运行 `sha256sum -c SHA256SUMS` 可校验归档文件。`inputs.sha256` 路径相对仓库根，后续工作树改动可能使复现前检查失败。

**NOT_RUN** · 千签名抽样、新浏览器导出及候选 HTML、N2/N3 应用流程、真实钱包和实际 TN10 网络均不在此次测试范围。`noble_export` 来自 Node 内存合成，公开向量仅作离线对照。只对合成输入使用临时测试密钥，未读取真实钱包，未签署真实付款，未连接节点或广播。结果不证明输入实时可用性、完整节点共识与交易池策略或链上接受。未改动 `vm/` 和历史证据，未提交。

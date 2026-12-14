# SLH Wallet V2

SLH Wallet 在 Kaspa L1 上使用 SLH-DSA-SHA2-128s 和 P2SH 脚本。V2 每笔花费一个 UTXO，支持向一个地址付款，找零退回原地址。脚本预算为 400 CBU。

**[打开手机钱包](https://agang0311.github.io/slh-wallet/v2.0.0/) · [下载 v2.0.0](https://github.com/agang0311/slh-wallet/releases/tag/v2.0.0) · [中文使用说明](docs/V2-DELIVERY.md)**

| 产品 | 入口 | 用法 |
| --- | --- | --- |
| 冷钱包 | [Cold HTML](https://github.com/agang0311/slh-wallet/releases/download/v2.0.0/slh-wallet-cold.html) | 下载到断网设备，用浏览器打开。创建或恢复主网钱包，核对并签名。 |
| 热钱包 | [Hot HTML](https://github.com/agang0311/slh-wallet/releases/download/v2.0.0/slh-wallet-hot.html) | 只导入公开观察文件、公开记录或签名交易。联网查询、制作草稿、核验和广播。 |
| iPhone PWA | [Safari 打开](https://agang0311.github.io/slh-wallet/v2.0.0/) | 点「分享 → 添加到主屏幕」，首次从图标打开时保持联网，等待「离线就绪」。 |
| Android 11+ | [APK](https://github.com/agang0311/slh-wallet/releases/download/v2.0.0/slh-wallet-v2.apk) | 内置钱包资源，支持系统强生物识别。 |

独立 HTML 专用于 Kaspa 主网。手机端默认进入主网，点顶部网络名可切换至 TN10。主网使用 `kaspa:` 和 KAS，TN10 使用 `kaspatest:` 和 TKAS。两网分别派生密钥、保存加密钱包和广播记录。

## 从旧版迁移

**保留旧应用，先导出每个钱包的加密 JSON，保留原密码。** GitHub Pages 无法直接读取旧站点的数据。打开新应用，切换到备份所属网络，导入文件并核对完整收款地址。需要时重新启用快捷解锁。原站点的通行密钥、待确认广播记录和节点设置不会随钱包备份迁移。旧安卓 TN10 预览版与新版可以并存。

## 支付和状态

冷热分离流程中，冷端导出 `watch.json`，热端导出 `unsigned.json`，冷端逐笔核对并签名，再由热端核验签名交易、确认广播。手机端在本机签名，单独确认广播。V2 无法将多笔小额输出合并。手续费上限为每笔 0.25 KAS 或 TKAS。

若广播中断或结果未知，保留原签名文件并查询原交易 ID。节点回复、交易池记录和区块包含均不能单独证明交易已被接受。更换输入再次支付可能导致两次付款。

## 版本与构建

这是实验性主网版本，未经独立安全审计。本次发布完成了打包，未对发行文件重新运行浏览器、真机、VM 或链上验收。旧版 TN10 记录只适用于原有范围。GitHub Pages 同一主机名下的项目共享浏览器来源。使用联网钱包时需信任该来源、浏览器与设备。

[构建说明](docs/V2-BUILD.md) · [PWA](slh-wallet/web/pwa/README.md) · [Android](android/README.md) · [V2 协议](docs/PROTOCOL.md) · [安全说明](SECURITY.md) · [历史 TN10 发行版](https://github.com/agang0311/slh-wallet/releases/tag/v0.1.2)

[MIT 许可](LICENSE)。第三方许可随页面内嵌。Release 附有 SHA-256 清单，文件摘要本身不能认证发布者身份。

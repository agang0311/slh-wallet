# SLH Wallet V2 构建说明

此文档对应 v2.0.2。此版只更新 PWA，独立冷、热端和已签名的 Android 2.0.1 APK 直接沿用 v2.0.1 发行物。重建这三个原文件时请使用 v2.0.1 标签的源码。`V2` 表示单输入合约。Web 依赖锁中的 `0.1.3` 是历史开发包版本。`npm run build` 和 `pack.mjs` 属于历史 TN10 流程。请使用下方命令构建本次发行物。

## 页面

从源码根目录执行。使用 Node 22、Python 3，保留锁定的依赖版本。每个输出目录均须未创建或为空。

```sh
npm ci --prefix slh-wallet/web --ignore-scripts --no-audit --no-fund
node slh-wallet/web/deliver.mjs dist/desktop
node slh-wallet/web/pwa/build.mjs dist/pwa
node slh-wallet/web/pwa/build.mjs android/assets --android
```

独立冷、热端保存到本机后分别打开。PWA 部署完整 `dist/pwa/` 到新的 HTTPS 目录。详见 `slh-wallet/web/pwa/README.md`。Android 只打包本地资源，不从在线 PWA 获取钱包代码。

打包使用 Python 生成公开脚本模板和构建样例。Python 辅助模块沿用原 TN10 交易签名限制。本次主网钱包签名逻辑在 `slh-wallet/web/signer.js`。用于启动自检的历史公开签名与真实钱包主网派生相互独立。

## GitHub Pages

`gh-pages` 分支根目录包含 `.nojekyll` 和 `pages/index.html` 的副本，入口转到 `./v2.0.2/`。该目录包含完整 `dist/pwa/`。Pages 配置为从分支根目录发布并使用 HTTPS。后续更新保留历史目录，新增版本目录并更新根入口。已安装的旧图标继续使用原版本。

## Android 安装包

- Android 需要 Android SDK 35 和 JDK 17 或 21。使用 `bash android/build.sh --unsigned` 生成未签名 APK。自建安装身份及本地签名见 `android/README.md`。本机交付版已签名，源码不带签名身份。

本次没有运行钱包测试或链上实验。构建内置校验只约束依赖与输入，不能代替运行验收或独立审计。

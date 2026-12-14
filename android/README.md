# SLH Wallet V2 · Android

`slh-wallet-v2.apk` 适用于 Android 11 及以上系统，需近期 Android System WebView。首次启动默认英语和 Kaspa 主网。点击顶部「中文」可切换语言，本机会记住偏好。点击顶部网络名称可切换 TN10。切换时重新建立 WebView 和对应网络的本机生物识别通道。

## 安装和迁移

v2.0.3 沿用 v2.0.0、v2.0.1 的包名和安装签名，versionCode 增至 3。V2 包名 `cn.cd311.slh.v2`，可与 `cn.cd311.slh` 旧预览版共存。两者存储互相独立。原预览版仅有 TN10，在旧版逐个导出加密钱包，保留对应密码。在新版先切换到 TN10，再导入并核对完整地址。来自主网 PWA 的备份直接在主网导入。快捷解锁需重新绑定。移除应用会删除应用数据和该应用的 Keystore 条目。

## 运行方式

APK 内置钱包页面、离线签名 Worker 和隔离联网页。顶层加载 `https://appassets.androidplatform.net/index.html` 对应的本机资源，不从 cd311 取代码。只允许当前网络的联网页、图标、交易状态与地址索引读取。隔离联网页按用户选择连接 WSS JSON wRPC，检查网络、同步状态和 UTXO 索引。区块浏览器链接在外部浏览器打开。

点「扫一扫」按需请求相机权限，仅申请视频。也可在发送页点「从相册选取」，通过系统文件选择器读取单张本机图片。图片缩放后交给内置网页在本机解析，仅填写当前网络的收款地址。金额手动输入，签名和广播分别确认。未授予相机权限仍可手动输入地址。

Android Keystore 中的 AES-GCM 密钥通过强生物识别和 `BiometricPrompt.CryptoObject` 保护快捷副本的随机密码。每次签名均重新验证身份。设备不支持或生物识别失效时使用钱包密码。系统文件选择器负责本地 JSON 导入导出。除文件选择器外，进入后台锁定。网络与签名仍在同一设备上。

## 本地构建

准备 Node 22、Python 3、JDK 17 或 21、Android SDK Platform 35 与 Build Tools 35.0.0，设置 `ANDROID_HOME`。从工程根目录运行以下命令。`android/assets` 必须是空目录或尚不存在，也可为两条打包命令设置相同的 `SLH_ASSETS` 输出路径。

```sh
npm ci --prefix slh-wallet/web --ignore-scripts --no-audit --no-fund
node slh-wallet/web/pwa/build.mjs android/assets --android
bash android/build.sh
```

完全独立的新应用首次建立签名身份时用 `bash android/build.sh --init-signing`。默认保存在当前系统用户的 `~/.local/share/slh-wallet-v2-android/`，可用 `SLH_ANDROID_KEYS` 指定独立目录。已有应用后续升级须沿用相同证书、包名，并提高 AndroidManifest 的 versionCode。请单独保管签名目录，安装包及源码交付不含签名私钥。`--unsigned` 仅供打包未签名中间产物。工作流文件改为手动触发，云端仅生成未签名包。

本批仅完成本地打包及 APK 安装签名。真机启动、切网、文件、生物识别和支付均为 NOT_RUN。

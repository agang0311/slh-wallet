#!/usr/bin/env bash
# Assemble the V2 APK. Never use wallet credentials for app signing.
set -euo pipefail
cd "$(dirname "$0")/.."
SDK=${ANDROID_HOME:?Android SDK required}
BT="$SDK/build-tools/35.0.0"
PLATFORM="$SDK/platforms/android-35/android.jar"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
assets=${SLH_ASSETS:-android/assets}
out=${SLH_APK_OUT:-dist}
keys=${SLH_ANDROID_KEYS:-"$HOME/.local/share/slh-wallet-v2-android"}
mkdir -p "$work/classes" "$work/dex" "$work/res/drawable-nodpi" "$out"
cp -R android/res/. "$work/res/"
cp "$assets/icon-512.png" "$work/res/drawable-nodpi/wallet.png"
"$BT/aapt2" compile --dir "$work/res" -o "$work/res.zip"
"$BT/aapt2" link -o "$work/base.apk" -I "$PLATFORM" --manifest android/AndroidManifest.xml -A "$assets" "$work/res.zip"
javac -encoding UTF-8 --release 8 -classpath "$PLATFORM" -d "$work/classes" android/src/cn/cd311/slh/*.java
jar cf "$work/app.jar" -C "$work/classes" .
"$BT/d8" --release --min-api 30 --lib "$PLATFORM" --output "$work/dex" "$work/app.jar"
zip -j -0 "$work/base.apk" "$work/dex/classes.dex"
"$BT/zipalign" -f 4 "$work/base.apk" "$work/aligned.apk"
if [[ ${1:-} == --unsigned ]]; then
    cp "$work/aligned.apk" "$out/slh-wallet-v2-unsigned.apk"
    (cd "$out" && sha256sum slh-wallet-v2-unsigned.apk > slh-wallet-v2-unsigned.apk.sha256)
    exit 0
fi
# Explicit first install only. Never silently replace a missing update identity.
if [[ ${1:-} == --init-signing ]]; then
    (umask 077
     mkdir -p "$(dirname "$keys")"
     mkdir -m 700 "$keys"
     openssl rand -hex 32 > "$keys/password"
     keytool -genkeypair -keystore "$keys/app.p12" -storetype PKCS12 -alias slh-v2 \
       -storepass:file "$keys/password" -keyalg RSA -keysize 4096 -validity 11000 -dname 'CN=SLH Wallet V2 Android')
fi
"$BT/apksigner" sign --ks "$keys/app.p12" --ks-key-alias slh-v2 --ks-pass "file:$keys/password" \
    --v4-signing-enabled false --out "$out/slh-wallet-v2.apk" "$work/aligned.apk"
(cd "$out" && sha256sum slh-wallet-v2.apk > slh-wallet-v2.apk.sha256)

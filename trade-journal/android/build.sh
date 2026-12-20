#!/usr/bin/env bash
# Builds AI-Day-Wallet.apk with the Android SDK tools alone (Git Bash on Windows).
# Raise VERSION before building an update, or phones will refuse to install it over the old one.
set -euo pipefail
VERSION=1
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-$(cygpath -m "$LOCALAPPDATA")/Android/Sdk}"
TOOLS="$SDK/build-tools/36.0.0"
PLATFORM="$SDK/platforms/android-36/android.jar"
APK=../AI-Day-Wallet.apk
rm -rf build && mkdir -p build/classes build/gen keys

if [ ! -f keys/release.jks ]; then
  node -e "process.stdout.write(require('crypto').randomBytes(24).toString('hex'))" > keys/password.txt
  keytool -genkeypair -keystore keys/release.jks -storepass:file keys/password.txt -alias app \
    -keyalg RSA -keysize 3072 -validity 10950 -dname "CN=AI Day Wallet"
fi

"$TOOLS/aapt2" compile --dir res -o build/res.zip
"$TOOLS/aapt2" link build/res.zip -I "$PLATFORM" --manifest AndroidManifest.xml -A assets --java build/gen \
  --min-sdk-version 29 --target-sdk-version 34 --version-code "$VERSION" --version-name "1.$VERSION" -o build/app.apk
javac -encoding UTF-8 -Xlint:-options -source 11 -target 11 -classpath "$PLATFORM" -d build/classes \
  src/app/aidaywallet/*.java build/gen/app/aidaywallet/*.java
java -cp "$TOOLS/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 29 --lib "$PLATFORM" \
  --output build build/classes/app/aidaywallet/*.class
(cd build && jar uf app.apk classes.dex)
"$TOOLS/zipalign" -f -p 4 build/app.apk build/aligned.apk
java -jar "$TOOLS/lib/apksigner.jar" sign --ks keys/release.jks --ks-pass file:keys/password.txt --out "$APK" build/aligned.apk
java -jar "$TOOLS/lib/apksigner.jar" verify "$APK"
rm -f "$APK.idsig"
echo "Built $(cd .. && pwd)/AI-Day-Wallet.apk"

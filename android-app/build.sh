#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
SDK="${ANDROID_HOME:-$HOME/Android/Sdk}"
BT="$SDK/build-tools/36.0.0"
PLATFORM="$SDK/platforms/android-37.0/android.jar"
BUILD="$ROOT/build"

rm -rf "$BUILD"
mkdir -p "$BUILD/gen" "$BUILD/classes" "$BUILD/dex"

# 1. Link manifest & resources into base APK + R.java
"$BT/aapt2" link \
  -o "$BUILD/unaligned.apk" \
  -I "$PLATFORM" \
  --manifest "$ROOT/AndroidManifest.xml" \
  --java "$BUILD/gen" \
  --min-sdk-version 26 \
  --target-sdk-version 35

# 2. Compile Java sources using JDK 17 in Docker
docker run --rm --ipc=host -u "$(id -u):$(id -g)" \
  -v "$ROOT:/app:z" \
  -v "$PLATFORM:/android.jar:ro,z" \
  -w /app eclipse-temurin:17-jdk-alpine \
  javac --release 11 -cp /android.jar -d /app/build/classes \
  /app/src/com/jarvis/bt/MainActivity.java

# 3. Convert .class -> classes.dex
"$BT/d8" --min-api 26 --lib "$PLATFORM" --output "$BUILD/dex" "$BUILD/classes/com/jarvis/bt/"*.class

# 4. Package classes.dex into APK
(cd "$BUILD/dex" && zip -q "$BUILD/unaligned.apk" classes.dex)

# 5. Zipalign
"$BT/zipalign" -f 4 "$BUILD/unaligned.apk" "$BUILD/aligned.apk"

# 6. Generate debug keystore if needed & sign APK
KEYSTORE="$ROOT/debug.keystore"
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -v -keystore "$KEYSTORE" -storepass android \
    -alias androiddebugkey -keypass android -keyalg RSA -keysize 2048 \
    -validity 10000 -dname "CN=JarvisBT,O=Jarvis,C=US" >/dev/null 2>&1
fi

"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --out "$BUILD/jarvis-bt.apk" \
  "$BUILD/aligned.apk"

"$BT/apksigner" verify "$BUILD/jarvis-bt.apk"
echo "SUCCESS: $BUILD/jarvis-bt.apk"
ls -lh "$BUILD/jarvis-bt.apk"

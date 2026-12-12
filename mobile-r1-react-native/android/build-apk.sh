#!/usr/bin/env bash
set -euo pipefail

ANDROID_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$ANDROID_DIR/.." && pwd)"
SDK="${ANDROID_HOME:-$HOME/Android/Sdk}"
BT="$SDK/build-tools/36.0.0"
PLATFORM="$SDK/platforms/android-37.0/android.jar"
BUILD="$ANDROID_DIR/build"
ASSETS="$ANDROID_DIR/assets"

# 1. Build React Native Web bundle via Vite
cd "$PROJECT_DIR"
npm run web:build

# 2. Stage bundle into Android assets/
rm -rf "$ASSETS" "$BUILD"
mkdir -p "$ASSETS" "$BUILD/gen" "$BUILD/classes" "$BUILD/dex"
cp "$PROJECT_DIR/dist/index.html" "$ASSETS/"
cp -r "$PROJECT_DIR/dist/assets" "$ASSETS/"

# 3. Link manifest + assets into base APK
"$BT/aapt2" link \
  -o "$BUILD/unaligned.apk" \
  -I "$PLATFORM" \
  --manifest "$ANDROID_DIR/AndroidManifest.xml" \
  -A "$ASSETS" \
  --java "$BUILD/gen" \
  --min-sdk-version 26 \
  --target-sdk-version 35

# 4. Compile MainActivity.java using JDK 17 in Docker
docker run --rm --ipc=host -u "$(id -u):$(id -g)" \
  -v "$ANDROID_DIR:/app:z" \
  -v "$PLATFORM:/android.jar:ro,z" \
  -w /app eclipse-temurin:17-jdk-alpine \
  javac --release 11 -cp /android.jar -d /app/build/classes \
  /app/src/com/jarvis/r1mobile/MainActivity.java

# 5. Convert .class -> classes.dex
"$BT/d8" --min-api 26 --lib "$PLATFORM" --output "$BUILD/dex" "$BUILD/classes/com/jarvis/r1mobile/"*.class

# 6. Add classes.dex to APK & zipalign
(cd "$BUILD/dex" && zip -q "$BUILD/unaligned.apk" classes.dex)
"$BT/zipalign" -f 4 "$BUILD/unaligned.apk" "$BUILD/aligned.apk"

# 7. Sign APK
KEYSTORE="/home/aiden/Downloads/jarvis-bt-android/debug.keystore"
"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --out "$BUILD/jarvis-r1-mobile.apk" \
  "$BUILD/aligned.apk"

"$BT/apksigner" verify "$BUILD/jarvis-r1-mobile.apk"
echo "SUCCESS: $BUILD/jarvis-r1-mobile.apk"
ls -lh "$BUILD/jarvis-r1-mobile.apk"

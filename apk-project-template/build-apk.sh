#!/usr/bin/env bash
#
# Build pipeline for the APK template. Runs the Android SDK tools directly:
#
#   aapt2  -> compile resources, link them into a base APK, generate R.java
#   javac  -> compile Java sources against android.jar
#   d8     -> dex the classes (desugars lambdas automatically)
#   zip    -> inject classes.dex into the APK
#   zipalign + apksigner -> align and debug-sign the final APK
#
# Works inside the Docker container (see compile.sh) or directly on a Debian
# host with JDK 17 + Android SDK installed (ANDROID_HOME must be set).
set -euo pipefail

cd "$(dirname "$0")"

ANDROID_HOME="${ANDROID_HOME:?set ANDROID_HOME to your SDK directory}"
MIN_SDK=26
TARGET_SDK=34
KEYSTORE="keystore/debug.keystore"

log() { printf '\n==> %s\n' "$*"; }

BUILD_TOOLS="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -n1)"
PLATFORM="$(ls -d "$ANDROID_HOME"/platforms/android-* | sort -V | tail -n1)"
ANDROID_JAR="$PLATFORM/android.jar"
AAPT2="$BUILD_TOOLS/aapt2"
D8="$BUILD_TOOLS/d8"
ZIPALIGN="$BUILD_TOOLS/zipalign"
APKSIGNER="$BUILD_TOOLS/apksigner"

log "Toolchain"
echo "build-tools : $BUILD_TOOLS"
echo "platform    : $PLATFORM"

# ---------------------------------------------------------------- keystore --
mkdir -p keystore
if [ ! -f "$KEYSTORE" ]; then
    log "Generating debug keystore ($KEYSTORE)"
    keytool -genkeypair -v \
        -keystore "$KEYSTORE" \
        -storepass android -keypass android \
        -alias androiddebugkey \
        -keyalg RSA -keysize 2048 -validity 10000 \
        -dname "CN=Android Debug,O=Android,C=US"
fi

# ------------------------------------------------------------------ clean --
rm -rf build
mkdir -p build/gen build/classes build/dex

# ------------------------------------------------------- resources + R.java --
log "Compiling resources (aapt2 compile)"
"$AAPT2" compile --dir res -o build/res.zip

log "Linking base APK (aapt2 link)"
"$AAPT2" link \
    -o build/base.apk \
    -I "$ANDROID_JAR" \
    --manifest AndroidManifest.xml \
    --java build/gen \
    --min-sdk-version "$MIN_SDK" \
    --target-sdk-version "$TARGET_SDK" \
    build/res.zip

# ------------------------------------------------------------------ javac --
log "Compiling Java sources (javac)"
find java build/gen -name '*.java' > build/sources.txt
javac -encoding UTF-8 --release 11 \
    -cp "$ANDROID_JAR" \
    -d build/classes \
    @build/sources.txt

# --------------------------------------------------------------------- d8 --
log "Dexing classes (d8)"
mapfile -d '' CLASSES < <(find build/classes -name '*.class' -print0)
"$D8" --lib "$ANDROID_JAR" --min-api "$MIN_SDK" --output build/dex "${CLASSES[@]}"

# ------------------------------------------------- package classes.dex in --
log "Packaging classes.dex into APK"
cp build/base.apk build/dexed.apk
(cd build/dex && zip -q ../dexed.apk classes.dex)

# ------------------------------------------------- align + debug-sign ------
log "Aligning (zipalign)"
"$ZIPALIGN" -f 4 build/dexed.apk build/aligned.apk

log "Signing (apksigner)"
"$APKSIGNER" sign \
    --ks "$KEYSTORE" \
    --ks-pass pass:android --key-pass pass:android \
    --ks-key-alias androiddebugkey \
    --out build/app-debug.apk \
    build/aligned.apk
"$APKSIGNER" verify build/app-debug.apk

log "Done: build/app-debug.apk"

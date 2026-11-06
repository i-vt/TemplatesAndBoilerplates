# APK builder image: JDK 17 + Android SDK command-line tools + platform + build-tools.
# No Gradle/Android Studio involved — aapt2 / javac / d8 / zipalign / apksigner are
# invoked directly by build-apk.sh.
FROM eclipse-temurin:17-jdk

ENV ANDROID_HOME=/opt/android-sdk
ENV PATH="$ANDROID_HOME/platform-tools:$PATH"

# Pin the toolchain here. Newer versions: https://developer.android.com/studio#command-tools
ARG CMDLINE_TOOLS_VERSION=11076708
ARG SDK_PLATFORM=android-34
ARG BUILD_TOOLS_VERSION=34.0.0

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl unzip zip \
    && rm -rf /var/lib/apt/lists/*

# Command-line tools (sdkmanager) must live in $ANDROID_HOME/cmdline-tools/latest/
RUN mkdir -p "$ANDROID_HOME/cmdline-tools" \
    && curl -fsSL -o /tmp/cmdline-tools.zip \
        "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS_VERSION}_latest.zip" \
    && unzip -q /tmp/cmdline-tools.zip -d /tmp/ctl \
    && mv /tmp/ctl/cmdline-tools "$ANDROID_HOME/cmdline-tools/latest" \
    && rm -rf /tmp/cmdline-tools.zip /tmp/ctl

# Install the SDK platform and build-tools (licenses accepted non-interactively).
RUN yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" \
        --sdk_root="$ANDROID_HOME" --licenses >/dev/null \
    && "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" \
        --sdk_root="$ANDROID_HOME" \
        "platforms;${SDK_PLATFORM}" \
        "build-tools;${BUILD_TOOLS_VERSION}"

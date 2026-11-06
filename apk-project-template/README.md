# APK Project Template

Minimal, **Gradle-free** Android project template that compiles into a signed APK
on **Debian 12/13** using only Docker. The app is a basic test GUI (label, device
info, a button that counts clicks and shows a toast).

All compilation happens inside a Docker container — your host only needs Docker.

## Requirements (Debian 12 / 13)

```bash
sudo apt update
sudo apt install -y docker.io
sudo usermod -aG docker "$USER"   # then log out / back in
```

That's it. No JDK, no Android SDK, no Gradle on the host.

## Windows

The pipeline runs entirely in the container, so Windows only needs a way to
drive Docker. Easiest: **Docker Desktop** (WSL2 backend — the default).

PowerShell, from the project folder:

```powershell
.\compile.ps1
```

Same image, same output: `data/app-debug-<timestamp>.apk`.

Alternatives:
- **Git Bash / MSYS2** — if `zip` and `unzip` are on `PATH`, `./compile.sh`
  also works from Git Bash (MSYS2: `pacman -S zip unzip`).
- **WSL2** — install Debian in WSL (`wsl --install -d Debian`), open the
  project under its `\\wsl$` or `/mnt/c` path, and follow the Debian
  instructions above. Docker Desktop integrates with WSL automatically.

If a bash script fails with `$'\r': command not found`, the files were
converted to CRLF line endings — re-extract the zip or run `dos2unix` on them.

## Build

```bash
./compile.sh
```

First run downloads the toolchain into the image (a few GB — one-time only).
The script produces a timestamped APK in `./data/`:

```
data/app-debug-20261106-143012.apk
```

## Install on a device

```bash
sudo apt install -y android-sdk-platform-tools   # provides adb
adb install data/app-debug-*.apk
```

Or copy the APK to the phone and tap it (allow "install unknown apps").

The APK is signed with an auto-generated **debug keystore**
(`keystore/debug.keystore`, standard `android`/`android` credentials, Android
debug key alias). Fine for development and sideloading; for Play Store
publishing you must sign with your own release key.

## Project layout

```
├── compile.sh            # entry point (Linux): docker build + docker run -> data/<timestamp>.apk
├── compile.ps1           # entry point (Windows PowerShell)
├── Dockerfile            # JDK 17 + Android cmdline-tools + platform 34 + build-tools 34.0.0
├── build-apk.sh          # the actual pipeline (aapt2 -> javac -> d8 -> zipalign -> apksigner)
├── AndroidManifest.xml   # package, SDK levels, activity declaration
├── java/com/example/template/MainActivity.java
├── res/
│   ├── layout/activity_main.xml
│   ├── values/strings.xml
│   └── drawable/ic_launcher.xml
├── keystore/             # debug.keystore is generated here on first build
├── build/                # intermediate artifacts (git-ignored, recreated each build)
└── data/                 # final timestamped APKs (git-ignored)
```

## Build pipeline (what compile.sh does)

1. `docker build` — creates image `apk-builder:local` from the Dockerfile.
2. `docker run ... bash build-apk.sh` inside the container:
   - `aapt2 compile` resources → `res.zip`
   - `aapt2 link` → base APK + generated `R.java`
   - `javac --release 11` against `android.jar`
   - `d8` → `classes.dex` (desugars lambdas automatically)
   - `zip` → insert `classes.dex` into the APK
   - `zipalign` → 4-byte alignment
   - `apksigner` → debug-sign and verify
3. The signed `build/app-debug.apk` is copied to `data/app-debug-<timestamp>.apk`.

## Customizing

- **App name / text:** `res/values/strings.xml`
- **Layout / GUI:** `res/layout/activity_main.xml`
- **Package name:** change it in three places —
  1. `AndroidManifest.xml` (`package="..."`)
  2. the Java package + directory `java/com/example/template/`
  3. the `import` of `R` (same package as the activity → no import needed here,
     but if you keep sources elsewhere, import the generated `R`)
- **minSdk / targetSdk / toolchain:** top of `build-apk.sh`
  (`MIN_SDK`, `TARGET_SDK`) and the `ARG`s in the `Dockerfile`.
- **Permissions/features:** add to `AndroidManifest.xml`.

This template deliberately avoids Gradle. Once you need third-party
dependencies (AARs, Maven artifacts), migrate to a standard Gradle project —
the sources/resources layout maps 1:1.

## Building without Docker (optional)

On a Debian host with the SDK installed:

```bash
sudo apt install -y openjdk-17-jdk-headless curl unzip zip
# install cmdline-tools, then:
~/Android/Sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root=$HOME/Android/Sdk \
    "platforms;android-34" "build-tools;34.0.0"
export ANDROID_HOME=$HOME/Android/Sdk
./build-apk.sh        # writes build/app-debug.apk
```

## Troubleshooting

- **`permission denied` talking to Docker** — run `sudo usermod -aG docker $USER`
  and log in again.
- **`docker: command not found`** — install `docker.io` (see Requirements).
- **Reinstall fails on device** (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`) — the app
  was signed with a different debug key; uninstall it first:
  `adb uninstall com.example.template`.
- **Wiping all artifacts:** `rm -rf build data` (the keystore is kept in
  `keystore/` so rebuilds stay compatible; delete it too for a fresh identity).

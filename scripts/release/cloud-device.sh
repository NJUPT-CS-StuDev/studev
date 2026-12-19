#!/usr/bin/env bash
# No keys or production write token. Use only the owned, ephemeral hosted emulator.
set -euo pipefail
mode=$1; shift
sdk="$ANDROID_HOME/cmdline-tools/latest/bin"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
export STUDEV_SMOKE_AVD=studev-cloud STUDEV_SMOKE_DIR="$RUNNER_TEMP/owned-android-smoke"
image='system-images;android-35;google_apis;x86_64'
"$sdk/sdkmanager" 'build-tools;36.1.0' 'platforms;android-36' emulator "$image"
# The Java AVD manager and native emulator can default to different homes on a hosted runner.
export ANDROID_USER_HOME="$RUNNER_TEMP/studev-android-user"
export ANDROID_EMULATOR_HOME="$ANDROID_USER_HOME" ANDROID_AVD_HOME="$ANDROID_USER_HOME/avd"
unset ANDROID_SDK_HOME
mkdir -p "$ANDROID_AVD_HOME"
test -c /dev/kvm || { echo 'No hardware virtualization device on selected runner'; exit 1; }
sudo setfacl -m "u:$(id -un):rw" /dev/kvm
avd_dir="$ANDROID_AVD_HOME/$STUDEV_SMOKE_AVD.avd"
echo no | "$sdk/avdmanager" create avd -n "$STUDEV_SMOKE_AVD" -k "$image" --device pixel_6 --path "$avd_dir"
test -s "$avd_dir/config.ini"
# Keep a standard locator beside the real generated device, even across SDK tool home conventions.
printf 'avd.ini.encoding=UTF-8\npath=%s\ntarget=android-35\n' "$avd_dir" > "$ANDROID_AVD_HOME/$STUDEV_SMOKE_AVD.ini"
"$ANDROID_HOME/emulator/emulator" -list-avds | grep -Fx "$STUDEV_SMOKE_AVD"
adb start-server
"$ANDROID_HOME/emulator/emulator" -avd "$STUDEV_SMOKE_AVD" -port 5554 -no-window -no-audio -no-snapshot -gpu swiftshader_indirect >"$RUNNER_TEMP/emulator.log" 2>&1 &
ep=$!; launched=$SECONDS
trap 'kill "$ep" 2>/dev/null || true' EXIT
until [[ "$(adb -s emulator-5554 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)" == 1 ]]; do
  if ! kill -0 "$ep" 2>/dev/null || (( SECONDS - launched > 420 )); then tail -60 "$RUNNER_TEMP/emulator.log"; exit 1; fi
  sleep 3
done
d=(adb -s emulator-5554)
abi=$("${d[@]}" shell getprop ro.product.cpu.abilist | tr -d '\r')
echo "Hosted device ABI list: $abi"
[[ ",$abi," == *,arm64-v8a,* ]] || { echo 'ARM64 application cannot run on this device'; exit 1; }
case "$mode" in
  stable|upgrade)
    old=$1; shift
    cert=$("$ANDROID_HOME/build-tools/36.1.0/apksigner" verify --verbose --print-certs "$old" | sed -nE 's/^Signer #[0-9]+ certificate SHA-256 digest: ([a-fA-F0-9]{64})$/\1/p')
    test "$cert" = 00963aba80875f31e7cb560531351861db799b5c9c157a714864b3152f546456
    "${d[@]}" install "$old"
    # Both package-manager ABI selection and an actual foreground activity must succeed.
    "${d[@]}" shell dumpsys package cn.studev | grep 'primaryCpuAbi=arm64-v8a' >/dev/null
    activity=$("${d[@]}" shell cmd package resolve-activity --brief cn.studev | tr -d '\r' | tail -n1)
    [[ "$activity" == cn.studev/* ]]
    "${d[@]}" shell am start -W -n "$activity" | tee "$RUNNER_TEMP/stable-start"
    grep -Fx 'Status: ok' <(tr -d '\r' <"$RUNNER_TEMP/stable-start")
    sleep 5
    "${d[@]}" shell pidof cn.studev | grep -E '[0-9]+' >/dev/null
    if [[ "$mode" == stable ]]; then echo 'The genuine previous ARM64 app started on the hosted emulator.'; exit 0; fi
    ;;
  rehearsal) ;;
  *) echo 'Unknown device acceptance mode'; exit 2 ;;
esac
# Existing acceptance actually interacts with the installed app and exercises the native routing/search path.
node scripts/smoke/android.mjs "$1"

# Android emulator: world preview smoke

This is a temporary Android WebView app, not a change to the production
client. It checks the same static route used on Windows in the default
renderer mode. There is deliberately no frame-rate or timing collection.

On a free Windows interactive test seat with Node 22+, JDK, Android SDK
build-tools 36.0.0, platform android-36, an existing test AVD and
`ANDROID_HOME` set:

```text
node android-webview-smoke.mjs SITE_TAR_GZ SHA256 NEW_OUTPUT_DIR studev-2
```

Use the exact trusted archive with `world/next/index.html` and
`world/next/assets/manifest.json`. The script verifies the archive hash,
starts a single read-only emulator with a disposable debug APK, serves
only that folder via device loopback and adb reverse, and writes a receipt
and the app window's PixelCopy PNG per camera. It does not use a JS bridge
or modify the browser engine's feature flags. The test reads the page's
own `data-backend` and `data-eye` markers after rendering, checks a visible
secure page, walking mode and a nonempty canvas, and waits for a WebView
visual-state callback. Only if the automatic selection fails does it retry
with explicit WebGL2. A successful emulator result is not a physical-phone
performance claim. No private signing key or prebuilt APK is needed.

For the explicit host-GPU comparison, append `host` after the AVD name.
Keep its results separate from default. The JSON's `loaded` field refers
to DOM/renderer markers; check the real device-display PNG before
marking the scene visible. The default emulator run in this receipt is
the negative example. Only the isolated emulator GPU mode changes.

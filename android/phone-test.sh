#!/bin/bash
# Runs the tests in app/src/androidTest on the connected emulator or phone and fetches the pictures they took.
# Not "gradlew connectedDebugAndroidTest": that removes the app, and the pictures with it, when it is done.
set -e
./gradlew --no-daemon :app:assembleDebug :app:assembleDebugAndroidTest
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
# A slow test machine can put up "Pixel Launcher isn't responding" over the app.
adb shell settings put global hide_error_dialogs 1
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS || true
# Google Play services updates itself on a fresh emulator, and Android then closes every app that was using its fonts, the app under test too.
adb shell pm disable-user --user 0 com.google.android.gms || true
adb logcat -c
adb shell am instrument -w -r io.github.spotlootwin.test/androidx.test.runner.AndroidJUnitRunner | tee result.txt
adb pull /sdcard/Android/data/io.github.spotlootwin/files/shots shots || true
adb logcat -d -s System.out:I AndroidRuntime:E chromium:W SavedSignIns:I | tail -120
adb logcat -d -b crash | tail -80
adb logcat -d -s ActivityManager:I ActivityTaskManager:I | grep -i "spotlootwin\|webview" | tail -40
grep -q "^OK (" result.txt

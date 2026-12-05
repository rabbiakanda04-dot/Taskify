#!/usr/bin/env node
/**
 * Patches the generated Capacitor Android project so Taskify alarms ring out loud
 * on the Android Alarm audio stream (USAGE_ALARM) even when the phone is locked
 * or the app is completely closed, and displays the Taskify launcher icon.
 *
 * Idempotent: safe to run repeatedly during local builds and CI/CD workflows.
 * Uses only built-in Node.js modules (zero external dependencies).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, '..');

const ANDROID_MAIN_DIR = path.join(WEB_DIR, 'android', 'app', 'src', 'main');
const MANIFEST_PATH = path.join(ANDROID_MAIN_DIR, 'AndroidManifest.xml');
const RES_DIR = path.join(ANDROID_MAIN_DIR, 'res');
const RAW_DIR = path.join(RES_DIR, 'raw');
const MAIN_ACTIVITY_PATH = path.join(
  ANDROID_MAIN_DIR,
  'java',
  'com',
  'taskify',
  'app',
  'MainActivity.java'
);

const REQUIRED_PERMISSIONS = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_EXACT_ALARM',
  'android.permission.WAKE_LOCK',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.VIBRATE',
  'android.permission.USE_FULL_SCREEN_INTENT',
];

const LAUNCHER_ICON_FILENAMES = [
  'ic_launcher.png',
  'ic_launcher_round.png',
  'ic_launcher_foreground.png',
];

const COMPACT_DENSITY_DIRS = new Set(['mipmap-ldpi', 'mipmap-mdpi', 'mipmap-hdpi']);

function hasPermission(manifestXml, permission) {
  const escaped = permission.replace(/\./g, '\\.');
  return new RegExp(
    `<uses-permission\\b[^>]*android:name="${escaped}"[^>]*\\/?>`
  ).test(manifestXml);
}

function patchAndroidManifest(manifestPath) {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(
      `AndroidManifest.xml not found at ${manifestPath}. Run "npx cap add android" first.`
    );
  }

  const original = fs.readFileSync(manifestPath, 'utf8');
  let updated = original;

  // 1. Inject missing lock-screen alarm permissions idempotently
  const missingPermissions = REQUIRED_PERMISSIONS.filter(
    (permission) => !hasPermission(updated, permission)
  );

  if (missingPermissions.length > 0) {
    const closingTagIndex = updated.lastIndexOf('</manifest>');
    if (closingTagIndex === -1) {
      throw new Error(`Invalid AndroidManifest.xml: missing </manifest> in ${manifestPath}`);
    }

    const permissionBlock = missingPermissions
      .map((permission) => `    <uses-permission android:name="${permission}" />`)
      .join('\n');

    const beforeClosing = updated.slice(0, closingTagIndex).replace(/\s*$/, '');
    const fromClosing = updated.slice(closingTagIndex);
    updated = `${beforeClosing}\n\n    <!-- Taskify Native Lock-Screen Alarm Permissions -->\n${permissionBlock}\n${fromClosing}`;
  }

  // 2. Ensure MainActivity can display over the Lock Screen and turn the screen on
  const mainActivityRegex = /<activity\b[^>]*android:name="[^"]*\.MainActivity"[^>]*>/;
  const activityMatch = updated.match(mainActivityRegex);
  if (!activityMatch) {
    throw new Error(
      `Could not find <activity ... android:name=".MainActivity"> in ${manifestPath}`
    );
  }

  let activityTag = activityMatch[0];
  const attrsToInject = [];

  if (!/\bandroid:showWhenLocked\s*=/.test(activityTag)) {
    attrsToInject.push('android:showWhenLocked="true"');
  }
  if (!/\bandroid:turnScreenOn\s*=/.test(activityTag)) {
    attrsToInject.push('android:turnScreenOn="true"');
  }

  if (attrsToInject.length > 0) {
    const isSelfClosing = activityTag.endsWith('/>');
    const closeToken = isSelfClosing ? '/>' : '>';
    const tagBody = activityTag.slice(0, -closeToken.length).replace(/\s+$/, '');
    const formattedAttrs = attrsToInject
      .map((attr) => `\n            ${attr}`)
      .join('');
    activityTag = `${tagBody}${formattedAttrs}${closeToken}`;
    updated = updated.replace(mainActivityRegex, () => activityTag);
  }

  if (updated !== original) {
    fs.writeFileSync(manifestPath, updated, 'utf8');
  }

  return {
    addedPermissions: missingPermissions.length,
    addedActivityAttrs: attrsToInject.length,
    changed: updated !== original,
  };
}

/**
 * Generates a clear, loud, pleasant 15-second melodic alarm ringtone WAV file
 * directly into android/app/src/main/res/raw/taskify_alarm.wav.
 */
function generateAlarmRingtoneWav(rawDir) {
  fs.mkdirSync(rawDir, { recursive: true });
  const wavPath = path.join(rawDir, 'taskify_alarm.wav');

  const sampleRate = 22050;
  const durationSeconds = 15;
  const numSamples = sampleRate * durationSeconds;
  const bytesPerSample = 2;
  const dataSize = numSamples * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataSize);

  // RIFF/WAVE header (16-bit mono PCM)
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16); // PCM fmt chunk size
  buffer.writeUInt16LE(1, 20);  // AudioFormat = 1 (PCM)
  buffer.writeUInt16LE(1, 22);  // NumChannels = 1 (Mono)
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * bytesPerSample, 28);
  buffer.writeUInt16LE(bytesPerSample, 32);
  buffer.writeUInt16LE(16, 34); // BitsPerSample
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);

  // Repeating 2.5-second bright melodic chime pattern (C5 -> E5 -> G5 -> C6)
  const cycleSec = 2.5;
  const notes = [
    { start: 0.0,  len: 0.34, freq: 587.33 }, // D5
    { start: 0.36, len: 0.34, freq: 739.99 }, // F#5
    { start: 0.72, len: 0.34, freq: 880.00 }, // A5
    { start: 1.08, len: 0.65, freq: 1174.66 }, // D6
  ];

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const cycleT = t % cycleSec;
    let sample = 0;

    for (const note of notes) {
      if (cycleT >= note.start && cycleT < note.start + note.len) {
        const localT = cycleT - note.start;
        const attack = Math.min(1, localT / 0.015);
        const decay = Math.exp(-3.2 * (localT / note.len));
        const env = attack * decay;
        // Fundamental + bright 2nd & 3rd bell harmonics for loud clarity on phone speakers
        const tone =
          0.65 * Math.sin(2 * Math.PI * note.freq * localT) +
          0.25 * Math.sin(2 * Math.PI * note.freq * 2 * localT) +
          0.10 * Math.sin(2 * Math.PI * note.freq * 3 * localT);
        sample += tone * env * 0.85;
      }
    }

    const clamped = Math.max(-1, Math.min(1, sample));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  fs.writeFileSync(wavPath, buffer);
  return { wavPath, bytes: buffer.length };
}

/**
 * Updates MainActivity.java to create the Android Alarm NotificationChannel
 * (`taskify_alarms_v2`) bound to AudioAttributes.USAGE_ALARM and res/raw/taskify_alarm.wav
 * so alarms ring loudly on the Alarm audio stream even when locked or closed.
 */
function patchMainActivity(activityPath) {
  if (!fs.existsSync(activityPath)) {
    throw new Error(
      `MainActivity.java not found at ${activityPath}. Run "npx cap add android" first.`
    );
  }

  const javaSource = `package com.taskify.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ensureTaskifyAlarmChannel();
    }

    private void ensureTaskifyAlarmChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) {
            return;
        }

        // Remove older silent channel if present
        manager.deleteNotificationChannel("taskify_alarms");

        String channelId = "taskify_alarms_v2";
        if (manager.getNotificationChannel(channelId) != null) {
            return;
        }

        Uri alarmSoundUri = Uri.parse(
            "android.resource://" + getPackageName() + "/" + R.raw.taskify_alarm
        );

        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();

        NotificationChannel channel = new NotificationChannel(
            channelId,
            "Taskify Task Alarms",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription(
            "Loud offline Taskify alarms that ring on the Alarm audio stream even when your phone is locked."
        );
        channel.setSound(alarmSoundUri, audioAttributes);
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 500, 250, 500, 250, 500 });
        channel.enableLights(true);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.setBypassDnd(true);

        manager.createNotificationChannel(channel);
    }
}
`;

  fs.writeFileSync(activityPath, javaSource, 'utf8');
  return { updated: true };
}

function patchLauncherIcons(webDir, resDir) {
  const icon512Path = path.join(webDir, 'public', 'icon-512.png');
  const icon192Path = path.join(webDir, 'public', 'icon-192.png');

  const has512 = fs.existsSync(icon512Path);
  const has192 = fs.existsSync(icon192Path);

  if (!has512 && !has192) {
    console.warn(
      '[patch-android-alarms] Warning: Neither public/icon-512.png nor public/icon-192.png found; skipping mipmap icon replacement.'
    );
    return { directoriesPatched: 0, filesCopied: 0 };
  }

  if (!fs.existsSync(resDir)) {
    console.warn(
      `[patch-android-alarms] Warning: Android res directory not found at ${resDir}; skipping mipmap icon replacement.`
    );
    return { directoriesPatched: 0, filesCopied: 0 };
  }

  const entries = fs.readdirSync(resDir, { withFileTypes: true });
  let directoriesPatched = 0;
  let filesCopied = 0;

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!entry.name.startsWith('mipmap-')) continue;
    if (entry.name.includes('anydpi')) continue;

    const mipmapDir = path.join(resDir, entry.name);
    const preferredSource = COMPACT_DENSITY_DIRS.has(entry.name)
      ? has192
        ? icon192Path
        : icon512Path
      : has512
        ? icon512Path
        : icon192Path;

    for (const filename of LAUNCHER_ICON_FILENAMES) {
      const targetPath = path.join(mipmapDir, filename);
      fs.copyFileSync(preferredSource, targetPath);
      filesCopied += 1;
    }

    directoriesPatched += 1;
  }

  return { directoriesPatched, filesCopied };
}

function main() {
  const manifestResult = patchAndroidManifest(MANIFEST_PATH);
  const wavResult = generateAlarmRingtoneWav(RAW_DIR);
  const activityResult = patchMainActivity(MAIN_ACTIVITY_PATH);
  const iconResult = patchLauncherIcons(WEB_DIR, RES_DIR);

  console.log(
    `[patch-android-alarms] AndroidManifest.xml: +${manifestResult.addedPermissions} permissions, +${manifestResult.addedActivityAttrs} MainActivity lock-screen attributes (${manifestResult.changed ? 'updated' : 'already up to date'}).`
  );
  console.log(
    `[patch-android-alarms] Alarm ringtone WAV generated: ${wavResult.wavPath} (${wavResult.bytes} bytes).`
  );
  console.log(
    `[patch-android-alarms] MainActivity.java USAGE_ALARM channel patched: ${activityResult.updated}.`
  );
  console.log(
    `[patch-android-alarms] Launcher icons: copied ${iconResult.filesCopied} PNGs across ${iconResult.directoriesPatched} mipmap directories.`
  );
}

try {
  main();
} catch (error) {
  console.error(
    `[patch-android-alarms] Failed: ${error instanceof Error ? error.message : String(error)}`
  );
  process.exit(1);
}

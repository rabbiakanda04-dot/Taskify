#!/usr/bin/env node
/**
 * Patches the generated Capacitor Android project so Taskify alarms ring reliably
 * on the Android Lock Screen and displays the Taskify launcher icon.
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
    // Skip mipmap-anydpi-* folders, which store adaptive icon XML files (not PNGs)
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
  const iconResult = patchLauncherIcons(WEB_DIR, RES_DIR);

  console.log(
    `[patch-android-alarms] AndroidManifest.xml: +${manifestResult.addedPermissions} permissions, +${manifestResult.addedActivityAttrs} MainActivity lock-screen attributes (${manifestResult.changed ? 'updated' : 'already up to date'}).`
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

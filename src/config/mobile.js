/**
 * The Android early-access build offered on the landing page until Web Monitor is on Google Play.
 * Cloudflare Workers static assets cap at 25 MiB, so the APK is served from the Expo artifact CDN.
 * Replace url/version/sizeMb/whatsNew whenever a newer preview build should be offered.
 */
export const EARLY_ACCESS_APK = {
  enabled: true,
  url: 'https://expo.dev/artifacts/eas/wdFMXi6OsD7h1UUNXST3SBTVyZ4BWNN6AHBYHFX50gQ.apk',
  version: '1.5.1',
  sizeMb: 75,
  nextVersion: '1.5.1',
  whatsNew: [
    'Accessibility (WCAG 2.1 AA): score, issues with fixes, GIGW checks and Scan now (Pro)',
    'Security attestation: status, issue it and open the certificate (Pro)',
    'Backups and caching, and WordPress logins and admin activity (Pro)',
    'Release Radar, errors with stack traces and the server agent (Pro)',
    'Known vulnerabilities with CVSS, including WordPress plugins and themes (Pro)',
    'Open the full report or one report type and save it as a PDF; layout and keyboard fixes',
  ],
};

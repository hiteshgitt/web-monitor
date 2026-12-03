/**
 * The Android early-access build offered on the landing page until Web Monitor is on Google Play.
 * Cloudflare Workers static assets cap at 25 MiB, so the APK is served from the Expo artifact CDN.
 * Replace url/version/sizeMb/whatsNew whenever a newer preview build should be offered.
 */
export const EARLY_ACCESS_APK = {
  enabled: true,
  url: 'https://expo.dev/artifacts/eas/qtrwi2in8oyYQKHixCm6dZxUs_j7Jdi1TOQ_mMHWiic.apk',
  version: '1.5.0',
  sizeMb: 75,
  nextVersion: '1.5.0',
  whatsNew: [
    'Accessibility (WCAG 2.1 AA): score, issues with fixes, GIGW checks and Scan now (Pro)',
    'Security attestation: status, issue it and open the certificate (Pro)',
    'Backups and caching, and WordPress logins and admin activity (Pro)',
    'Release Radar, errors with stack traces and the server agent (Pro)',
    'Known vulnerabilities with CVSS, including WordPress plugins and themes (Pro)',
  ],
};

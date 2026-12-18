/**
 * The Android early-access build offered on the landing page until Web Monitor is on Google Play.
 * Cloudflare Workers static assets cap at 25 MiB, so the APK is served from the Expo artifact CDN.
 * Replace url/version/sizeMb/whatsNew whenever a newer preview build should be offered.
 */
export const EARLY_ACCESS_APK = {
  enabled: true,
  url: 'https://expo.dev/artifacts/eas/73_85KCW1C7bTpRplw4AmzmNnOU9XMFBP_jaRMyor5Y.apk',
  version: '1.5.2',
  sizeMb: 75,
  nextVersion: '1.5.2',
  whatsNew: [
    'Add website explains where to get the API key for each platform, with a link to the step-by-step guide',
    'Accessibility (WCAG 2.1 AA): score, issues with fixes, GIGW checks and Scan now (Pro)',
    'Security attestation: status, issue it and open the certificate (Pro)',
    'Backups and caching, and WordPress logins and admin activity (Pro)',
    'Release Radar, errors with stack traces and the server agent (Pro)',
    'Known vulnerabilities with CVSS, including WordPress plugins and themes (Pro)',
    'Open the full report or one report type and save it as a PDF; layout and keyboard fixes',
  ],
};

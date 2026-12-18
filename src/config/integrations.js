// Latest integration versions, shown on the Integrations page and used to tell customers when a site's plugin or
// package is behind. Keep in step with wordpress-plugin/ (Version header), packages/php-core (VERSION) and
// packages/nextjs (package.json) when releasing.
export const LATEST_INTEGRATION = {
  wordpress: { version: '1.9.0', whatsNew: 'Reports the last backup (UpdraftPlus, WPvivid, BackWPup, All-in-One WP Migration, Duplicator) and the caching setup. Earlier: Records failed and successful logins, new administrators and plugin or theme changes (and reads Wordfence login records when installed), so Web Monitor can alert on brute force, suspicious logins and new admins. Earlier: themes checked for vulnerabilities, so themes are checked for known vulnerabilities (with CVSS) alongside plugins. Earlier: inode monitoring, the suspicious-file scan and error tracking with stack traces.' },
  nextjs: { version: '1.5.4', whatsNew: 'A gentler file scan: about a second of work per check, pausing every few milliseconds so visitors are never held up, and no false cryptominer alert. Earlier: Suspicious-file scan (server scripts in public/, request input reaching shell or eval, injected JavaScript in source and the built .next output, cryptominers). Earlier: Inode (file count) monitoring, error tracking with stack traces (needs instrumentation.ts), and the real runtime and Node.js flags for Release Radar.' },
  laravel: { version: '1.5.0', whatsNew: 'Inode monitoring, the suspicious-file scan with file and line, and error tracking for every exception Laravel reports.' },
  codeigniter: { version: '1.5.0', whatsNew: 'Inode monitoring, the suspicious-file scan with file and line, and error tracking with stack traces.' },
  php: { version: '1.5.0', whatsNew: 'Inode monitoring, the suspicious-file scan with file and line, and error tracking (add webmonitor-track.php to index.php).' },
};

// Where the API key for "Add website" comes from, per platform: shown under the key field (web and mobile app,
// which keeps its own copy in mobile/src/keyHelp.js). `guide` is the platform's section on the Integrations page.
export const KEY_HELP = {
  wordpress: {
    steps: ['Install the Web Monitor plugin on the site (download below, then Plugins → Add New → Upload Plugin, and Activate).', 'In WordPress admin open Settings → Web Monitor API and copy the key shown there.'],
    guide: 'wordpress',
  },
  nextjs: {
    steps: ['In your Next.js project run the two commands below. The second one prints the key and saves it in .env.local as WEBMONITOR_API_KEY.', 'Add the same WEBMONITOR_API_KEY to your hosting environment variables (Vercel, server .env) and deploy before adding the site.'],
    code: 'npm install @ruyalab/webmonitor-nextjs\nnpx webmonitor-nextjs init',
    guide: 'nextjs',
  },
  laravel: {
    steps: ['In your Laravel project run the two commands below. The second one prints the key and saves it in .env as WEBMONITOR_API_KEY.', 'Deploy, then paste that key here.'],
    code: 'composer require ruyalab/webmonitor-laravel\nphp artisan webmonitor:install',
    guide: 'laravel',
  },
  codeigniter: {
    steps: ['In your CodeIgniter 4 project run the two commands below. The second one prints the key and saves it in .env as WEBMONITOR_API_KEY.', 'Deploy, then paste that key here.'],
    code: 'composer require ruyalab/webmonitor-codeigniter\nphp spark webmonitor:install',
    guide: 'codeigniter',
  },
  php: {
    steps: ['Copy the api/ folder from the Core PHP zip into your site root.', 'You choose the key: put a long random key in api/webmonitor-config.php (for example from openssl rand -hex 32), then paste the same key here.'],
    guide: 'php',
  },
  other: {
    steps: ['Use the key your own /api/webmonitor/health endpoint checks (Authorization: Bearer <key>).', 'No endpoint yet? The guide shows the small JSON answer it needs.'],
    guide: 'custom',
  },
};

export const UPDATE_HOW = {
  wordpress: 'Download the zip from the Integrations page and upload it in Plugins → Add New → Upload Plugin, then choose “Replace current with uploaded”.',
  nextjs: 'Run npm install @ruyalab/webmonitor-nextjs@latest and deploy.',
  laravel: 'Run composer update ruyalab/webmonitor-laravel and deploy.',
  codeigniter: 'Run composer update ruyalab/webmonitor-codeigniter and deploy.',
  php: 'Download the Core PHP zip again and replace api/webmonitor.php (keep your webmonitor-config.php).',
};

/** True when `installed` is older than the latest release for this platform (unknown counts as not behind). */
export function integrationBehind(platform, installed) {
  const latest = LATEST_INTEGRATION[platform]?.version;
  const a = String(installed || '').match(/^(\d+)\.(\d+)\.(\d+)/);
  const b = String(latest || '').match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i += 1) if (Number(a[i]) !== Number(b[i])) return Number(a[i]) < Number(b[i]);
  return false;
}

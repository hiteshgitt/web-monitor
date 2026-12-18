// Where the API key for "Add website" comes from, per platform (same text as KEY_HELP in the web app's
// src/config/integrations.js). `guide` is the platform's section on the Integrations page.
export const GUIDE_URL = 'https://webmonitor.ruyalab.com/integrations';

export const KEY_HELP = {
  wordpress: {
    steps: ['Install the Web Monitor plugin on the site (download it from the guide, then Plugins → Add New → Upload Plugin, and Activate).', 'In WordPress admin open Settings → Web Monitor API and copy the key shown there.'],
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
    steps: ['Copy the api/ folder from the Core PHP zip (in the guide) into your site root.', 'You choose the key: put a long random key in api/webmonitor-config.php (for example from openssl rand -hex 32), then paste the same key here.'],
    guide: 'php',
  },
  other: {
    steps: ['Use the key your own /api/webmonitor/health endpoint checks (Authorization: Bearer <key>).', 'No endpoint yet? The guide shows the small JSON answer it needs.'],
    guide: 'custom',
  },
};

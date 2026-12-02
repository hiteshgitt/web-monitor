// What each plan includes. Shared by the upgrade dialog and the marketing site,
// so the promise and the product never drift apart. Only list features that exist.

// Every new account starts with this many days of Pro (no card). Same value as TRIAL_DAYS in worker/src/lib/plans.js.
export const TRIAL_DAYS = 7;

export const PLANS = {
  basic: {
    name: 'Basic',
    price: 'Free',
    tagline: 'Know your sites are up, fast and healthy.',
  },
  pro: {
    name: 'Pro',
    price: 'On request',
    tagline: 'Deep analytics, AI insights and audits for every site.',
  },
};

// value: true = included, false = not included, string = included with this detail
export const PLAN_COMPARISON = [
  { group: 'Monitoring' },
  { feature: 'Websites monitored', basic: 'Unlimited', pro: 'Unlimited' },
  { feature: 'Health check frequency', basic: 'Every minute', pro: 'Every minute' },
  { feature: 'Real response time & uptime (failures re-checked before an outage is recorded)', basic: true, pro: true },
  { feature: 'Downtime incidents & 30-day history', basic: true, pro: true },
  { feature: 'SEO & security scores with fix checklist', basic: true, pro: true },
  { feature: 'Component alerts: database, cron, disk and inodes, from the integration', basic: true, pro: true },
  { feature: 'Web dashboard & mobile app', basic: true, pro: true },
  { group: 'Advanced view (Pro)' },
  { feature: 'AI insights & Zealot assistant', basic: false, pro: true },
  { feature: 'Plugin & package audit (outdated, inactive)', basic: false, pro: true },
  { feature: 'Known vulnerabilities with CVSS: WordPress plugins & themes, packages, PHP, Node.js, WordPress & Next.js', basic: false, pro: true },
  { feature: 'Release Radar: security releases from announcement to patched', basic: false, pro: true },
  { feature: 'Error tracking with stack traces, suspicious-file scan (file and line)', basic: false, pro: true },
  { feature: 'Server agent: per-process CPU / memory, disks and inodes, floods and attack attempts per IP', basic: false, pro: true },
  { feature: 'Server infrastructure & downtime hours', basic: false, pro: true },
  { feature: 'PageSpeed & Core Web Vitals', basic: false, pro: true },
  { feature: 'Deep security: SSL grade, malware, vulnerabilities', basic: false, pro: true },
  { feature: 'Logs, alert center & CSV reports', basic: false, pro: true },
  { feature: 'Client report (PDF) with vulnerability assessment, client links & monthly email', basic: false, pro: true },
  { feature: 'Verifiable Security Assessment Attestation (90 days, QR code)', basic: false, pro: true },
  { feature: 'Accessibility scans (WCAG 2.1 AA) with score, trend and regression alerts', basic: false, pro: true },
  { feature: 'WordPress login and admin alerts: brute force, suspicious logins, new admins, plugin changes', basic: false, pro: true },
  { feature: 'Slack and webhook alerts, agency branding on client reports', basic: false, pro: true },
];

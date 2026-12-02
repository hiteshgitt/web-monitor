import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  ArrowRight, Zap, BellRing, ShieldCheck, Search, Brain, Puzzle, Plug, KeyRound, Smartphone,
  CheckCircle2, Activity, Menu, X, Monitor, Sparkles, Download, Radar, ShieldAlert, Clock,
} from 'lucide-react';
import Logo from '../Logo';
import PlatformIcon from '../PlatformIcon';
import PlanComparison from '../pro/PlanComparison';
import { PLANS } from '../../config/plans';
import { EARLY_ACCESS_APK } from '../../config/mobile';
import { useAuth } from '../../contexts/AuthContext';
import useReveal from '../../hooks/useReveal';

const NAV = [
  { href: '#features', label: 'Features' },
  { href: '#radar', label: 'Release Radar' },
  { href: '#how', label: 'How it works' },
  { href: '#plans', label: 'Plans' },
  { href: '#app', label: 'Mobile app' },
];

const PLATFORMS = [
  { id: 'wordpress', name: 'WordPress' },
  { id: 'laravel', name: 'Laravel' },
  { id: 'nextjs', name: 'Next.js' },
  { id: 'codeigniter', name: 'CodeIgniter' },
  { id: 'php', name: 'Core PHP' },
];

const FEATURES = [
  { icon: Zap, title: 'Real response times', text: 'Every site is checked each minute from our server. You see the true round trip, not an estimate.' },
  { icon: BellRing, title: 'Downtime incidents', text: 'An incident opens the moment a site stops answering and closes when it recovers — with the exact error.' },
  { icon: ShieldCheck, title: 'Security health', text: 'SSL status, outdated plugins and security tooling reported straight from your site’s integration.' },
  { icon: Search, title: 'SEO checks', text: 'Missing descriptions, heading structure, alt text and links — turned into a clear fix checklist.' },
  { icon: Brain, title: 'AI insights', text: 'Pro: an AI assistant reads your real site data and explains what to fix first.', pro: true },
  { icon: Puzzle, title: 'Plugin and package audits', text: 'Pro: every plugin and package with its latest release, outdated and inactive ones flagged.', pro: true },
  { icon: ShieldAlert, title: 'Known vulnerabilities with CVSS', text: 'Pro: WordPress plugins and themes checked against the official CVE List, npm and Composer packages against OSV.dev, plus your PHP, Node.js and WordPress versions. Each issue comes with its CVSS score and the version that fixes it.', pro: true },
  { icon: Activity, title: 'Root-cause diagnosis', text: 'When a site goes down we say what broke (database, PHP memory, a fatal error) and what to do, not just “500”.' },
  { icon: Radar, title: 'Release Radar', text: 'Pro: PHP, Node.js, WordPress and Next.js security releases matched to your sites, from the announcement to proof each one is patched.', pro: true },
  { icon: Monitor, title: 'Server agent', text: 'Pro: one command on your VPS. CPU and memory per process, disks and inodes, request floods and XSS / SQL-injection attempts per IP from your nginx or Apache logs, with alerts.', pro: true },
  { icon: CheckCircle2, title: 'Client-ready assessment report', text: 'Pro: one PDF per site with uptime, speed, SSL, vulnerabilities by severity and CVSS, and exactly what was and was not assessed. Share a link or email it monthly, and issue a verifiable Security Attestation when nothing critical or high is open. Automated, not a CERT-In VAPT certificate.', pro: true },
  { icon: Search, title: 'Error tracking and file scan', text: 'Pro: every error with its file, line and stack trace, and a scan for backdoors, web shells and injected code with the exact line.', pro: true },
  { icon: KeyRound, title: 'Login and admin alerts (WordPress)', text: 'Pro: alerts for password-guessing attacks, a successful login right after many failures, a new administrator, and plugins or themes installed or switched. Reads Wordfence login records too.', pro: true },
  { icon: CheckCircle2, title: 'Accessibility (WCAG 2.1 AA)', text: 'Pro: weekly scans of your key pages for missing alt text, unlabeled forms, empty links and buttons, headings, page language and blocked zoom, each mapped to its WCAG criterion with the fix, a score and alerts when it gets worse.', pro: true },
  { icon: Activity, title: 'Inode monitoring', text: 'The file count on your hosting, read by the integration, with an alert before the limit stops uploads, email and caching. No server access needed.' },
];

// Release Radar: the three moments of a security release, as a site owner experiences them.
const RADAR_STEPS = [
  { icon: BellRing, when: 'Before the release', title: 'Know which sites are affected', text: 'A security release is announced. We match it to the exact PHP, Node.js, WordPress or Next.js version each site runs and send the mitigation to apply now, plus the release time.' },
  { icon: ShieldAlert, when: 'Release day', title: 'The exact upgrade, per site', text: 'The moment the fix ships you get the version to install on every affected site. Sites whose settings rule the issue out are marked not exposed, so you fix what matters first.' },
  { icon: CheckCircle2, when: 'After you upgrade', title: 'Proof it is patched', text: 'Our one-minute checks see the new version live and confirm it: “patched in 3 h 12 min”. Agencies get a fleet view and a PDF patch report for clients.' },
];

const RUYASHIELD_URL = 'https://ruyashield.ruyalab.com';
const RUYASHIELD_POINTS = [
  { icon: ShieldCheck, title: 'Findings on every site', text: 'Pro: open vulnerabilities by severity and the latest assessment, on the Security tab and in the app.' },
  { icon: BellRing, title: 'Alerts on critical issues', text: 'Pro: a notification when RuyaShield finds a new critical or high issue on a site you monitor.' },
  { icon: Search, title: 'Scan in one click', text: 'Ask RuyaShield to scan a site from Web Monitor. Nothing runs until you accept it in RuyaShield.' },
  { icon: Puzzle, title: 'Vulnerable packages and suspicious files become findings', text: 'Pro: vulnerable packages arrive in RuyaShield with the CVE, the fixed version and a re-test that confirms the upgrade. Suspicious files from the file scan arrive with the file and line; files you mark safe stay out.' },
];

const STEPS = [
  { icon: Plug, title: 'Install the integration', text: 'Add the Web Monitor plugin to WordPress, or the package to your Laravel, Next.js or PHP app.' },
  { icon: KeyRound, title: 'Connect with your API key', text: 'Paste the site URL and its API key. We verify the connection before saving.' },
  { icon: Activity, title: 'Watch it live', text: 'Checks start immediately. Follow uptime, speed and issues on the web or your phone.' },
];

// Section wrapper with a fade/slide-in when scrolled into view
const Reveal = ({ children, className = '', delay = 0, as: Tag = 'div', ...rest }) => {
  const [ref, visible] = useReveal();
  return (
    <Tag
      ref={ref}
      style={{ transitionDelay: `${delay}ms` }}
      className={`transition-all duration-700 ease-out ${visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'} ${className}`}
      {...rest}
    >
      {children}
    </Tag>
  );
};

// Interactive hero preview of the dashboard. Uses sample data and says so.
const SAMPLE_SITES = [
  { name: 'Northwind Store', url: 'northwind.example', score: 92, ms: 412, status: 'healthy' },
  { name: 'Acme Blog', url: 'blog.acme.example', score: 74, ms: 1280, status: 'warning' },
  { name: 'Studio Portfolio', url: 'studio.example', score: 88, ms: 655, status: 'healthy' },
];

const ProductPreview = () => {
  const [active, setActive] = useState(0);
  const [bars, setBars] = useState(() => Array.from({ length: 18 }, (_, i) => 35 + ((i * 37) % 45)));
  const site = SAMPLE_SITES[active];

  // Gently animate the sample chart so the preview feels alive
  useEffect(() => {
    const id = setInterval(() => {
      setBars((prev) => [...prev.slice(1), 30 + Math.round(Math.random() * 55)]);
    }, 1200);
    return () => clearInterval(id);
  }, []);

  const tone = (s) => (s >= 80 ? 'text-good' : s >= 60 ? 'text-warn' : 'text-bad');

  return (
    <div className="relative">
      <div className="absolute -inset-6 bg-white/20 blur-3xl rounded-[40px]" />
      <div className="relative bg-white rounded-3xl shadow-frame overflow-hidden flex text-left">
        <div className="hidden sm:flex w-14 bg-linear-to-b from-brand-400 to-brand-600 flex-col items-center py-4 gap-4">
          <Logo variant="white" className="h-3" />
          {[0, 1, 2].map((i) => <span key={i} className={`w-7 h-7 rounded-lg ${i === 0 ? 'bg-white' : 'bg-white/20'}`} />)}
        </div>
        <div className="w-36 sm:w-48 shrink-0 bg-canvas p-2 sm:p-3 space-y-2">
          {SAMPLE_SITES.map((s, i) => (
            <button
              key={s.name}
              type="button"
              onMouseEnter={() => setActive(i)}
              onClick={() => setActive(i)}
              className={`w-full text-left rounded-xl px-3 py-2 transition-all duration-300 ${i === active ? 'bg-white shadow-card scale-[1.03]' : 'bg-white/50 hover:bg-white'}`}
            >
              <div className="text-[9px] text-ink-muted truncate">{s.url}</div>
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-bold text-ink truncate">{s.name}</span>
                <span className={`text-sm font-extrabold ${tone(s.score)}`}>{s.score}</span>
              </div>
            </button>
          ))}
        </div>
        <div className="flex-1 p-4 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[15px] font-semibold text-ink truncate">{site.name}</span>
            <span className="px-2 py-0.5 rounded-md bg-brand-50 text-[10px] font-bold text-ink">{site.ms} ms</span>
            <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${site.status === 'healthy' ? 'bg-good-soft text-good' : 'bg-warn-soft text-warn'}`}>{site.score}</span>
          </div>
          <div className="flex gap-3 mt-2 text-[9px] font-bold uppercase tracking-wider text-ink-muted">
            <span className="text-brand-600 border-b-2 border-brand-600 pb-1">Overview</span><span>Performance</span><span>SEO</span>
          </div>
          <div className={`mt-3 rounded-xl p-2.5 text-white bg-linear-to-br ${site.status === 'healthy' ? 'from-emerald-300 to-good' : 'from-amber-300 to-warn'} transition-colors duration-500`}>
            <div className="flex items-center gap-1.5 text-[11px] font-bold">
              <CheckCircle2 size={13} /> {site.status === 'healthy' ? 'All systems healthy' : 'Needs attention'}
            </div>
          </div>
          <div className="mt-3 h-20 flex items-end gap-1">
            {bars.map((h, i) => (
              <span key={i} className="flex-1 rounded-t bg-linear-to-t from-brand-300 to-brand-500 transition-all duration-700" style={{ height: `${h}%` }} />
            ))}
          </div>
        </div>
      </div>
      <p className="relative text-center text-[11px] font-semibold text-white/70 mt-3">Interactive preview · sample data</p>
    </div>
  );
};

const LandingPage = () => {
  const { status } = useAuth();
  const signedIn = status === 'signed-in';
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const primaryCta = signedIn
    ? <Link to="/app" className="btn-primary !h-12 !px-7 !text-[13px] !bg-none !bg-white !text-brand-700">Open dashboard <ArrowRight size={16} /></Link>
    : <Link to="/signup" className="btn-primary !h-12 !px-7 !text-[13px] !bg-none !bg-white !text-brand-700">Start free <ArrowRight size={16} /></Link>;

  return (
    <div className="bg-white text-ink overflow-x-hidden">
      {/* Nav */}
      <header className={`fixed top-0 inset-x-0 z-40 transition-all duration-300 ${scrolled ? 'bg-white/90 backdrop-blur-md shadow-card' : 'bg-transparent'}`}>
        <div className="max-w-7xl mx-auto px-5 lg:px-8 h-18 py-4 flex items-center justify-between">
          <a href="#top" className="flex items-center gap-2.5">
            <Logo variant={scrolled ? 'brand' : 'white'} className="h-6" />
            <span className={`font-extrabold text-lg tracking-tight ${scrolled ? 'text-ink' : 'text-white'}`}>Web Monitor</span>
          </a>
          <nav className="hidden md:flex items-center gap-8">
            {NAV.map((item) => (
              <a key={item.href} href={item.href} className={`text-sm font-bold transition-colors ${scrolled ? 'text-ink-soft hover:text-brand-600' : 'text-white/85 hover:text-white'}`}>{item.label}</a>
            ))}
            <Link to="/integrations" className={`text-sm font-bold transition-colors ${scrolled ? 'text-ink-soft hover:text-brand-600' : 'text-white/85 hover:text-white'}`}>Integrations</Link>
          </nav>
          <div className="hidden md:flex items-center gap-3">
            {signedIn ? (
              <Link to="/app" className="btn-primary">Dashboard <ArrowRight size={14} /></Link>
            ) : (
              <>
                <Link to="/login" className={`text-sm font-bold px-3 ${scrolled ? 'text-ink-soft hover:text-brand-600' : 'text-white hover:text-white/80'}`}>Sign in</Link>
                <Link to="/signup" className="btn-primary">Get started</Link>
              </>
            )}
          </div>
          <button type="button" className={`md:hidden w-10 h-10 rounded-xl flex items-center justify-center ${scrolled ? 'text-ink' : 'text-white'}`} onClick={() => setMenuOpen((v) => !v)} aria-label="Menu">
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>
        {menuOpen && (
          <div className="md:hidden bg-white shadow-card px-5 pb-5 pt-2 space-y-1 animate-fade-in">
            {NAV.map((item) => (
              <a key={item.href} href={item.href} onClick={() => setMenuOpen(false)} className="block py-2.5 font-bold text-ink-soft">{item.label}</a>
            ))}
            <Link to="/integrations" className="block py-2.5 font-bold text-ink-soft">Integrations</Link>
            <div className="flex gap-2 pt-3">
              {signedIn ? <Link to="/app" className="btn-primary flex-1">Open dashboard</Link> : (
                <>
                  <Link to="/login" className="flex-1 h-10 rounded-xl border border-brand-200 text-brand-700 font-bold text-[12px] uppercase tracking-wider flex items-center justify-center">Sign in</Link>
                  <Link to="/signup" className="btn-primary flex-1">Get started</Link>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Hero */}
      <section id="top" className="relative pt-32 pb-24 lg:pt-40 lg:pb-32 bg-linear-to-br from-brand-400 via-brand-500 to-brand-700 overflow-hidden">
        <div className="absolute -top-40 -right-40 w-[520px] h-[520px] rounded-full bg-white/10 animate-float" />
        <div className="absolute -bottom-52 -left-32 w-[480px] h-[480px] rounded-full bg-white/5" />
        <div className="relative max-w-7xl mx-auto px-5 lg:px-8 grid lg:grid-cols-[1.05fr_1fr] gap-14 items-center">
          <div className="text-white min-w-0">
            <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/15 backdrop-blur-sm text-[12px] font-bold">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" /> Live checks every minute
            </span>
            <h1 className="mt-6 text-[34px] sm:text-5xl lg:text-6xl font-extrabold leading-[1.08] tracking-tight">
              Know the moment your sites slow down or go dark.
            </h1>
            <p className="mt-6 text-lg text-white/80 max-w-xl">
              Web Monitor watches your WordPress, Laravel, Next.js and PHP websites around the clock — real response
              times, downtime incidents, errors, security and SEO health — on the web and on your phone.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              {primaryCta}
              <a href="#plans" className="h-12 px-6 rounded-xl border border-white/40 text-white font-bold text-[13px] uppercase tracking-[0.08em] flex items-center hover:bg-white/10 transition-colors">Compare plans</a>
            </div>
            <div className="mt-10 flex items-center gap-5 text-white/80 text-sm font-semibold flex-wrap">
              {['Free Basic plan', 'No card required', 'Web + mobile'].map((t) => (
                <span key={t} className="flex items-center gap-1.5"><CheckCircle2 size={16} className="text-emerald-300" /> {t}</span>
              ))}
            </div>
          </div>
          <Reveal delay={150} className="min-w-0"><ProductPreview /></Reveal>
        </div>
      </section>

      {/* Platforms */}
      <section className="py-12 border-b border-brand-100">
        <div className="max-w-6xl mx-auto px-5 flex flex-col md:flex-row items-center gap-6 md:gap-10 justify-center">
          <span className="label-caps">Works with</span>
          <div className="flex flex-wrap justify-center gap-3">
            {PLATFORMS.map((p) => (
              <Link key={p.id} to={`/integrations#${p.id}`} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-canvas text-sm font-bold text-ink-soft hover:bg-brand-50 hover:text-brand-700 hover:-translate-y-0.5 transition-all">
                <PlatformIcon platform={p.id} className="w-5 h-5" /> {p.name}
              </Link>
            ))}
            <Link to="/integrations#custom" className="flex items-center gap-2 px-4 py-2 rounded-xl bg-canvas text-sm font-bold text-ink-soft hover:bg-brand-50 hover:text-brand-700 hover:-translate-y-0.5 transition-all">
              + Any stack
            </Link>
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="py-24 lg:py-32 bg-[radial-gradient(circle_at_top,var(--color-brand-50),white_60%)]">
        <div className="max-w-7xl mx-auto px-5 lg:px-8">
          <Reveal className="text-center max-w-2xl mx-auto">
            <span className="label-caps !text-brand-600">Features</span>
            <h2 className="mt-3 text-3xl sm:text-4xl font-extrabold tracking-tight">Everything you need to keep sites healthy</h2>
            <p className="mt-4 text-ink-muted text-lg">Every number comes from a real check of your site. If something can’t be measured, we say so instead of guessing.</p>
          </Reveal>
          <div className="mt-16 grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {FEATURES.map(({ icon: Icon, title, text, pro }, i) => (
              <Reveal key={title} delay={i * 80} className="group panel p-7 hover:-translate-y-1.5 hover:shadow-card-hover !transition-all">
                <div className="flex items-center justify-between">
                  <span className="w-12 h-12 rounded-2xl bg-linear-to-br from-brand-400 to-brand-600 text-white flex items-center justify-center shadow-btn group-hover:scale-110 transition-transform duration-300">
                    <Icon size={22} />
                  </span>
                  {pro && <span className="px-2 py-0.5 rounded-md bg-brand-50 text-brand-700 text-[10px] font-extrabold tracking-wider flex items-center gap-1"><Sparkles size={10} /> PRO</span>}
                </div>
                <h3 className="mt-5 text-lg font-bold">{title}</h3>
                <p className="mt-2 text-ink-muted leading-relaxed">{text}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Release Radar */}
      <section id="radar" className="py-24 lg:py-32 bg-linear-to-b from-white to-brand-50/60">
        <div className="max-w-7xl mx-auto px-5 lg:px-8">
          <Reveal className="text-center max-w-3xl mx-auto">
            <span className="label-caps !text-brand-600 inline-flex items-center gap-1.5"><Radar size={14} /> Release Radar · Pro</span>
            <h2 className="mt-3 text-3xl sm:text-4xl font-extrabold tracking-tight">Security releases, from announcement to patched</h2>
            <p className="mt-4 text-ink-muted text-lg">Scanners see your site from outside. Our integration runs inside it, so we know the exact PHP, Node.js, WordPress or Next.js version and the settings that decide whether an issue applies. Then we follow every release until each site is fixed.</p>
          </Reveal>
          <div className="mt-16 grid md:grid-cols-3 gap-6">
            {RADAR_STEPS.map(({ icon: Icon, when, title, text }, i) => (
              <Reveal key={title} delay={i * 100} className="panel p-7 relative">
                <span className="text-[11px] font-extrabold uppercase tracking-widest text-brand-600 flex items-center gap-1.5"><Clock size={12} /> {when}</span>
                <span className="mt-4 w-12 h-12 rounded-2xl bg-linear-to-br from-brand-400 to-brand-600 text-white flex items-center justify-center shadow-btn"><Icon size={22} /></span>
                <h3 className="mt-5 text-lg font-bold">{title}</h3>
                <p className="mt-2 text-ink-muted leading-relaxed">{text}</p>
              </Reveal>
            ))}
          </div>
          <Reveal className="mt-10 panel p-6 sm:p-7 max-w-4xl mx-auto">
            <div className="text-[11px] font-extrabold uppercase tracking-widest text-ink-muted">Example notification</div>
            <div className="mt-3 flex gap-4">
              <span className="w-10 h-10 rounded-xl bg-bad-soft text-bad flex items-center justify-center shrink-0"><ShieldAlert size={18} /></span>
              <div>
                <div className="font-bold text-ink">Security release ahead: PHP security releases (critical)</div>
                <p className="text-[14px] text-ink-soft mt-1">Due 19 Nov, 14:00 UTC. Affects shop.example.com (PHP 8.4.27) and blog.example.com (PHP 8.3.36). Do this now: set session.upload_progress.enabled=0 in php.ini and restart PHP.</p>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* How it works */}
      <section id="how" className="py-24 lg:py-32 bg-canvas">
        <div className="max-w-6xl mx-auto px-5 lg:px-8">
          <Reveal className="text-center max-w-2xl mx-auto">
            <span className="label-caps !text-brand-600">How it works</span>
            <h2 className="mt-3 text-3xl sm:text-4xl font-extrabold tracking-tight">Monitoring in three steps</h2>
          </Reveal>
          <div className="mt-16 grid md:grid-cols-3 gap-6 relative">
            <div className="hidden md:block absolute top-10 left-[16%] right-[16%] h-0.5 bg-linear-to-r from-brand-200 via-brand-400 to-brand-200" />
            {STEPS.map(({ icon: Icon, title, text }, i) => (
              <Reveal key={title} delay={i * 120} className="relative text-center">
                <span className="relative mx-auto w-20 h-20 rounded-3xl bg-white shadow-card flex items-center justify-center text-brand-600">
                  <Icon size={30} />
                  <span className="absolute -top-2 -right-2 w-7 h-7 rounded-full bg-brand-600 text-white text-[12px] font-extrabold flex items-center justify-center shadow-btn">{i + 1}</span>
                </span>
                <h3 className="mt-6 text-lg font-bold">{title}</h3>
                <p className="mt-2 text-ink-muted max-w-xs mx-auto">{text}</p>
              </Reveal>
            ))}
          </div>
          <Reveal className="mt-12 text-center">
            <Link to="/integrations" className="btn-primary !h-12 !px-7">Setup guides & downloads <ArrowRight size={16} /></Link>
          </Reveal>
        </div>
      </section>

      {/* Plans */}
      <section id="plans" className="py-24 lg:py-32">
        <div className="max-w-5xl mx-auto px-5 lg:px-8">
          <Reveal className="text-center max-w-2xl mx-auto">
            <span className="label-caps !text-brand-600">Plans</span>
            <h2 className="mt-3 text-3xl sm:text-4xl font-extrabold tracking-tight">Start free. Go Pro when you need depth.</h2>
          </Reveal>
          <div className="mt-14 grid md:grid-cols-2 gap-6">
            {['basic', 'pro'].map((id, i) => {
              const plan = PLANS[id];
              const isPro = id === 'pro';
              return (
                <Reveal key={id} delay={i * 120} className={`rounded-3xl p-8 ${isPro ? 'bg-linear-to-br from-brand-500 to-brand-700 text-white shadow-frame md:-translate-y-3' : 'panel'}`}>
                  <div className="flex items-center justify-between">
                    <h3 className="text-xl font-extrabold flex items-center gap-2">{isPro && <Sparkles size={18} />} {plan.name}</h3>
                    {isPro && <span className="px-3 py-1 rounded-full bg-white/20 text-[11px] font-bold uppercase tracking-wider">Advanced view</span>}
                  </div>
                  <div className={`mt-5 text-4xl font-extrabold tracking-tight ${isPro ? '' : 'text-ink'}`}>{plan.price}</div>
                  <p className={`mt-2 ${isPro ? 'text-white/80' : 'text-ink-muted'}`}>{plan.tagline}</p>
                  <Link
                    to={signedIn ? '/app' : '/signup'}
                    className={isPro
                      ? 'mt-8 h-12 rounded-xl bg-white text-brand-700 font-bold text-[13px] uppercase tracking-[0.08em] flex items-center justify-center gap-2 hover:-translate-y-0.5 transition-transform'
                      : 'btn-primary w-full !h-12 mt-8'}
                  >
                    {isPro ? 'Request Pro' : 'Start free'} <ArrowRight size={16} />
                  </Link>
                  {isPro && <p className="mt-3 text-center text-[12px] text-white/70">Every new account starts with 7 days of Pro, no card needed. After that, request Pro from your dashboard and our team activates it.</p>}
                </Reveal>
              );
            })}
          </div>
          <Reveal delay={150} className="mt-12">
            <PlanComparison />
          </Reveal>
        </div>
      </section>

      {/* Mobile app */}
      <section id="app" className="py-24 lg:py-32 bg-canvas overflow-hidden">
        <div className="max-w-6xl mx-auto px-5 lg:px-8 grid lg:grid-cols-2 gap-16 items-center">
          <Reveal>
            <span className="label-caps !text-brand-600">Mobile app</span>
            <h2 className="mt-3 text-3xl sm:text-4xl font-extrabold tracking-tight">Your sites, in your pocket</h2>
            <p className="mt-4 text-ink-muted text-lg">The same live dashboard on Android and iPhone, with push alerts the moment a site goes down. Use the web dashboard on desktop whenever you prefer a big screen.</p>
            <div className="mt-8 rounded-3xl bg-white shadow-card p-5 flex flex-col sm:flex-row sm:items-center gap-4">
              <div className="flex-1 min-w-0">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-brand-50 text-brand-700 text-[11px] font-extrabold uppercase tracking-wider">
                  <Sparkles size={12} /> Android early access
                </span>
                <p className="mt-2 text-sm text-ink-muted">
                  {EARLY_ACCESS_APK.enabled
                    ? `Download the current Android build (v${EARLY_ACCESS_APK.version}) while Google Play and the App Store are on the way. About ${EARLY_ACCESS_APK.sizeMb} MB — Wi-Fi is best. Android may ask you to allow installs from your browser.`
                    : 'Google Play and the App Store are on the way. Use the web dashboard today, and check back here for the Android early-access APK.'}
                </p>
              </div>
              {EARLY_ACCESS_APK.enabled ? (
                <a href={EARLY_ACCESS_APK.url} className="btn-primary !h-12 !px-6 shrink-0" download>
                  <Download size={16} /> Download APK <span className="opacity-70 normal-case tracking-normal">v{EARLY_ACCESS_APK.version}</span>
                </a>
              ) : (
                <span className="h-12 px-6 rounded-2xl bg-brand-50 text-brand-700 font-extrabold text-[11px] uppercase tracking-widest flex items-center justify-center shrink-0">Coming soon</span>
              )}
            </div>
            {EARLY_ACCESS_APK.whatsNew?.length ? (
              <div className="mt-5 rounded-3xl border border-brand-100 bg-white/80 p-5">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[11px] font-extrabold uppercase tracking-widest text-brand-700">What’s new</p>
                  <span className="text-[11px] font-extrabold uppercase tracking-widest text-ink-muted">
                    Shipping in v{EARLY_ACCESS_APK.nextVersion || EARLY_ACCESS_APK.version}
                  </span>
                </div>
                <ul className="mt-3 space-y-2">
                  {EARLY_ACCESS_APK.whatsNew.map((item) => (
                    <li key={item} className="flex gap-2 text-sm text-ink-soft font-semibold leading-snug">
                      <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-brand-500 shrink-0" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="mt-6 flex flex-wrap gap-3">
              {['Google Play', 'App Store'].map((store) => (
                <span key={store} className="h-14 px-5 rounded-2xl bg-ink text-white flex items-center gap-3 opacity-80 cursor-default">
                  <Smartphone size={22} />
                  <span className="leading-tight">
                    <span className="block text-[10px] uppercase tracking-wider text-white/60">Coming soon on</span>
                    <span className="block font-bold">{store}</span>
                  </span>
                </span>
              ))}
              <Link to={signedIn ? '/app' : '/signup'} className="h-14 px-5 rounded-2xl bg-white shadow-card text-brand-700 flex items-center gap-3 font-bold hover:-translate-y-0.5 transition-transform">
                <Monitor size={22} /> Use the web app now
              </Link>
            </div>
          </Reveal>
          <Reveal delay={150} className="flex justify-center">
            <div className="relative w-64 h-[520px] rounded-[44px] bg-ink p-3 shadow-frame rotate-3 hover:rotate-0 transition-transform duration-500">
              <div className="w-full h-full rounded-[34px] overflow-hidden bg-canvas">
                <div className="bg-linear-to-r from-brand-400 to-brand-600 px-4 pt-8 pb-5 rounded-b-3xl">
                  <Logo variant="white" className="h-5" />
                  <div className="text-white/80 text-[11px] font-semibold mt-2">Sample sites</div>
                </div>
                <div className="p-3 space-y-2.5">
                  {SAMPLE_SITES.map((s) => (
                    <div key={s.name} className="bg-white rounded-2xl px-3 py-2.5 shadow-sm">
                      <div className="flex justify-between items-center">
                        <span className="text-[12px] font-bold text-ink">{s.name}</span>
                        <span className={`text-sm font-extrabold ${s.score >= 80 ? 'text-good' : 'text-warn'}`}>{s.score}</span>
                      </div>
                      <div className="flex justify-between text-[10px] text-ink-muted mt-1.5 pt-1.5 border-t border-brand-100">
                        <span className="flex items-center gap-1"><span className={`w-1.5 h-1.5 rounded-full ${s.status === 'healthy' ? 'bg-good' : 'bg-warn'}`} />{s.status}</span>
                        <span className="font-bold text-ink">{s.ms} ms</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </section>

      {/* RuyaShield: the sister security product */}
      <section id="ruyashield" className="py-24 lg:py-32 bg-canvas">
        <div className="max-w-7xl mx-auto px-5 lg:px-8 grid gap-12 lg:grid-cols-2 lg:items-center">
          <Reveal>
            <span className="text-xs font-extrabold uppercase tracking-widest text-brand-600">Works with RuyaShield</span>
            <h2 className="mt-3 text-3xl sm:text-4xl font-extrabold tracking-tight">Uptime and security, side by side</h2>
            <p className="mt-4 text-lg text-ink-soft">
              RuyaShield, also by Ruyalab, scans the sites you own for security issues and re-tests every fix. Connect it to Web Monitor and each site’s open findings sit right next to its uptime.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href={RUYASHIELD_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-brand-600 text-white font-bold hover:bg-brand-700">
                Explore RuyaShield <ArrowRight size={16} />
              </a>
              <Link to="/app?connect=ruyashield" className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl border border-brand-200 font-bold text-brand-700 hover:bg-brand-50">
                Connect your account
              </Link>
            </div>
          </Reveal>
          <ul className="grid gap-4 sm:grid-cols-3 lg:grid-cols-1">
            {RUYASHIELD_POINTS.map(({ icon: Icon, title, text }, i) => (
              <Reveal as="li" key={title} delay={i * 80} className="flex gap-4 rounded-3xl bg-white border border-brand-100 p-5 shadow-card">
                <div className="w-11 h-11 rounded-2xl bg-brand-50 text-brand-600 flex items-center justify-center shrink-0"><Icon size={20} /></div>
                <div>
                  <h3 className="font-bold">{title}</h3>
                  <p className="mt-1 text-sm text-ink-muted">{text}</p>
                </div>
              </Reveal>
            ))}
          </ul>
        </div>
      </section>

      {/* CTA */}
      <section className="py-20 px-5">
        <Reveal className="relative max-w-5xl mx-auto rounded-[36px] bg-linear-to-br from-brand-400 via-brand-500 to-brand-700 text-white px-8 py-14 text-center overflow-hidden shadow-frame">
          <div className="absolute -top-20 -right-16 w-72 h-72 rounded-full bg-white/10" />
          <h2 className="relative text-3xl sm:text-4xl font-extrabold tracking-tight">Start monitoring in minutes</h2>
          <p className="relative mt-3 text-white/80 text-lg">Free Basic plan. Upgrade to Pro whenever you need the Advanced view.</p>
          <div className="relative mt-8 flex justify-center">{primaryCta}</div>
        </Reveal>
      </section>

      {/* Footer */}
      <footer className="border-t border-brand-100">
        <div className="max-w-7xl mx-auto px-5 lg:px-8 py-10 flex flex-col items-center gap-6 xl:flex-row xl:justify-between">
          <div className="flex items-center gap-2.5">
            <Logo variant="brand" className="h-5" />
            <span className="font-extrabold">Web Monitor</span>
            <a href="https://ruyalab.com/" className="text-ink-muted text-sm hover:text-brand-600">
              Built by Ruyalab
            </a>
          </div>
          <nav className="grid grid-cols-2 gap-x-8 gap-y-2.5 text-center text-sm font-semibold text-ink-muted sm:flex sm:max-w-none sm:flex-wrap sm:justify-center sm:gap-x-4 xl:gap-x-5 xl:flex-nowrap">
            {NAV.map((item) => <a key={item.href} href={item.href} className="whitespace-nowrap hover:text-brand-600">{item.label}</a>)}
            <Link to="/integrations" className="whitespace-nowrap hover:text-brand-600">Integrations</Link>
            <a href={RUYASHIELD_URL} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap hover:text-brand-600">RuyaShield</a>
            <Link to="/login" className="whitespace-nowrap hover:text-brand-600">Sign in</Link>
            <Link to="/privacy" className="whitespace-nowrap hover:text-brand-600">Privacy</Link>
            <Link to="/terms" className="whitespace-nowrap hover:text-brand-600">Terms</Link>
            <Link to="/delete-account" className="whitespace-nowrap hover:text-brand-600">Delete account</Link>
          </nav>
          <p className="text-sm text-ink-muted">
            © {new Date().getFullYear()}{" "}
            <a href="https://ruyalab.com/" className="hover:text-brand-600">
              Ruyalab
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
};

export default LandingPage;

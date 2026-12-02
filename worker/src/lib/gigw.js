// Optional GIGW 3.0 checks (Guidelines for Indian Government Websites) for sites marked as government websites.
// Only checkpoints from the official "Annexure II: Matrix to check conformity" that can be seen in public pages;
// numbers follow that matrix (Quality #, Lifecycle #). Policies that are internal documents can only be "review".
// Preparation for an STQC audit, not a certification.

const strip = (html) => String(html).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, '');
const text = (html) => strip(html).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const links = (html) => [...strip(html).matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map((m) => ({
  href: (/href\s*=\s*["']([^"']*)["']/i.exec(m[1]) || [])[1] || '', label: `${m[2].replace(/<[^>]+>/g, ' ')} ${(/aria-label\s*=\s*["']([^"']*)["']/i.exec(m[1]) || [])[1] || ''} ${(/title\s*=\s*["']([^"']*)["']/i.exec(m[1]) || [])[1] || ''}`.replace(/\s+/g, ' ').trim(), attrs: m[1],
}));
const hasLink = (ls, re) => ls.some((l) => re.test(l.label) || re.test(l.href));

const CHECKS = [
  ['Q1', 'Government emblem or logo on the home page', (h) => (/<img\b[^>]*alt\s*=\s*["'][^"']*(emblem|logo|government of india|भारत सरकार|सत्यमेव)/i.test(h.html) ? 'pass' : 'review'), 'Show the State Emblem or the department logo prominently on the home page.'],
  ['Q2', 'Ownership (ministry, department or organisation) shown', (h) => (/(government of|ministry of|department of|directorate of|भारत सरकार|मंत्रालय|विभाग|निदेशालय)/i.test(text(h.html)) ? 'pass' : 'fail'), 'State which government body owns the site in the header or footer of every page.'],
  ['Q5', '"Last updated" or "last reviewed" date on the home page', (h) => (/(last\s*(updated|reviewed|modified)|updated\s*on|अंतिम\s*(अद्यतन|अपडेट))/i.test(text(h.html)) ? 'pass' : 'fail'), 'Show "Last updated: DD Month YYYY" on the home page, usually in the footer.'],
  ['Q6', 'Downloads list their format and size', (h, all) => {
    const docs = all.flatMap((p) => links(p.html)).filter((l) => /\.(pdf|docx?|xlsx?|pptx?|zip)(\?|$)/i.test(l.href));
    if (!docs.length) return 'pass';
    const ok = docs.filter((l) => /\b(\d+(\.\d+)?\s?(kb|mb)|pdf|doc|xls)\b/i.test(l.label)).length;
    return ok === docs.length ? 'pass' : ok ? 'review' : 'fail';
  }, 'Next to each download, give its format and size, e.g. "Annual report (PDF, 2.4 MB)".'],
  ['Q9', '"About Us" page linked', (h) => (hasLink(links(h.html), /about\s*us|हमारे\s*बारे|परिचय/i) ? 'pass' : 'fail'), 'Link an "About Us" page from the home page.'],
  ['Q10', '"Contact Us" linked from every page', (h, all) => (all.every((p) => hasLink(links(p.html), /contact|संपर्क/i)) ? 'pass' : hasLink(links(h.html), /contact|संपर्क/i) ? 'review' : 'fail'), 'Link "Contact Us" from the home page and every other page (a footer link works).'],
  ['Q11', 'Feedback page or form', (h) => (hasLink(links(h.html), /feedback|प्रतिक्रिया|सुझाव/i) ? 'pass' : 'fail'), 'Provide an online feedback form linked from the home page.'],
  ['Q12', 'Link to the National Portal of India', (h) => (hasLink(links(h.html), /india\.gov\.in|national portal|राष्ट्रीय पोर्टल/i) ? 'pass' : 'fail'), 'Add a prominent link to https://www.india.gov.in on the home page.'],
  ['Q14', 'Help section linked from every page', (h, all) => (all.every((p) => hasLink(links(p.html), /\bhelp\b|सहायता/i)) ? 'pass' : hasLink(links(h.html), /\bhelp\b|सहायता/i) ? 'review' : 'fail'), 'Link a Help page (how to use the site, file formats, plug-ins) from every page.'],
  ['Q17', 'Page title, language and meta description', (h, all) => (all.every((p) => /<title>[^<]+<\/title>/i.test(p.html) && /<html\b[^>]*\blang=/i.test(p.html) && /<meta\b[^>]*name\s*=\s*["']description["']/i.test(p.html)) ? 'pass' : 'fail'), 'Give every page a title, <html lang>, and a meta description.'],
  ['Q18', 'Search or Sitemap available', (h) => (hasLink(links(h.html), /sitemap|site\s*map|साइट\s*मैप/i) || /<input\b[^>]*type\s*=\s*["']?search|role\s*=\s*["']?search|name\s*=\s*["']?(s|q|search)["'\s>]/i.test(h.html) ? 'pass' : 'fail'), 'Provide site search and a Sitemap page linked from the home page.'],
  ['Q18', '"Terms and Conditions" linked on the home page', (h) => (hasLink(links(h.html), /terms|नियम|शर्त/i) ? 'pass' : 'fail'), 'Link "Terms and Conditions of use" from the home page.'],
  ['Q19', 'Data tables have header cells', (h, all) => {
    const tables = all.flatMap((p) => [...strip(p.html).matchAll(/<table\b[\s\S]*?<\/table>/gi)].map((m) => m[0]));
    if (!tables.length) return 'pass';
    return tables.every((t) => /<th\b/i.test(t) || /role\s*=\s*["']?presentation/i.test(t)) ? 'pass' : 'fail';
  }, 'Use <th> (with scope) for table headers and a <caption> for data tables.'],
  ['Q21', 'Website on a gov.in or nic.in domain', (h) => (/\.(gov|nic)\.in$/i.test(new URL(h.url).hostname) ? 'pass' : 'review'), 'Government websites are expected on gov.in or nic.in (PSUs and bodies may have exceptions).'],
  ['Q24', 'Social media links', (h) => (hasLink(links(h.html), /twitter\.com|x\.com|facebook\.com|youtube\.com|instagram\.com|linkedin\.com/i) ? 'pass' : 'review'), 'Link the organisation\'s official social media accounts.'],
  ['L3', 'Policies linked: copyright, hyperlinking, privacy, terms', (h, all) => {
    const ls = all.flatMap((p) => links(p.html));
    const found = [/copyright|प्रतिलिप्यधिकार|कॉपीराइट/i, /hyper\s*link|हाइपरलिंक/i, /privacy|गोपनीयता/i, /terms|नियम/i].filter((re) => hasLink(ls, re)).length;
    return found === 4 ? 'pass' : found ? 'review' : 'fail';
  }, 'Publish and link the Copyright, Hyperlinking, Privacy and Terms policies (a "Website Policies" page that holds them all works). CMAP, archival, review, monitoring, contingency and security plans are internal: keep them approved by the Web Information Manager.'],
  ['L8', 'No links to "under construction" pages', (h, all) => (all.some((p) => /under\s*construction|coming\s*soon|निर्माणाधीन/i.test(text(p.html))) ? 'fail' : 'pass'), 'Remove links to pages that are under construction or "coming soon".'],
  ['L10', 'Bilingual (Hindi and English) with a language switch', (h) => (hasLink(links(h.html), /हिन्दी|हिंदी|\bhindi\b/i) || /hreflang\s*=\s*["']hi/i.test(h.html) || /[ऀ-ॿ]{3,}/.test(text(h.html)) && /\b[a-z]{4,}\b/i.test(text(h.html)) ? 'pass' : 'fail'), 'Offer a Hindi version with a prominent language switch on every page, using Unicode.'],
];

/** GIGW 3.0 checkpoints for the scanned pages ([{url, html}], home first). Pure. */
export function gigwChecks(pages) {
  const [home] = pages;
  if (!home) return [];
  return CHECKS.map(([id, title, fn, fix]) => {
    let status;
    try { status = fn(home, pages); } catch { status = 'review'; }
    return { id, title, status, fix };
  });
}

export const GIGW_MANUAL = [
  'STQC / NIC / CERT-In security audit clearance (Security #1)',
  'Web Information Manager nominated and policies approved (Lifecycle #1, #3)',
  'Content accuracy, archival of outdated content and source credits (Quality #3, #7, #8)',
  'Media captions and audio description, timing, error handling (WCAG items needing manual review)',
];

import { API_BASE_URL } from '../config/api';
import { apiFetch } from './session';

// days: 1, 7, 30 or 90; or since: an ISO time to measure from (the "Since…" period).
export async function fetchSiteReport(siteId, days, since = null) {
  const query = since ? `since=${encodeURIComponent(since)}` : `days=${days}`;
  const response = await apiFetch(`${API_BASE_URL}/websites/${siteId}/report?${query}`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The report could not be loaded.');
  return data;
}

async function call(path, options = {}) {
  const response = await apiFetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The request failed.');
  return data;
}

// Saves the site's "Since…" start: 'now', an ISO time, or null to clear it.
export const saveReportSince = (siteId, since) => call(`/websites/${siteId}/report/since`, { method: 'PUT', body: JSON.stringify({ since }) });
// Microsoft Clarity (Pro)
export const fetchClarity = (siteId) => call(`/websites/${siteId}/clarity`);
export const saveClarity = (siteId, body) => call(`/websites/${siteId}/clarity`, { method: 'PUT', body: JSON.stringify(body) });
export const refreshClarityNow = (siteId) => call(`/websites/${siteId}/clarity/refresh`, { method: 'POST' });
export const disconnectClarity = (siteId) => call(`/websites/${siteId}/clarity`, { method: 'DELETE' });
export const listReportShares = (siteId) => call(`/websites/${siteId}/report/shares`);
export const createReportShare = (siteId, body) => call(`/websites/${siteId}/report/shares`, { method: 'POST', body: JSON.stringify(body) });
export const revokeReportShare = (siteId, shareId) => call(`/websites/${siteId}/report/shares/${shareId}`, { method: 'DELETE' });

// A client opening a shared link: no session.
export async function fetchSharedReport(token) {
  const response = await fetch(`${API_BASE_URL}/shared-report/${encodeURIComponent(token)}`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'This report could not be loaded.');
  return data;
}

export const fetchReportEmail = (siteId) => call(`/websites/${siteId}/report/email`);
export const saveReportEmail = (siteId, body) => call(`/websites/${siteId}/report/email`, { method: 'PUT', body: JSON.stringify(body) });
export const sendReportEmailNow = (siteId) => call(`/websites/${siteId}/report/email/send`, { method: 'POST' });

// Security Assessment Attestation (Pro) and its public verification.
export const fetchAttestation = (siteId) => call(`/websites/${siteId}/attestation`);
export const issueAttestation = (siteId) => call(`/websites/${siteId}/attestation`, { method: 'POST' });
export const revokeAttestation = (siteId, id) => call(`/websites/${siteId}/attestation/${id}`, { method: 'DELETE' });
export async function fetchPublicAttestation(id) {
  const response = await fetch(`${API_BASE_URL}/verify/${encodeURIComponent(id)}`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'This attestation could not be loaded.');
  return data;
}

// Agency branding (Pro).
export const fetchBranding = () => call('/auth/branding');
export const saveBranding = (body) => call('/auth/branding', { method: 'PUT', body: JSON.stringify(body) });

// Accessibility (WCAG 2.1 AA) scan (Pro).
export const fetchAccessibility = (siteId) => call(`/websites/${siteId}/accessibility`);
export const scanAccessibilityNow = (siteId) => call(`/websites/${siteId}/accessibility/scan`, { method: 'POST' });

// WordPress logins and admin activity (Pro, plugin 1.8.0+).
export const fetchSecurityActivity = (siteId) => call(`/websites/${siteId}/security-activity`);
export const setGigw = (siteId, enabled) => call(`/websites/${siteId}/gigw`, { method: 'PUT', body: JSON.stringify({ enabled }) });

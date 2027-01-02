// Shared multi-tenant branding loader.
// Resolves the organisation for the current page (via ?org=slug, falling back
// to the TradeGuard tenant so the live production site is unaffected by
// default) and applies its branding to any marked elements + CSS vars.
//
// Usage on a page:
//   import { loadOrg, applyBranding } from '/assets/js/org-brand.js';
//   const org = await loadOrg(supabase);
//   applyBranding(org);
//
// Mark elements to be branded with data attributes:
//   data-org-name     -> org.trading_name || org.name
//   data-org-tagline  -> org.tagline
//   data-org-email    -> sets text + href="mailto:"
//   data-org-phone    -> sets text + href="tel:"

export function currentOrgSlug() {
  return new URLSearchParams(location.search).get('org') || 'tradeguard';
}

export async function loadOrg(supabase) {
  const slug = currentOrgSlug();
  const { data, error } = await supabase
    .from('organisations')
    .select('*')
    .eq('slug', slug)
    .maybeSingle();
  if (error || !data) {
    console.warn('org-brand: could not resolve organisation for slug', slug, error);
    return null;
  }
  return data;
}

export function applyBranding(org) {
  if (!org) return;

  const root = document.documentElement;
  if (org.primary_color) root.style.setProperty('--navy', org.primary_color);
  if (org.accent_color) root.style.setProperty('--teal', org.accent_color);

  const name = org.trading_name || org.name;
  document.querySelectorAll('[data-org-name]').forEach(el => { el.textContent = name; });
  document.querySelectorAll('[data-org-tagline]').forEach(el => {
    if (org.tagline) el.textContent = org.tagline;
  });
  document.querySelectorAll('[data-org-email]').forEach(el => {
    if (!org.contact_email) return;
    el.textContent = org.contact_email;
    if (el.tagName === 'A') el.href = `mailto:${org.contact_email}`;
  });
  document.querySelectorAll('[data-org-phone]').forEach(el => {
    if (!org.contact_phone) return;
    el.textContent = org.contact_phone;
    if (el.tagName === 'A') el.href = `tel:${org.contact_phone.replace(/\s+/g, '')}`;
  });

  if (name) document.title = document.title.replace('TradeGuard Compliance', name);
}

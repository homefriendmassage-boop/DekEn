// Display-only constant. The REAL fee is enforced server-side by the
// jobs_before_insert trigger (public.platform_booking_fee()). Keep them in sync.
export const BOOKING_FEE = 500

export const LIFF_ID = import.meta.env.VITE_LIFF_ID
export const USE_MOCK_LIFF = import.meta.env.VITE_USE_MOCK_LIFF === 'true'
// Where "contact admin to subscribe" points, e.g. https://line.me/R/ti/p/@youroa
export const LINE_OA_URL = import.meta.env.VITE_LINE_OA_URL
// the official LINE the members are sent to when a chat message is blocked (e.g. "@deken"); the link is LINE_OA_URL
export const LINE_OA_ID = import.meta.env.VITE_LINE_OA_ID || '@deken'
// PromptPay ID that receives payments: mobile number, 13-digit national/tax ID, or 15-digit e-wallet ID.
// It is a public receiving address (customers see it in their banking app anyway).
export const PROMPTPAY_ID = import.meta.env.VITE_PROMPTPAY_ID
// Optional: show your bank account for manual transfer (works without PromptPay; also shown beside the QR).
export const BANK = {
  name: import.meta.env.VITE_BANK_NAME,          // e.g. กสิกรไทย
  no: import.meta.env.VITE_BANK_ACCOUNT_NO,      // e.g. 123-4-56789-0
  holder: import.meta.env.VITE_BANK_ACCOUNT_NAME // account holder name
}

export const CATEGORIES = ['bartender', 'ent', 'pr', 'masseuse', 'spa']

// Two LINE Official Accounts share this one app / database: "night" (bartender / ENT / venue PR) and "spa" (masseuse / spa VIP).
// Each has its own LIFF app; the one that opened the page decides which group the customer sees first (see lib/oa.js).
export const GROUPS = { night: ['bartender', 'ent', 'pr'], spa: ['masseuse', 'spa'] }
export const OA_MODES = {
  night: { liffId: LIFF_ID, oaId: '@deken', oaUrl: 'https://line.me/R/ti/p/@deken' },
  spa: { liffId: import.meta.env.VITE_LIFF_ID_SPA || '2000157117-rHgcMxPT', oaId: '@doc5256u', oaUrl: 'https://line.me/R/ti/p/@doc5256u' },
}

// ---- Membership (mirrors public.can_view_category in migration_002.sql) ----
// The database is the authority; this copy only drives UI locks and demo data.
export const MEMBERSHIP_DAYS = 30
export const FREE_RANK_LIMIT = 4
// Display names/looks for the three paid tiers (the DB only knows tier 1/2/3).
export const PLAN_META = {
  1: { name: 'Gold', icon: '🥇', badge: 'bg-gradient-to-r from-yellow-200 via-amber-300 to-amber-500 text-black', ring: 'ring-amber-400', soft: 'bg-amber-400/10' },
  2: { name: 'Platinum', icon: '💠', badge: 'bg-gradient-to-r from-slate-100 via-slate-300 to-slate-400 text-black', ring: 'ring-slate-300', soft: 'bg-slate-300/10' },
  3: { name: 'Diamond', icon: '💎', badge: 'bg-gradient-to-r from-cyan-200 via-sky-300 to-fuchsia-400 text-black', ring: 'ring-cyan-300', soft: 'bg-cyan-300/10' },
}
export const PLANS = [
  { tier: 1, price: 100 },
  { tier: 2, price: 200 },
  { tier: 3, price: 300 },
]
// Lowest tier that can open each category at all.
export const MIN_TIER = { bartender: 0, ent: 0, pr: 0, masseuse: 2, spa: 3 }

export const canViewWorker = (category, rank, tier) =>
  tier >= (MIN_TIER[category] ?? 3) && (tier > 0 || rank <= FREE_RANK_LIMIT)

// Effective tier of a users row (expired membership => 0).
export const tierOf = (me) =>
  me?.vip_expires_at && new Date(me.vip_expires_at) > new Date() && !suspensionOf(me) ? me.vip_tier : 0

// Active suspension of a users row: null, or { forever, until } (permanent = year 9999).
export const suspensionOf = (me) => {
  if (!me?.suspended_until) return null
  const until = new Date(me.suspended_until)
  if (!(until > new Date())) return null
  return { forever: until.getFullYear() >= 9000, until }
}

import liff from '@line/liff'
import { LINE_OA_ID, LINE_OA_URL, OA_MODES, USE_MOCK_LIFF } from '../config'

// Which of our two Official Accounts opened the app: 'night' | 'spa' | null (a plain browser / unknown: the old category picker).
// Sources, strongest first: ?oa=night|spa on the LIFF endpoint URL, the LIFF app's channel id (liffClientId, added by LINE), the
// value remembered for this session (the page reloads during LINE login).
const KEY = 'oa_mode'
const channelOf = (liffId) => String(liffId ?? '').split('-')[0]

function fromUrl(name) {
  const params = new URLSearchParams(window.location.search)
  let v = params.get(name)
  if (!v) {
    const state = params.get('liff.state')
    if (state) { const q = state.indexOf('?'); v = new URLSearchParams(q >= 0 ? state.slice(q) : state).get(name) }
  }
  return v
}

export function getOaMode() {
  let mode = null
  const explicit = fromUrl('oa')
  if (explicit === 'night' || explicit === 'spa') mode = explicit
  if (!mode) {
    const ch = fromUrl('liffClientId')
    if (ch) mode = Object.keys(OA_MODES).find((m) => channelOf(OA_MODES[m].liffId) === ch) ?? null
  }
  try {
    if (mode) sessionStorage.setItem(KEY, mode)
    else { const v = sessionStorage.getItem(KEY); if (v === 'night' || v === 'spa') mode = v }
  } catch { /* storage blocked */ }
  return mode
}

// LIFF id to start with: the one of the OA that opened the page.
export const oaLiffId = () => { const m = getOaMode(); return m ? OA_MODES[m]?.liffId ?? null : null }
// Mock mode lets you try both sides with ?oa=spa
export const otherMode = (mode) => (mode === 'spa' ? 'night' : 'spa')

// The Official Account of the app the user is in: its add-friend link / @id (falls back to the single-OA settings)
export const oaUrl = () => OA_MODES[getOaMode()]?.oaUrl ?? LINE_OA_URL
export const oaId = () => OA_MODES[getOaMode()]?.oaId ?? LINE_OA_ID

// Go to the other Official Account's app (its LIFF link). Inside LINE this opens the other LIFF.
export function openOtherOa(mode, liffId = null) {      // liffId: a seller's own LIFF, so his customer stays in HIS Official Account
  const url = `https://liff.line.me/${liffId ?? OA_MODES[otherMode(mode)].liffId}?oa=${otherMode(mode)}`     // ?oa= goes through liff.state: the other app opens straight on its own group
  if (USE_MOCK_LIFF) { window.location.search = `?oa=${otherMode(mode)}`; return }
  try { liff.openWindow({ url, external: false }) } catch { window.location.href = url }
}

// Interleave several ranked lists (one per category) so every category shows up near the top; a girl who is in two of them once.
export function mergeRanked(lists, byDistance = false) {
  const seen = new Set()
  const out = []
  if (byDistance) {
    for (const w of lists.flat()) if (!seen.has(w.user_id)) { seen.add(w.user_id); out.push(w) }
    return out.sort((a, b) => (a.distance_km ?? 1e9) - (b.distance_km ?? 1e9))
  }
  for (let i = 0, more = true; more; i += 1) {
    more = false
    for (const l of lists) {
      if (i < l.length) { more = true; const w = l[i]; if (!seen.has(w.user_id)) { seen.add(w.user_id); out.push(w) } }
    }
  }
  return out
}

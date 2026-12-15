import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabaseClient'
import { takeJobAction, signIn, takeOpenIntent, takeWorkerIntent, takeChatIntent, takeDraftIntent, takeJobIntent, takeSupportIntent, getAgencyCode, isApplyOnly, clearApplyOnly, takeAgencyPageIntent } from './lib/auth'
import { getPosition } from './lib/geo'
import { CATEGORIES, GROUPS, MIN_TIER, PLAN_META, canViewWorker, suspensionOf, tierOf } from './config'
import { LangSwitcher, useI18n } from './i18n'
import SellerPanel from './components/SellerPanel'
import ShareModal from './components/ShareModal'
import Header from './components/Header'
import logo from './assets/dekn-logo.jpg'
import CategoryPicker from './components/CategoryPicker'
import HomeFeed from './components/HomeFeed'
import { getOaMode, mergeRanked, openOtherOa } from './lib/oa'
import BookingModal from './components/BookingModal'
import MembershipModal from './components/MembershipModal'
import { AgencyHeader } from './components/AgencyStrip'
import WorkerApply from './components/WorkerApply'
import WorkerDashboard from './components/WorkerDashboard'
import ChatModal from './components/ChatModal'
import PaymentModal from './components/PaymentModal'
import WalletModal from './components/WalletModal'
import SupportChat from './components/SupportChat'
import AgencyArea from './components/agency/AgencyArea'
import ThreadList from './components/ThreadList'
import WorkerDetail from './components/WorkerDetail'
import ClaimDraft from './components/ClaimDraft'
import MyBookings from './components/MyBookings'
import { answerResched } from './components/JobSheets'
import VendorInbox from './components/VendorInbox'
import { signedUrls as getSignedUrls } from './lib/signed'
import { thumbPath, thumbUrl } from './lib/photos'

// Mock mode only, when the workers table is empty: lets you click through the UI
// before running seed SQL. Rank within a category = order in this list.
const DEMO_WORKERS = CATEGORIES.flatMap((category, ci) =>
  Array.from({ length: category === 'ent' ? 12 : 4 }, (_, i) => ({
    user_id: `demo-${category}-${i}`,
    display_name: `Demo ${ci * 10 + i + 1}`,
    category,
    categories: [category],
    price: 1500 + i * 250,
    profile_image: `https://picsum.photos/seed/${category}${i}/600/800`,
    is_online: i % 4 !== 3,
    is_boosted: i === 0,
    rank: i + 1,
    province: i % 2 ? 'เชียงใหม่' : 'กรุงเทพมหานคร',
    district: i % 2 ? 'เมือง' : 'บางรัก',
    demo: true,
  })),
)

// A plain reload would reuse the stale ?code=/&state= in the URL and the broken
// cached LIFF token. Wipe both and restart from the clean app URL.
function resetAndRetry() {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith('LIFF_STORE')).forEach((k) => localStorage.removeItem(k))
  } catch { /* storage blocked */ }
  window.location.replace(window.location.origin + window.location.pathname)
}

export default function App() {
  const { t, catName, money } = useI18n()
  const [phase, setPhase] = useState('loading') // loading | ready | error
  const [error, setError] = useState(null)
  const [session, setSession] = useState(null)  // { profile, isMock, refCode }
  const [me, setMe] = useState(null)            // row from public.users

  const [workerTab, setWorkerTab] = useState('self')   // inside the provider side: self | agency
  const [view, setView] = useState('categories')   // categories | feed | worker | agency
  const [category, setCategory] = useState(null)
  const feedPreloaded = useRef(false)
  const oaMode = getOaMode()                       // 'night' | 'spa' | null: which Official Account opened the app
  const [workers, setWorkers] = useState([])
  const [signedUrls, setSignedUrls] = useState({})     // original_path -> signed URL
  const [feedLoading, setFeedLoading] = useState(false)
  const nearRef = useRef(null)                            // { lat, lng } while "near me" is on (used for this query only, never stored)
  const [nearOn, setNearOn] = useState(false)
  const [nearBusy, setNearBusy] = useState(false)
  const [selected, setSelected] = useState(null)       // worker being booked
  const [showMembership, setShowMembership] = useState(false)
  const [membershipMin, setMembershipMin] = useState(0)     // opened from a locked category: only the plans that open it (or higher)
  const [toast, setToast] = useState(null)
  const [previewTier, setPreviewTier] = useState(null) // mock-mode UI override (null = real)
  const [chat, setChat] = useState(null)              // { id, other_name } of the open chat
  const [showThreads, setShowThreads] = useState(false)
  const [chatUnread, setChatUnread] = useState(0)
  const [agOrder, setAgOrder] = useState({})     // worker id -> the place her (paid) agency gave her on its own page; none = random order
  const [agDir, setAgDir] = useState({ agencies: [], members: {} })   // agencies a customer may see (active plan) and which girl belongs to which
  const [agencyFilter, setAgencyFilter] = useState(null)             // id of the agency whose page is open
  const [custThreads, setCustThreads] = useState([])    // my chats with providers: who replied and I haven't read
  const [support, setSupport] = useState(null)       // { threadId } while the admin chat is open
  const [supportUnread, setSupportUnread] = useState(0)
  const [showWallet, setShowWallet] = useState(false)
  const [invitedBy, setInvitedBy] = useState(null)       // agency name when the app was opened from an agency invitation
  const [walletPaying, setWalletPaying] = useState(false)
  const [termsBusy, setTermsBusy] = useState(false)
  const [staffVendor, setStaffVendor] = useState(null)   // the seller whose customers' chats I answer (seller's staff only)
  const [inbox, setInbox] = useState(null)                 // null | { thread }
  const [inboxUnread, setInboxUnread] = useState(0)
  const [showBookings, setShowBookings] = useState(false)
  const [showSeller, setShowSeller] = useState(false)
  const [showShare, setShowShare] = useState(false)
  const [showAgencyInvite, setShowAgencyInvite] = useState(false)
  const [agencyInfo, setAgencyInfo] = useState(null)       // my agency row (approved agencies see the agency buttons)
  const [showRecruit, setShowRecruit] = useState(false)     // my own link that brings a friend to the application form
  const [newIds, setNewIds] = useState([])                   // profiles approved in the last days (badge "new")
  const [sellerSt, setSellerSt] = useState(null)       // my_seller_status: used for the "plan lapsed" notice
  useEffect(() => { if (session) supabase.rpc('my_agency').then(({ data }) => setAgencyInfo(data?.[0] ?? null), () => {}) }, [session])
  const loadSellerSt = useCallback(() => supabase.rpc('my_seller_status').then(({ data }) => setSellerSt(data ?? null), () => {}), [])
  const [highlightJob, setHighlightJob] = useState(null)   // a booking opened from its push
  const [applyOnly, setApplyOnly] = useState(false)    // opened from a registration-only link: nothing but the application form
  const [claim, setClaim] = useState(null)            // token of an application draft someone filled in for her
  const [openChat, setOpenChat] = useState(null)      // chat to open inside the provider side
  const [shared, setShared] = useState(null)         // { id, friend, worker } when the app was opened from a shared profile link
  const [pay, setPay] = useState(null)               // { kind: 'membership', tier } | { kind: 'wallet_topup' }

  const showToast = (msg) => {
    setToast(msg)
    setTimeout(() => setToast(null), 3500)
  }

  const loadMe = useCallback(async () => {
    const { data: auth } = await supabase.auth.getUser()
    if (!auth.user) return null
    const { data, error } = await supabase.from('users').select('*').eq('id', auth.user.id).single()
    if (error) throw error
    setMe(data)
    return data
  }, [])

  // ---- Boot: login -> profile row ----
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const s = await signIn()
        if (cancelled) return
        setSession(s)
        setApplyOnly(isApplyOnly())
        try { await supabase.rpc('release_my_expired_holds') } catch { /* optional */ }   // chat holds that ran out go back to the Wallet
        const meRow = await loadMe()
        if (oaMode && !s.vendor) supabase.rpc('set_my_oa', { p_oa: oaMode }).then(() => {}, () => {})   // notifications go through the OA used last (best effort)
        if (oaMode && meRow?.role !== 'worker') { feedPreloaded.current = true; loadFeed(oaMode) }   // start the home list now, in parallel with the rest of the start-up
        loadSellerSt()
        if (meRow?.role === 'worker') setView('worker')   // providers mostly open the app to take jobs: straight to their own side
        const inv = getAgencyCode()
        if (inv) {
          const { data } = await supabase.rpc('agency_public', { p_code: inv })
          if (data?.[0]) { setInvitedBy(data[0].name); setView('worker') }   // straight to the application form
        }
        const openIntent = takeOpenIntent()
        if (openIntent === 'home') setView('categories')          // customer link: straight to the customer side, even for providers
        if (openIntent === 'plans') { setView('categories'); setMembershipMin(0); setShowMembership(true) } // opened from a renewal reminder
        if (openIntent === 'share') { setView('categories'); setShowShare(true) }       // opened from the new seller's Flex
        if (openIntent === 'seller') { setView('categories'); setShowSeller(true) }     // seller plan reminder
        if (['bartender', 'ent', 'pr', 'masseuse', 'spa'].includes(openIntent)) openCategory(openIntent)     // payment Flex: straight to that group
        if (openIntent === 'wallet') { setView('categories'); setShowWallet(true) }              // withdrawal / identity Flex
        if (openIntent === 'alive') { setView('worker'); setWorkerTab('self'); showToast('ยืนยันแล้ว ขอบคุณค่ะ โปรไฟล์ของคุณแสดงตามปกติ') }   // "still working?" Flex: opening the app is the confirmation
        if (openIntent === 'worker') { setView('worker'); setWorkerTab('self') }     // approval Flex
        if (openIntent === 'agency') { setView('worker'); setWorkerTab('agency') }       // agency plan Flex / reminder
        const chatId = takeChatIntent()        // opened from the "new message" push: go straight to that chat room
        if (chatId && meRow) {
          const { data: ths } = await supabase.rpc('my_threads', { p_role: null })
          const th = (ths ?? []).find((x) => x.id === chatId)
          if (th && th.worker_id === meRow.id) { setView('worker'); setWorkerTab('self'); setOpenChat(th) }
          else if (th) { setView('categories'); setChat(th) }
        }
        let staffOf = null
        if (s.vendor) {      // a seller's staff member opening his seller's app gets the customers' inbox
          const { data: sv } = await supabase.rpc('my_vendor_staff')
          staffOf = sv ?? null
          setStaffVendor(staffOf)
          if (staffOf) { const { data: ths } = await supabase.rpc('support_threads_for', { p_vendor: staffOf }); setInboxUnread((ths ?? []).reduce((n, x) => n + x.unread, 0)) }
        }
        const supportIntent = takeSupportIntent()
        if (supportIntent) {
          if (staffOf) setInbox({ thread: supportIntent === 'open' ? null : supportIntent })
          else { const { data: th } = await supabase.rpc('support_open'); if (th) setSupport({ threadId: th }) }
        }
        const jobAct = takeJobAction()         // a Flex button on a booking (answer a reschedule / object to "you did not come")
        const jobId = takeJobIntent()          // a booking push: provider -> her inbox, customer -> my bookings
        if (jobId && meRow) {
          const { data: jb } = await supabase.from('jobs').select('id, customer_id, worker_id').eq('id', jobId).maybeSingle()
          if (jb) {
            setHighlightJob(jb.id)
            if (jb.worker_id === meRow.id) { setView('worker'); setWorkerTab('self') } else { setView('categories'); setShowBookings(true) }
            if (jobAct && jobAct.id === jb.id) {
              const mine = jb.worker_id === meRow.id ? 'worker' : 'customer'
              if (jobAct.act === 'obj') {
                const note = window.prompt('คุณไม่ได้ผิดนัด? ใส่รายละเอียดสั้น ๆ (ห้ามใส่เบอร์/LINE) แอดมินจะตรวจสอบ', '')
                if (note !== null) { const { error } = await supabase.rpc('customer_object_noshow', { p_job: jb.id, p_note: note }); showToast(error ? 'ทำรายการไม่สำเร็จ (อาจหมดเวลาคัดค้านแล้ว)' : 'ส่งให้แอดมินตรวจสอบแล้ว') }
              } else {
                await answerResched({ id: jb.id }, jobAct.act === 'rs_yes', mine, showToast)
              }
            }
          }
        }
        const draftTok = takeDraftIntent()     // a link an admin / modelling agency issued for her
        if (draftTok) setClaim(draftTok)
        const { data: dir } = await supabase.rpc('agency_directory')
        if (dir?.agencies) setAgDir(dir)
        supabase.rpc('agency_girl_order').then(({ data: o }) => setAgOrder(Object.fromEntries((o ?? []).map((r) => [r.worker_id, r.pos]))), () => {})
        const agencyPage = takeAgencyPageIntent()      // a link to an agency's page
        if (agencyPage) {
          const ag = dir?.agencies?.find((a) => a.id === agencyPage)
          if (ag) { setAgencyFilter(ag.id); setCategory(ag.cats[0]); setView('feed'); loadFeed(ag.cats[0]) } else showToast(t('agencyNotFound'))
        }
        const sharedId = takeWorkerIntent()
        if (sharedId) { setView('categories'); setShared({ id: sharedId, friend: true, worker: null }) }   // no forced friend-adding for customers
        if (!cancelled) setPhase('ready')
      } catch (e) {
        console.error(e)
        if (!cancelled) { setError(e.message ?? String(e)); setPhase('error') }
      }
    })()
    return () => { cancelled = true }
  }, [loadMe])

  // Shared profile link: once the viewer follows the official account, fetch that provider (the DB decides what the viewer may see).
  useEffect(() => {
    if (!shared || shared.worker !== null) return
    ;(async () => {
      const { data } = await supabase.rpc('get_worker', { p_worker: shared.id })
      const w = data?.[0]
      if (!w) return setShared((x) => x && { ...x, worker: false })
      let full = null
      if (w.can_view && w.original_path) {
        full = (await getSignedUrls([w.original_path]))[w.original_path] ?? null
      }
      setShared((x) => x && { ...x, worker: { ...w, canView: w.can_view, image: full ?? w.profile_image } })
    })()
  }, [shared?.worker, shared?.id])

  // ---- Realtime: wallet top-ups / membership changes appear instantly ----
  useEffect(() => {
    if (!me?.id) return
    const ch = supabase
      .channel('me')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'users', filter: `id=eq.${me.id}` },
        (p) => setMe(p.new))
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [me?.id])

  // Admin replies: unread badge on the support button (RLS limits these events to my own thread)
  const loadSupportUnread = useCallback(async () => {
    const { data } = await supabase.rpc('my_support')
    setSupportUnread(data?.[0]?.unread ?? 0)
  }, [])
  useEffect(() => {
    if (!me?.id) return
    loadSupportUnread()
    const ch = supabase.channel('support-badge')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'support_messages' }, loadSupportUnread)
      .subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [me?.id, loadSupportUnread])

  const loadThreads = useCallback(async () => {
    const { data } = await supabase.rpc('my_threads', { p_role: 'customer' })
    const rows = data ?? []
    setCustThreads(rows)
    setChatUnread(rows.reduce((n, r) => n + r.unread, 0))
  }, [])
  useEffect(() => {
    if (!me?.id) return
    loadThreads()
    const ch = supabase.channel('cust-threads').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, loadThreads).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [me?.id, loadThreads])
  useEffect(() => {
    if (!me?.id || (view !== 'feed' && view !== 'categories')) return
    supabase.rpc('agency_directory').then(({ data }) => { if (data?.agencies) setAgDir(data) })
    supabase.rpc('agency_girl_order').then(({ data: o }) => setAgOrder(Object.fromEntries((o ?? []).map((r) => [r.worker_id, r.pos]))), () => {})
    supabase.rpc('new_worker_ids').then(({ data }) => setNewIds(Array.isArray(data) ? data : []))
  }, [me?.id, view])
  const unreadByWorker = Object.fromEntries(custThreads.filter((x) => x.unread > 0).map((x) => [x.worker_id, x.unread]))
  const replyNotice = custThreads.some((x) => x.unread > 0) && (
    <div className="space-y-1.5 px-4 pt-3">
      {custThreads.filter((x) => x.unread > 0).slice(0, 3).map((th) => (
        <button key={th.id} onClick={() => { setChat(th) }} className="flex w-full animate-pulse items-center justify-between gap-2 rounded-xl bg-red-500/20 px-3 py-2.5 text-left text-sm font-bold text-red-100 ring-1 ring-red-400/50 active:scale-95">
          <span className="min-w-0 truncate">{t('replyNotice', { name: th.other_name, n: th.unread })}</span>
        </button>
      ))}
    </div>
  )

  async function payWithWallet(planTier, price) {
    if (walletPaying) return
    if (!window.confirm(t('payWalletConfirm', { plan: PLAN_META[planTier].name, amount: money(price) }))) return
    setWalletPaying(true)
    const { error } = await supabase.rpc('buy_membership_with_wallet', { p_tier: planTier })
    setWalletPaying(false)
    if (error) {
      if (error.message.includes('DUPLICATE_REQUEST')) return
      const code = ['INSUFFICIENT_BALANCE', 'ALREADY_HIGHER', 'SUSPENDED'].find((c) => error.message.includes(c))
      return showToast(t(code ? `payErr_${code}` : 'errGeneric'))
    }
    setShowMembership(false)
    showToast(t('paySuccessMembership', { plan: PLAN_META[planTier].name }))
    await loadMe()
    if (view === 'feed') loadFeed(category)
    else if (view === 'categories' && oaMode) loadFeed(oaMode)
  }

  // Customers accept the terms once (20+, no contact exchange, chats may be reviewed after a complaint)
  async function acceptTerms() {
    setTermsBusy(true)
    await supabase.rpc('accept_customer_terms')
    await loadMe()
    setTermsBusy(false)
  }

  async function openSupport() {
    const { data, error } = await supabase.rpc('support_open')
    if (error || !data) return showToast(t('errGeneric'))
    setSupport({ threadId: data })
    setSupportUnread(0)            // the chat marks everything read as it opens; clear the red number at once
  }

  const tier = session?.isMock && previewTier !== null ? previewTier : tierOf(me)
  // a paid seller (or the owner of a seller OA) sees every group in full so he can share: the database widens what he sees
  const sellerView = !!sellerSt?.is_seller && sellerSt?.via !== 'provider'
  const viewTier = sellerView ? 3 : tier

  // ---- Feed: the server decides what we may see (list_workers); then we fetch
  //      signed URLs for the full photos of the workers we are allowed to view. ----
  const loadFeed = useCallback(async (cat) => {
    setFeedLoading(true)
    setWorkers([])
    try {
      const pos = nearRef.current
      const cats = GROUPS[cat] ?? [cat]                 // a group (night / spa) = several categories merged into one list
      const results = await Promise.all(cats.map((c) => (pos
        ? supabase.rpc('list_workers_near', { p_lat: pos.lat, p_lng: pos.lng, p_radius_km: 50, p_category: c })
        : supabase.rpc('list_workers', { p_category: c }))))
      const failed = results.find((r) => r.error)
      if (failed) throw failed.error
      let rows = cats.length === 1 ? (results[0].data ?? []) : mergeRanked(results.map((r) => r.data ?? []), !!pos)
      if (rows.length === 0 && session?.isMock && !pos) rows = DEMO_WORKERS.filter((w) => cats.includes(w.category))

      const paths = rows.filter((w) => w.can_view && w.original_path).flatMap((w) => [w.original_path, thumbPath(w.original_path)])   // full picture + its thumbnail (when it exists)
      const signed = paths.length ? await getSignedUrls(paths) : {}      // reused while still valid: the browser keeps the pictures cached
      setSignedUrls(signed)
      setWorkers(rows)
      // the member number of each provider (what a customer quotes to the admin); best effort, shown a moment later
      if (rows.length) {
        supabase.rpc('worker_numbers', { p_ids: rows.map((w) => w.user_id).slice(0, 200) }).then(({ data: nums }) => {
          if (!nums?.length) return
          const m = Object.fromEntries(nums.map((x) => [x.user_id, x.provider_no]))
          setWorkers((cur) => cur.map((w) => (w.provider_no == null && m[w.user_id] != null ? { ...w, provider_no: m[w.user_id] } : w)))
        }, () => {})
      }
    } catch (e) {
      console.error(e)
      showToast(t('errGeneric'))
    }
    setFeedLoading(false)
  }, [session?.isMock]) // eslint-disable-line react-hooks/exhaustive-deps

  // Home of an Official Account = its whole group in one list (filter chips inside); the old 3-tile picker stays only when no OA is known.
  useEffect(() => {
    if (phase !== 'ready' || !oaMode || view !== 'categories') return
    if (feedPreloaded.current) { feedPreloaded.current = false; return }      // already started during the boot
    loadFeed(oaMode)
  }, [phase, oaMode, view, loadFeed])

  async function toggleNear() {
    const feedKey = view === 'categories' && oaMode ? oaMode : category
    if (nearOn) { nearRef.current = null; setNearOn(false); return loadFeed(feedKey) }
    setNearBusy(true)
    try {
      nearRef.current = await getPosition()
      setNearOn(true)
      await loadFeed(feedKey)
    } catch {
      nearRef.current = null
      showToast(t('nearDenied'))
    }
    setNearBusy(false)
  }

  // Open (or create) the chat with a provider. The DB enforces: paid member + may view that provider.
  async function askWorker(w) {
    const { data, error } = await supabase.rpc('open_thread', { p_worker: w.user_id })
    if (error) {
      if (error.message.includes('SUSPENDED')) return showToast(t('errGeneric'))
      if (error.message.includes('SELF_CHAT')) return showToast(t('errSelfChat'))
      if (error.message.includes('UNCLAIMED')) return showToast('น้องคนนี้ยังไม่ได้ยืนยันโปรไฟล์ ยังแชตไม่ได้')
      if (error.message.includes('LOCKED')) return showToast(t('errLocked'))
      return showToast(t('errGeneric'))
    }
    setChat({ id: data, other_name: w.display_name })
  }

  function openAgency(id) {
    const ag = agDir.agencies.find((a) => a.id === id)
    if (!ag) return showToast(t('agencyNotFound'))
    const cat = ag.cats.includes(category) && view === 'feed' ? category : ag.cats[0]
    setAgencyFilter(id)
    setCategory(cat)
    setView('feed')
    loadFeed(cat)
  }
  function openAgencyCategory(cat) { setCategory(cat); loadFeed(cat) }

  function openCategory(cat) {
    setAgencyFilter(null)
    setCategory(cat)
    setView('feed')
    loadFeed(cat)
  }

  // Real rows carry can_view from the DB; demo rows use the UI-side copy of the rule.
  const feedRows = workers.map((w) => {
    const canView = w.can_view ?? canViewWorker(w.category, w.rank, tier)
    const full = canView && w.original_path ? signedUrls[w.original_path] : null
    const agencyId = agDir.members[w.user_id] ?? null
    const hasPage = Boolean(agencyId) && agDir.agencies.some((a) => a.id === agencyId)      // only an agency with a paid plan has a page
    // the badge stays on the photo while she belongs to the agency (paid or not) unless the agency hides it; on the agency's own page it is redundant
    const badge = (agDir.badges?.[agencyId] ?? true) && !agencyFilter
    return { ...w, canView, is_new: newIds.includes(w.user_id), image: full ?? w.profile_image, thumb: full ? (signedUrls[thumbPath(w.original_path)] ?? null) : thumbUrl(w.profile_image), agency_id: hasPage ? agencyId : null, agency_logo: badge ? w.agency_logo : null, agency_name: badge ? w.agency_name : null }
  }).filter((w) => !agencyFilter || w.agency_id === agencyFilter)
    // on the agency's own page the girls it placed come first, in its order; the rest keep the daily random order
    .sort((a, b) => (agencyFilter ? (agOrder[a.user_id] ?? 1e9) - (agOrder[b.user_id] ?? 1e9) : 0))
  const openedAgency = agencyFilter ? agDir.agencies.find((a) => a.id === agencyFilter) : null

  if (phase === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-neutral-700 border-t-line" />
      </div>
    )
  }

  if (phase === 'error') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-lg font-semibold">{t('startFail')}</p>
        <p className="max-w-sm break-words text-sm text-neutral-400">{error}</p>
        <button onClick={resetAndRetry} className="rounded-full bg-line px-5 py-2 font-semibold text-black">{t('retry')}</button>
      </div>
    )
  }

  const suspension = suspensionOf(me)
  if (suspension) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-5xl">⛔</p>
        <p className="text-lg font-bold">{t('suspendedTitle')}</p>
        <p className="text-sm text-neutral-300">
          {suspension.forever ? t('suspendedForever') : t('suspendedUntil', { date: suspension.until.toLocaleDateString() })}
          {me.suspend_reason ? ` · ${me.suspend_reason}` : ''}
        </p>
        <p className="max-w-sm text-sm text-neutral-400">{t('suspendedBody')}</p>
        <button onClick={openSupport} className="rounded-full bg-line px-5 py-2 font-semibold text-black">{t('chatAdmin')}</button>
        {support && <SupportChat threadId={support.threadId} onClose={async () => { const id = support?.threadId; setSupport(null); if (id) await supabase.rpc('support_mark_read', { p_thread: id }); loadSupportUnread() }} />}
      </div>
    )
  }

  if (applyOnly && me) {
    // Registration-only link: the same screen as the provider side (self application / modelling agency tabs) but no way out to the rest of the app
    const leaveLock = () => { clearApplyOnly(); setApplyOnly(false) }
    return (
      <div className="mx-auto min-h-screen w-full max-w-3xl pb-[env(safe-area-inset-bottom)]">
        <header className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <h1 className="text-lg font-bold">📝 {t('providerSide')}</h1>
          <LangSwitcher />
        </header>
        {me.role === 'worker' ? (
          <div className="space-y-3 p-6 text-center">
            <p className="text-lg font-bold">คุณลงทะเบียนเป็นผู้ให้บริการแล้ว</p>
            <p className="text-sm text-neutral-400">ลิงก์นี้ใช้สำหรับสมัครเท่านั้น กดปุ่มด้านล่างเพื่อเข้าหน้าผู้ให้บริการของคุณ</p>
            <button onClick={() => { leaveLock(); setView('worker'); setWorkerTab('self') }} className="rounded-full bg-line px-6 py-2.5 font-bold text-black active:scale-95">เข้าหน้าผู้ให้บริการ</button>
          </div>
        ) : (
          <>
            <nav className="grid grid-cols-2 gap-2 px-4 pt-3">
              {[['self', t('tabSelf')], ['agency', t('tabAgency')]].map(([id, label]) => (
                <button key={id} onClick={() => setWorkerTab(id)} aria-pressed={workerTab === id}
                  className={`rounded-xl py-2.5 text-sm font-bold active:scale-95 ${workerTab === id ? 'bg-line text-black' : 'bg-white/10 text-neutral-200'}`}>{label}</button>
              ))}
            </nav>
            {workerTab === 'agency'
              ? <AgencyArea embedded me={me} onChanged={loadMe} onTopUp={leaveLock} onWallet={leaveLock} />
              : <WorkerApply userId={me.id} defaultName={session.profile.displayName} />}
          </>
        )}
      </div>
    )
  }

  const headerProps = {
    displayName: session.profile.displayName,
    tier,
    expiresAt: me?.vip_expires_at,
    walletBalance: me?.wallet_balance ?? 0,
    onTierClick: () => { setMembershipMin(0); setShowMembership(true) },
    onWalletClick: () => setShowWallet(true),
    onSupportClick: openSupport,
    onBookingsClick: () => setShowBookings(true),
    supportUnread,
    onChatClick: () => setShowThreads(true),
    chatUnread,
  }

  return (
    <div className="mx-auto min-h-screen w-full max-w-3xl pb-[env(safe-area-inset-bottom)]">
      {/* Dev bar: only rendered in mock mode */}
      {session.isMock && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-amber-400 px-3 py-1.5 text-xs font-medium text-black">
          <span>MOCK · ref: {session.refCode ?? '—'}</span>
          <label className="ml-auto flex items-center gap-1">
            tier (UI preview)
            <select value={previewTier ?? ''} onChange={(e) => setPreviewTier(e.target.value === '' ? null : Number(e.target.value))}>
              <option value="">real</option>
              {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
      )}

      {view === 'categories' && (
        <>
          <Header {...headerProps} title={oaMode ? t(oaMode === 'spa' ? 'groupSpa' : 'groupNight') : t('categories')} />
          {replyNotice}
          <div className="space-y-2 px-4 pt-3">
            {session.vendor && <p className="text-center text-xs font-semibold text-amber-300">🏪 {t('viaVendor', { name: session.vendor.name })}</p>}
            {staffVendor && (
              <button onClick={() => setInbox({ thread: null })} className="relative flex w-full items-center justify-center gap-2 rounded-xl bg-pink-500 py-2.5 text-sm font-bold active:scale-95">
                💬 {t('staffInbox')}
                {inboxUnread > 0 && <span className="rounded-full bg-red-500 px-2 text-xs">{inboxUnread}</span>}
              </button>
            )}
            {sellerSt?.expired && (
              <button onClick={() => setShowSeller(true)} className="w-full rounded-xl bg-red-500/15 px-3 py-2.5 text-left text-xs font-semibold text-red-200 ring-1 ring-red-400/40 active:scale-95">
                ⚠️ แพ็กเกจเซลล์หมดอายุ: ตอนนี้ลูกค้าที่จองผ่านลิงก์ของคุณยังจองได้ปกติ แต่คุณไม่ได้ส่วนแบ่ง (ตกเป็นของแพลตฟอร์ม) กดเพื่อต่ออายุ
              </button>
            )}
            {(() => {
              // the buttons follow who the user is: nobody yet / seller / provider / agency
              const isWorker = me?.role === 'worker'
              const isAgency = agencyInfo?.status === 'approved'
              const isSeller = !!sellerSt?.is_seller && sellerSt?.via !== 'provider'
              const btn = 'flex-1 basis-[30%] rounded-xl bg-white/10 px-2 py-2 text-xs font-semibold leading-tight text-neutral-100 ring-1 ring-white/15 active:scale-95'
              const pink = 'flex-1 basis-[30%] rounded-xl bg-pink-500/90 px-2 py-2 text-xs font-bold leading-tight active:scale-95'
              return (
                <div className="flex flex-wrap gap-2">
                  {isAgency && <button onClick={() => { setView('worker'); setWorkerTab('agency') }} className={btn}>💼 หลังบ้านสังกัด</button>}
                  {isWorker && !isAgency && !session.vendor && <button onClick={() => { setView('worker'); setWorkerTab('self') }} className={btn}>💼 {t('workerArea')}</button>}
                  {isSeller && <button onClick={() => setShowSeller(true)} className={btn}>🤝 ส่วนแบ่งของฉัน</button>}
                  {!isSeller && !isWorker && !isAgency && <button onClick={() => setShowSeller(true)} className={btn}>🤝 สมัครเป็นเซลล์ (รับส่วนแบ่ง)</button>}
                  {(isSeller || isWorker) && !isAgency && <button onClick={() => setShowRecruit(true)} className={pink}>💃 {t('recruitButton')}</button>}
                  {isAgency && agencyInfo?.code && <button onClick={() => setShowAgencyInvite(true)} className={pink}>💃 ชวนน้องเข้าสังกัด</button>}
                  {(isWorker || isAgency || isSeller) ? (
                    !isSeller && <button onClick={() => setShowShare(true)} className={btn}>🎁 แชร์แอปรับรายได้</button>
                  ) : (
                    <button onClick={() => setShowShare(true)} className={btn}>🎁 แชร์แอป / แนะนำเพื่อน</button>
                  )}
                  {!isWorker && !isAgency && !session.vendor && <button onClick={() => setView('worker')} className={btn}>📝 {t('applyPartnerHere')}</button>}
                </div>
              )
            })()}
          </div>
          {oaMode ? (
            <HomeFeed
              workers={feedRows}
              category={oaMode}
              groupCats={GROUPS[oaMode]}
              tier={tier}
              loading={feedLoading}
              onBook={setSelected}
              onUnlock={(c) => { setMembershipMin(MIN_TIER[c] ?? 0); setShowMembership(true) }}
              nearOn={nearOn} nearBusy={nearBusy} onToggleNear={toggleNear}
              onAsk={askWorker}
              unreadByWorker={unreadByWorker}
              agencies={agDir.agencies}
              onAgency={openAgency}
              meId={me?.id}
              footer={(
                <div className="px-3 pb-6">
                  <button onClick={() => openOtherOa(oaMode, session.vendor?.liff_id)} className="w-full rounded-xl bg-white/10 py-3 text-sm font-bold ring-1 ring-white/15 active:scale-95">
                    {t(oaMode === 'spa' ? 'switchToNight' : 'switchToSpa')}
                  </button>
                </div>
              )}
            />
          ) : <CategoryPicker tier={viewTier} onPick={openCategory} />}
        </>
      )}

      {view === 'feed' && (
        <>
          <Header {...headerProps} title={openedAgency ? openedAgency.name : catName(category)} onBack={() => (agencyFilter ? setAgencyFilter(null) : setView('categories'))} />
          {replyNotice}
          <HomeFeed
            workers={feedRows}
            category={category}
            tier={tier}
            loading={feedLoading}
            onBook={setSelected}
            onUnlock={(c) => { setMembershipMin(MIN_TIER[c ?? category] ?? 0); setShowMembership(true) }}
            nearOn={nearOn} nearBusy={nearBusy} onToggleNear={toggleNear}
            onAsk={askWorker}
            unreadByWorker={unreadByWorker}
            agencies={agDir.agencies}
            onAgency={openAgency}
            header={openedAgency ? <AgencyHeader agency={openedAgency} category={category} onCategory={openAgencyCategory} catName={catName} /> : null}
            meId={me?.id}
          />
        </>
      )}

      {view === 'worker' && (
        <>
          <Header
            displayName={session.profile.displayName}
            title={t('providerSide')}
            onBack={() => setView('categories')}
          />
          {/* One place for everything on the provider side: on my own, or through a modelling agency */}
          <nav className="grid grid-cols-2 gap-2 px-4 pt-3">
            {[['self', me?.role === 'worker' ? t('tabMyProfile') : t('tabSelf')], ['agency', t('tabAgency')]].map(([id, label]) => (
              <button key={id} onClick={() => setWorkerTab(id)} aria-pressed={workerTab === id}
                className={`rounded-xl py-2.5 text-sm font-bold active:scale-95 ${workerTab === id ? 'bg-line text-black' : 'bg-white/10 text-neutral-200'}`}>{label}</button>
            ))}
          </nav>
          {workerTab === 'agency'
            ? <AgencyArea embedded me={me} onChanged={loadMe} onTopUp={() => setPay({ kind: 'wallet_topup' })} onWallet={() => setShowWallet(true)} />
            : me?.role === 'worker'
              ? <WorkerDashboard userId={me.id} me={me} openChat={openChat} highlightJob={highlightJob} onWallet={() => setShowWallet(true)} onTopUp={() => setPay({ kind: 'wallet_topup' })} />
              : <WorkerApply userId={me.id} defaultName={session.profile.displayName} />}
        </>
      )}

      {me && !me.customer_terms_at && (view === 'categories' || view === 'feed') && (
        <div className="fixed inset-0 z-[58] overflow-y-auto bg-neutral-950">
          <div className="mx-auto flex min-h-full max-w-md flex-col justify-center gap-4 px-5 py-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            <div className="flex justify-end"><LangSwitcher /></div>
            <img src={logo} alt="DekEn" className="mx-auto h-32 w-32 rounded-[2rem] object-cover shadow-lg ring-1 ring-white/10" />
            <h1 className="text-center text-2xl font-extrabold">DekEn</h1>
            <h2 className="text-center text-lg font-bold">📜 {t('custTermsTitle')}</h2>
            <ul className="space-y-2 text-sm text-neutral-200">
              {[1, 2, 3, 4].map((n) => <li key={n} className="flex gap-2 rounded-xl bg-white/5 p-3"><span>✓</span><span>{t(`custTerms${n}`)}</span></li>)}
            </ul>
            <button onClick={acceptTerms} disabled={termsBusy} className="w-full rounded-2xl bg-line py-4 text-lg font-bold text-black active:scale-95 disabled:opacity-50">{t('custTermsOk')}</button>
          </div>
        </div>
      )}

      {showSeller && <SellerPanel walletBalance={me?.wallet_balance ?? 0} onTopUp={() => { setShowSeller(false); setPay({ kind: 'wallet_topup' }) }} onChanged={() => { loadMe(); loadSellerSt() }} onClose={() => setShowSeller(false)} />}
      {showShare && <ShareModal onClose={() => setShowShare(false)} />}
      {showRecruit && <ShareModal recruit onClose={() => setShowRecruit(false)} />}
      {showAgencyInvite && agencyInfo?.code && <ShareModal agencyCode={agencyInfo.code} onClose={() => setShowAgencyInvite(false)} />}

      {claim && <ClaimDraft token={claim} onClose={() => setClaim(null)} onDone={async () => { setClaim(null); setView('worker'); setWorkerTab('self'); await loadMe() }} />}

      {shared && shared.worker === false && (
        <div className="fixed inset-0 z-[55] flex items-center justify-center bg-black/80 p-4" onClick={() => setShared(null)}>
          <p className="rounded-2xl bg-neutral-900 p-5 text-center text-sm">{t('sharedGone')}</p>
        </div>
      )}

      {shared?.worker && (
        <WorkerDetail worker={shared.worker} isMe={shared.worker.user_id === me?.id} onClose={() => setShared(null)}
          onUnlock={() => { setMembershipMin(MIN_TIER[shared.worker.category] ?? 0); setShared(null); setShowMembership(true) }}
          onBook={() => { const w = shared.worker; setShared(null); setSelected(w) }}
          onAsk={() => { const w = shared.worker; setShared(null); askWorker(w) }} />
      )}

      {selected && (
        <BookingModal
          worker={selected}
          walletBalance={me?.wallet_balance ?? 0}
          onClose={() => setSelected(null)}
          onTopUp={() => { setSelected(null); setPay({ kind: 'wallet_topup' }) }}
          onBooked={async () => {
            setSelected(null)
            await loadMe() // refresh balance immediately (realtime is a backup)
            showToast(t('booked'))
            setShowBookings(true)
          }}
        />
      )}

      {inbox && staffVendor && <VendorInbox vendor={staffVendor} openThread={inbox.thread} onChanged={(rows) => setInboxUnread((rows ?? []).reduce((n, x) => n + x.unread, 0))} onClose={() => setInbox(null)} />}

      {showBookings && <MyBookings highlightId={highlightJob} onClose={() => { setShowBookings(false); setHighlightJob(null); loadMe() }} />}

      {showThreads && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 sm:items-center sm:p-4" onClick={() => setShowThreads(false)}>
          <div onClick={(e) => e.stopPropagation()} className="max-h-[80vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-neutral-900 p-5 sm:rounded-3xl">
            <h2 className="mb-3 text-lg font-bold">💬 {t('messages')}</h2>
            <ThreadList role="customer" onOpen={(th) => { setShowThreads(false); setChat(th) }} onChange={(rows) => { setChatUnread(rows.reduce((n, r) => n + r.unread, 0)); setCustThreads(rows) }} />
            <button onClick={() => setShowThreads(false)} className="mt-4 w-full rounded-xl bg-white/10 py-3 font-semibold active:scale-95">{t('close')}</button>
          </div>
        </div>
      )}

      {chat && view !== 'worker' && <ChatModal threadId={chat.id} title={chat.other_name} meId={me.id} onRead={loadThreads} onClose={() => { setChat(null); loadThreads() }}
          onTopUp={() => { setChat(null); setPay({ kind: 'wallet_topup' }) }} />}

      {showMembership && (
        <MembershipModal tier={tier} minTier={membershipMin} walletBalance={Number(me?.wallet_balance ?? 0)} onPayWallet={payWithWallet} onClose={() => { setShowMembership(false); setMembershipMin(0) }}
          onPay={(planTier) => { setShowMembership(false); setPay({ kind: 'membership', tier: planTier, upgrade: tier > 0 && planTier > tier }) }}
          onSupport={() => { setShowMembership(false); openSupport() }} />
      )}

      {showWallet && (
        <WalletModal me={me} onClose={() => setShowWallet(false)} onChanged={loadMe}
          onTopUp={() => { setShowWallet(false); setPay({ kind: 'wallet_topup' }) }} />
      )}

      {pay && (
        <PaymentModal kind={pay.kind} tier={pay.tier} upgrade={pay.upgrade} onClose={() => setPay(null)} onOpenSupport={openSupport}
          onSwitchTopup={() => setPay({ kind: 'wallet_topup' })}
          onPaid={() => { loadMe(); if (view === 'feed') loadFeed(category); else if (view === 'categories' && oaMode) loadFeed(oaMode) }} />
      )}

      {support && (
        <SupportChat threadId={support.threadId} onClose={async () => { const id = support?.threadId; setSupport(null); if (id) await supabase.rpc('support_mark_read', { p_thread: id }); loadSupportUnread() }} />
      )}

      {toast && (
        <div className="fixed inset-x-4 bottom-6 z-[60] mx-auto max-w-sm rounded-xl bg-line px-4 py-3 text-center text-sm font-semibold text-black shadow-lg">
          {toast}
        </div>
      )}
    </div>
  )
}

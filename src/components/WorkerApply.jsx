import { HelpBar } from './HelpVideos'
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useI18n } from '../i18n'
import PhotoManager from './PhotoManager'
import AgeProof from './AgeProof'
import { uploadPhoto } from '../lib/photos'
import WorkerFields, { GROUP_CATEGORIES, emptyProfile, groupOf, profileFromRow, profileToPayload, validateProfile } from './WorkerFields'
import { clearAgencyCode, getAgencyCode, isOaFriend, presetApplyCats, presetApplyGroup } from '../lib/auth'
import { oaUrl } from '../lib/oa'
import { logoUrl } from '../lib/logo'

const EMPTY = { display_name: '', categories: [], price: '', province: '', district: '', nearby: '', phone: '', line_id: '', note: '' }
const toForm = (a) => ({
  display_name: a.display_name ?? '', categories: a.categories ?? [], price: String(a.price ?? ''),
  province: a.province ?? '', district: a.district ?? '', nearby: a.nearby ?? '',
  phone: a.phone ?? '', line_id: a.line_id ?? '', note: a.note ?? '',
})

// Application form. Creating it makes a `pending` row; while pending the applicant can edit it
// and upload a promo photo. An admin approves with: select public.approve_worker('<application id>');
export default function WorkerApply({ userId, defaultName }) {
  const { t, catName } = useI18n()
  const [app, setApp] = useState(null)       // latest application row, or null
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState(() => {
    const g = presetApplyGroup()
    return { ...EMPTY, display_name: defaultName ?? '', categories: g ? presetApplyCats().filter((c) => GROUP_CATEGORIES[g].includes(c)) : [] }   // from &cat= in the link
  })
  const [busy, setBusy] = useState(false)
  const [prof, setProf] = useState(() => (presetApplyCats().includes('pr') && presetApplyGroup() === 'night' ? { ...emptyProfile(), serviceMode: 'shop' } : emptyProfile()))
  const [grp, setGrp] = useState(presetApplyGroup)          // night (bartender / ENT) or spa (masseuse / spa): two separate forms
  const [terms, setTerms] = useState(false)
  const [photos, setPhotos] = useState([])     // my_photos() rows (an existing application)
  const [local, setLocal] = useState([])       // pictures picked before the application exists
  const [error, setError] = useState(null)
  const [note, setNote] = useState(null)
  const [friend, setFriend] = useState(true)      // follows the Official Account this app belongs to? (a provider must: that is where her notifications come from)
  useEffect(() => { isOaFriend().then(setFriend) }, [])
  const [unlocked, setUnlocked] = useState(false)   // a sent application is shown greyed out; "แก้ไข" makes it editable until the admin approves
  const topRef = useRef(null)
  const [invite, setInvite] = useState(() => getAgencyCode())   // code from the agency's own link, if any
  const [agency, setAgency] = useState(null)                     // { name, logo_path } of that agency (or of my application)

  const load = useCallback(async () => {
    const { data } = await supabase.from('worker_applications').select('*')
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(1)
    const row = data?.[0] ?? null
    setApp(row)
    if (row) { setForm(toForm(row)); setProf(profileFromRow(row)); setGrp(row.status === 'pending' ? groupOf(row.categories) : presetApplyGroup()) } // pending: edit it; rejected: prefill a fresh attempt
    if (row?.status === 'pending') { const ph = await supabase.rpc('my_photos'); setPhotos(ph.data ?? []) }
    setLoading(false)
  }, [userId])

  useEffect(() => { load() }, [load])

  // Which agency the link (or my existing application) belongs to. An unknown code is forgotten.
  const lookupCode = app?.agency_code ?? invite
  useEffect(() => {
    if (!lookupCode) return setAgency(null)
    supabase.rpc('agency_public', { p_code: lookupCode }).then(({ data }) => {
      setAgency(data?.[0] ?? null)
      if (!data?.[0] && !app?.agency_code) { clearAgencyCode(); setInvite(null) }
    })
  }, [lookupCode, app?.agency_code])

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const toggleCat = (c) => {
    if (c === 'pr' && !form.categories.includes('pr')) setProf((x) => (x.serviceMode ? x : { ...x, serviceMode: 'shop' }))    // PR starts at "at the venue"
    setForm((f) => ({
    ...f, categories: f.categories.includes(c) ? f.categories.filter((x) => x !== c) : [...f.categories, c],
    }))
  }

  async function submit(e) {
    e.preventDefault()
    setError(null)
    setNote(null)
    if (!(await isOaFriend())) { setFriend(false); return setError(t('applyNeedFriend')) }
    if (form.categories.length === 0) return setError(t('pickCategory'))
    const bad = validateProfile(prof, grp)
    if (bad) return setError(t(bad))
    if (app?.status !== 'pending' && !terms) return setError(t('errTerms'))
    if (app?.status !== 'pending' && local.length === 0) return setError(t('errNeedPhoto'))
    if (!form.phone.trim() && !form.line_id.trim()) return setError(t('contactHint'))
    const joining = app?.status !== 'pending' && !!invite && !!agency

    const payload = {
      display_name: form.display_name.trim(),
      categories: form.categories,
      ...profileToPayload(prof, grp, form.categories),
      district: form.district.trim() || null,
      nearby: form.nearby.trim() || null,
      phone: form.phone.trim() || null,
      line_id: form.line_id.trim() || null,
      note: form.note.trim() || null,
    }
    setBusy(true)
    const editing = app?.status === 'pending'
    const { error } = editing
      ? await supabase.from('worker_applications').update(payload).eq('id', app.id)
      : await supabase.from('worker_applications').insert({ user_id: userId, ...payload, accepted_terms: true, agency_code: joining ? invite : null })
    setBusy(false)
    if (error) return setError(error.message.includes('app_contact_check') ? t('errPhone') : error.message.includes('AGENCY_NOT_FOUND') ? t('errAgencyNotFound') : error.message.includes('AGENCY_FULL') ? t('errAgencyFull') : error.message.includes('CONTACT_IN_PROFILE') ? t('errContactProfile') : error.message.includes('MIXED_GROUPS') ? t('errMixedGroups') : t('errApply'))
    if (joining) clearAgencyCode()
    if (!editing && local.length > 0) {            // the application exists now: send the pictures picked earlier
      try { for (const pic of local) await uploadPhoto(userId, pic, 'application') } catch (e) { console.error(e); setError(t('errUpload')) }
      setLocal([])
    }
    setNote(t('saved'))
    setUnlocked(false)                                  // back to the greyed read-only view, notice at the top
    await load()
    setTimeout(() => topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }

  if (loading) return <p className="py-20 text-center text-neutral-500">{t('loading')}</p>

  const editing = app?.status === 'pending'
  const locked = editing && !unlocked
  if (!editing && !grp) {
    // Step 1: which kind of provider? (separate forms, same listing for customers)
    return (
      <div className="space-y-4 p-4">
        <p className="text-sm text-neutral-400">{t('applySub')}</p>
        {app?.status === 'rejected' && (
          <p className="rounded-xl bg-red-500/10 p-2 text-sm text-red-300">{t('appRejected')}{app.reject_reason ? ` — ${app.reject_reason}` : ''}</p>
        )}
        <HelpBar spot="apply" />
        <h2 className="text-base font-bold">{t('pickGroup')}</h2>
        {[['night', '🍸', t('groupNight'), t('groupNightSub')], ['spa', '💆', t('groupSpa'), t('groupSpaSub')]].map(([g, icon, title, sub]) => (
          <button key={g} onClick={() => { setGrp(g); setForm((f) => ({ ...f, categories: f.categories.filter((c) => GROUP_CATEGORIES[g].includes(c)) })); setProf(emptyProfile()) }}
            className="flex w-full items-center gap-4 rounded-3xl bg-white/5 p-4 text-left ring-1 ring-white/10 active:scale-[0.98]">
            <span className="text-4xl">{icon}</span>
            <span><span className="block text-lg font-bold">{title}</span><span className="block text-xs text-neutral-400">{sub}</span></span>
          </button>
        ))}
        <p className="text-[11px] text-neutral-500">{t('oneProfileNote')}</p>
      </div>
    )
  }
  const input = 'mt-1 w-full rounded-xl bg-white/10 px-3 py-2.5 text-base outline-none ring-1 ring-white/10 focus:ring-line'

  return (
    <div ref={topRef} className="space-y-5 p-4">
      {note && editing && <p className="rounded-xl bg-green-500/10 p-3 text-sm font-semibold text-green-300">✓ {note}</p>}
      {editing ? (
        <div className="space-y-2 rounded-2xl bg-amber-400/10 p-3 text-sm text-amber-200">
          <p>{t('appPending')}</p>
          {locked
            ? <><p className="text-xs text-amber-100/80">{t('appLockedHint')}</p>
                <button type="button" onClick={() => { setUnlocked(true); setNote(null); setTimeout(() => topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50) }}
                  className="rounded-xl bg-white/15 px-4 py-2 font-bold text-white active:scale-95">✏️ {t('editApplication')}</button></>
            : <p className="text-xs text-amber-100/80">{t('appEditingHint')}</p>}
        </div>
      ) : (
        <>
          <p className="text-sm text-neutral-400">{t('applySub')}</p>
          {app?.status === 'rejected' && (
            <p className="rounded-xl bg-red-500/10 p-2 text-sm text-red-300">
              {t('appRejected')}{app.reject_reason ? ` — ${app.reject_reason}` : ''}
            </p>
          )}
        </>
      )}

      {/* The admin asked for proof of age */}
      {editing && app.age_check_status === 'requested' && <AgeProof userId={userId} note={app.age_check_note} onDone={load} />}
      {editing && app.age_check_status === 'submitted' && <p className="rounded-2xl bg-white/5 p-3 text-sm text-neutral-300">🪪 {t('ageProofSent')}</p>}

      <fieldset disabled={locked} className={`min-w-0 space-y-5 ${locked ? 'opacity-60' : ''}`}>
      {/* Promo pictures: 1-5, attached to the application so the admin can judge them together with the form */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">{t('appPhotoTitle')}</h2>
          <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold">{grp === 'spa' ? `💆 ${t('groupSpa')}` : `🍸 ${t('groupNight')}`}{!editing && <button type="button" onClick={() => setGrp(null)} className="ml-2 underline">{t('changeGroup')}</button>}</span>
        </div>
        <PhotoManager userId={userId} state="application" photos={photos} local={editing ? undefined : local} setLocal={editing ? undefined : setLocal} onChanged={load} />
      </section>

      <form onSubmit={submit} className="space-y-4">
        {editing && app.agency_id ? (
          <div className="flex items-center gap-3 rounded-2xl bg-white/5 p-3 ring-1 ring-white/10">
            {agency?.logo_path && <img src={logoUrl(agency.logo_path)} alt="" className="h-10 w-10 rounded-full object-cover" />}
            <div className="text-sm">
              <p className="font-semibold">{t('agencyIs', { name: agency?.name ?? '…' })}</p>
              <p className="text-xs text-neutral-400">
                {app.agency_status === 'rejected' ? t('affRejected', { name: agency?.name ?? '' }) : t('affAccepted', { name: agency?.name ?? '' })}
              </p>
            </div>
          </div>
        ) : !editing && invite && agency && (
          <div className="space-y-2 rounded-2xl bg-amber-400/10 p-3 ring-1 ring-amber-400/30">
            <div className="flex items-center gap-3">
              {agency.logo_path && <img src={logoUrl(agency.logo_path)} alt="" className="h-10 w-10 rounded-full object-cover" />}
              <div className="text-sm">
                <p className="font-semibold">{t('applyingUnder', { name: agency.name })}</p>
                <p className="text-xs text-neutral-300">{t('agencyInfo')}</p>
              </div>
            </div>
            <button type="button" onClick={() => { clearAgencyCode(); setInvite(null) }} className="text-xs text-neutral-400 underline">{t('applySelfInstead')}</button>
          </div>
        )}

        <label className="block text-sm">{t('fName')}
          <input required maxLength={40} value={form.display_name} onChange={set('display_name')} className={input} />
        </label>

        <fieldset>
          <legend className="text-sm">{t('fCategories')}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {GROUP_CATEGORIES[grp].map((c) => {
              const on = form.categories.includes(c)
              return (
                <button
                  type="button" key={c} onClick={() => toggleCat(c)} aria-pressed={on}
                  className={`rounded-full px-4 py-2 text-sm font-semibold ring-1 transition active:scale-95 ${
                    on ? 'bg-line text-black ring-line' : 'bg-white/10 text-neutral-200 ring-white/15'
                  }`}
                >
                  {on ? '✓ ' : ''}{catName(c)}
                </button>
              )
            })}
          </div>
        </fieldset>

        <WorkerFields v={prof} set={(p) => setProf((x) => ({ ...x, ...p }))} grp={grp} cats={form.categories} />
        <label className="block text-sm">{t('fDistrict')}
          <input maxLength={60} value={form.district} onChange={set('district')} className={input} />
        </label>
        <label className="block text-sm">{t('fNearby')}
          <input maxLength={120} value={form.nearby} onChange={set('nearby')} className={input} />
        </label>

        <div className="space-y-3 rounded-2xl bg-white/5 p-3">
          <p className="text-xs text-neutral-400">{t('contactHint')}</p>
          <label className="block text-sm">{t('fPhone')}
            <input type="tel" inputMode="tel" maxLength={20} value={form.phone} onChange={set('phone')} className={input} />
          </label>
          <label className="block text-sm">{t('fLineId')}
            <input maxLength={40} value={form.line_id} onChange={set('line_id')} className={input} />
          </label>
        </div>

        <label className="block text-sm">{t('fNote')}
          <textarea rows={3} value={form.note} onChange={set('note')} className={input} />
        </label>

        {!editing && (
          <label className="flex items-start gap-2 rounded-xl bg-white/5 p-3 text-xs text-neutral-300">
            <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{t('termsLabel')}</span>
          </label>
        )}
        {!friend && (
          <div className="space-y-2 rounded-2xl bg-amber-400/10 p-3 ring-1 ring-amber-400/30">
            <p className="text-sm font-semibold text-amber-200">{t('applyNeedFriend')}</p>
            <div className="grid grid-cols-2 gap-2">
              {oaUrl() && <a href={oaUrl()} className="rounded-xl bg-line py-2 text-center text-sm font-bold text-black active:scale-95">{t('friendGateAdd')}</a>}
              <button type="button" onClick={async () => { if (await isOaFriend()) { setFriend(true); setError(null) } else setError(t('friendGateStill')) }} className="rounded-xl bg-white/10 py-2 text-sm font-semibold active:scale-95">{t('friendAdded')}</button>
            </div>
          </div>
        )}
        {error && <p className="rounded-lg bg-red-500/10 p-2 text-sm text-red-300">{error}</p>}
        {note && !editing && <p className="text-sm text-green-400">{note}</p>}
        {!locked && (
          <button disabled={busy} className="w-full rounded-xl bg-line py-3 font-bold text-black active:scale-95 disabled:opacity-50">
            {busy ? t('submitting') : editing ? t('saveChanges') : t('submit')}
          </button>
        )}
      </form>
      </fieldset>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { putThumbs } from '../lib/photos'
import { supabase } from '../supabaseClient'
import { useI18n } from '../i18n'

const MAX_W = 1080       // downscale big phone photos before upload
const MOSAIC_BLOCKS = 6  // ~6x6 blocks across the circle => face is unrecognisable

const toBlob = (canvas) =>
  new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', 0.85))

// Mosaic (pixelate) a circular area. Canvas `filter: blur()` is missing on iOS Safari,
// which LINE uses, so we pixelate instead: it works everywhere and can't be "un-blurred".
function mosaicCircle(src, cx, cy, r) {
  const out = document.createElement('canvas')
  out.width = src.width
  out.height = src.height
  const ctx = out.getContext('2d')
  ctx.drawImage(src, 0, 0)

  const d = Math.max(2, Math.round(r * 2))
  const sx = Math.round(cx - r)
  const sy = Math.round(cy - r)
  const tiny = document.createElement('canvas')
  tiny.width = tiny.height = MOSAIC_BLOCKS
  tiny.getContext('2d').drawImage(src, sx, sy, d, d, 0, 0, MOSAIC_BLOCKS, MOSAIC_BLOCKS)

  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.clip()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(tiny, 0, 0, MOSAIC_BLOCKS, MOSAIC_BLOCKS, sx, sy, d, d)
  ctx.restore()
  return out
}

/**
 * The worker picks a photo and drops a circle on their face.
 *  - original  -> PRIVATE bucket `worker-originals` (shown only to eligible members via signed URL)
 *  - mosaicked -> PUBLIC bucket `worker-public`     (the teaser everyone sees)
 * A preview of the public version must be confirmed before anything is uploaded.
 */
export default function PhotoUploader({ userId, previousOriginal, onUploaded, target = 'worker', onPicked }) {
  const { t } = useI18n()
  const boxRef = useRef(null)
  const dragging = useRef(-1)                    // index of the circle being dragged, -1 = none
  const [src, setSrc] = useState(null)               // object URL of the chosen file
  // mosaic spots, fractions of the image width: the first one covers the face, more can be added (tattoo, name tag, background ...)
  const [circles, setCircles] = useState([{ x: 0.5, y: 0.3, r: 0.18 }])
  const [sel, setSel] = useState(0)
  const [preview, setPreview] = useState(null)       // { orig: Blob, pub: Blob, url }
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  useEffect(() => () => { src && URL.revokeObjectURL(src) }, []) // eslint-disable-line

  function onFile(e) {
    const f = e.target.files?.[0]
    if (!f) return
    setPreview(null)
    setMsg(null)
    setCircles([{ x: 0.5, y: 0.3, r: 0.18 }])
    setSel(0)
    setSrc(URL.createObjectURL(f))
  }

  // Only the yellow circle is draggable (touch-action:none on the circle alone), so swiping anywhere else on the
  // page still scrolls normally. The photo is capped to ~55% of the screen height so there is always room to scroll.
  function place(e, i) {
    const rect = boxRef.current.getBoundingClientRect()
    setCircles((cs) => cs.map((c, k) => (k !== i ? c : {
      ...c,
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    })))
  }
  const addSpot = () => { setCircles((cs) => [...cs, { x: 0.5, y: 0.6, r: 0.08 }].slice(0, 8)); setSel(circles.length) }
  const removeSpot = () => { if (sel === 0) return; setCircles((cs) => cs.filter((_, k) => k !== sel)); setSel(0) }

  async function makePreview() {
    setBusy(true)
    setMsg(null)
    try {
      const img = await new Promise((res, rej) => {
        const i = new Image()
        i.onload = () => res(i)
        i.onerror = rej
        i.src = src
      })
      const scale = Math.min(1, MAX_W / img.naturalWidth)
      const w = Math.round(img.naturalWidth * scale)
      const h = Math.round(img.naturalHeight * scale)
      const base = document.createElement('canvas')
      base.width = w
      base.height = h
      base.getContext('2d').drawImage(img, 0, 0, w, h)

      const pubCanvas = circles.reduce((cv, c) => mosaicCircle(cv, c.x * w, c.y * h, c.r * w), base)   // the original stays untouched
      const [orig, pub] = await Promise.all([toBlob(base), toBlob(pubCanvas)])
      if (preview) URL.revokeObjectURL(preview.url)
      setPreview({ orig, pub, url: URL.createObjectURL(pub) })
    } catch (e) {
      console.error(e)
      setMsg(t('errUpload'))
    }
    setBusy(false)
  }

  async function upload() {
    if (onPicked) {                       // the parent uploads (several pictures, staged before the application exists)
      onPicked({ orig: preview.orig, pub: preview.pub, url: preview.url })
      setSrc(null)
      setPreview(null)
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const ts = Date.now()
      const origPath = `${userId}/${ts}.jpg`
      const pubPath = `${userId}/${ts}-public.jpg`

      const up1 = await supabase.storage.from('worker-originals').upload(origPath, preview.orig, { contentType: 'image/jpeg', cacheControl: '31536000' })
      if (up1.error) throw up1.error
      const up2 = await supabase.storage.from('worker-public').upload(pubPath, preview.pub, { contentType: 'image/jpeg', cacheControl: '31536000' })
      if (up2.error) throw up2.error
      await putThumbs({ origPath, orig: preview.orig, pubPath, pub: preview.pub })

      const url = supabase.storage.from('worker-public').getPublicUrl(pubPath).data.publicUrl
      // Applicants save onto their pending application; approved providers onto their profile.
      let q = supabase.from(target === 'application' ? 'worker_applications' : 'workers')
        .update({ profile_image: url, original_path: origPath })
        .eq('user_id', userId)
      if (target === 'application') q = q.eq('status', 'pending')
      const { error } = await q
      if (error) throw error

      if (previousOriginal) supabase.storage.from('worker-originals').remove([previousOriginal]) // best effort
      setSrc(null)
      setPreview(null)
      setMsg(t('uploaded'))
      onUploaded?.()
    } catch (e) {
      console.error(e)
      setMsg(t('errUpload'))
    }
    setBusy(false)
  }

  return (
    <div className="space-y-3 pb-24">
      <p className="text-xs text-neutral-400">{t('photoHelp')}</p>

      <label className="block w-full cursor-pointer rounded-xl bg-white/10 py-2.5 text-center text-sm font-semibold active:scale-95">
        {t('choosePhoto')}
        <input type="file" accept="image/*" className="hidden" onChange={onFile} />
      </label>

      {src && !preview && (
        <>
          <div ref={boxRef} className="relative mx-auto w-fit max-w-full select-none overflow-hidden rounded-xl bg-black">
            <img src={src} alt="" className="block max-h-[52vh] w-auto max-w-full" draggable={false} />
            {circles.map((c, i) => (
              <div
                key={i}
                role="slider"
                aria-label={t('faceSize')}
                className={`absolute cursor-grab touch-none rounded-full border-2 shadow-[0_0_0_2px_rgba(0,0,0,0.35)] ${i === sel ? 'border-amber-400 bg-amber-400/25' : 'border-dashed border-white/80 bg-white/10'}`}
                style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.r * 200}%`, aspectRatio: '1', transform: 'translate(-50%, -50%)', zIndex: i === sel ? 2 : 1 }}
                onPointerDown={(e) => { dragging.current = i; setSel(i); e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault() }}
                onPointerMove={(e) => { if (dragging.current === i) place(e, i) }}
                onPointerUp={() => { dragging.current = -1 }}
                onPointerCancel={() => { dragging.current = -1 }}
              >
                <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-lg opacity-80">{i === 0 ? '✥' : i + 1}</span>
              </div>
            ))}
          </div>
          <label className="block text-xs text-neutral-400">
            {t('faceSize')}
            <input
              type="range" min="0.03" max="0.45" step="0.01" value={circles[sel]?.r ?? 0.18}
              onChange={(e) => setCircles((cs) => cs.map((c, k) => (k === sel ? { ...c, r: Number(e.target.value) } : c)))}
              className="mt-1 w-full"
            />
          </label>
          <p className="text-[11px] text-neutral-500">{t('mosaicHint')}</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={addSpot} disabled={circles.length >= 8} className="rounded-xl bg-white/10 py-2 text-sm font-semibold active:scale-95 disabled:opacity-40">{t('addMosaic')}</button>
            <button type="button" onClick={removeSpot} disabled={sel === 0} className="rounded-xl bg-white/10 py-2 text-sm font-semibold active:scale-95 disabled:opacity-40">{t('delMosaic')}</button>
          </div>
          <button onClick={makePreview} disabled={busy} className="w-full rounded-xl bg-amber-400 py-2.5 text-sm font-bold text-black active:scale-95 disabled:opacity-50">
            {t('previewPhoto')}
          </button>
        </>
      )}

      {preview && (
        <>
          <p className="text-xs text-amber-300">{t('publicPreview')}</p>
          <img src={preview.url} alt="" className="mx-auto block max-h-[52vh] w-auto max-w-full rounded-xl" />
          <div className="grid grid-cols-2 gap-3">
            <button onClick={() => setPreview(null)} disabled={busy} className="rounded-xl bg-white/10 py-2.5 text-sm font-semibold active:scale-95">{t('back')}</button>
            <button onClick={upload} disabled={busy} className="rounded-xl bg-line py-2.5 text-sm font-bold text-black active:scale-95 disabled:opacity-50">
              {busy ? t('uploading') : t('confirmUpload')}
            </button>
          </div>
        </>
      )}

      {msg && <p className="text-sm text-neutral-300">{msg}</p>}
    </div>
  )
}

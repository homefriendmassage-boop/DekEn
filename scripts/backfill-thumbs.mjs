// One-off: create the 480 px thumbnails (<file>-thumb.jpg) for pictures uploaded before round 2.
//   Dry run (default, changes nothing):  SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/backfill-thumbs.mjs
//   Really create the files:             ... node scripts/backfill-thumbs.mjs --apply
// Needs:  npm i --no-save sharp   (run it on your own computer; never commit the service-role key).
// It only ADDS new files next to the old ones; nothing is deleted or overwritten (existing thumbnails are skipped).
import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'

const url = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) { console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY'); process.exit(1) }
const apply = process.argv.includes('--apply')
const db = createClient(url, key, { auth: { persistSession: false } })
const thumb = (p) => p.replace(/\.jpg$/, '-thumb.jpg')

// every picture the app knows: profile photos and draft photos (public_url = mosaic, original_path = private original)
async function rows(table) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select('public_url, original_path').range(from, from + 999)
    if (error) throw error
    out.push(...data)
    if (data.length < 1000) break
  }
  return out
}
const all = [...(await rows('profile_photos')), ...(await rows('draft_photos'))]
const jobs = []
for (const r of all) {
  const pub = decodeURIComponent((r.public_url.split('/worker-public/')[1] ?? '').split('?')[0])
  if (pub) jobs.push(['worker-public', pub])
  if (r.original_path) jobs.push(['worker-originals', r.original_path])
}
console.log(`${jobs.length} pictures known; ${apply ? 'APPLY mode' : 'dry run'}`)

let made = 0, skipped = 0, failed = 0
for (const [bucket, path] of jobs) {
  try {
    if (/-thumb\.jpg$/.test(path)) continue
    const dir = path.split('/').slice(0, -1).join('/')
    const name = thumb(path).split('/').pop()
    const { data: have } = await db.storage.from(bucket).list(dir, { search: name })
    if (have?.some((f) => f.name === name)) { skipped += 1; continue }
    if (!apply) { made += 1; continue }
    const { data: blob, error } = await db.storage.from(bucket).download(path)
    if (error) throw error
    const buf = await sharp(Buffer.from(await blob.arrayBuffer())).rotate().resize({ width: 480, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()
    const up = await db.storage.from(bucket).upload(thumb(path), buf, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false })
    if (up.error) throw up.error
    made += 1
  } catch (e) { failed += 1; console.error('FAILED', bucket, path, e.message ?? e) }
}
console.log(`${apply ? 'created' : 'would create'} ${made}, already there ${skipped}, failed ${failed}`)

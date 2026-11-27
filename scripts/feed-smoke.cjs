// Feed smoke test with a mocked Supabase (no real project is touched).
//   VITE_SUPABASE_URL=https://mock.supabase.test VITE_SUPABASE_ANON_KEY=anon VITE_USE_MOCK_LIFF=true VITE_LIFF_ID=x npx vite build --outDir /tmp/mockdist
//   (cd /tmp/mockdist && python3 -m http.server 4173 &)  then  node scripts/feed-smoke.cjs   (needs playwright)
const { chromium } = require('playwright')
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64')
const NOW = Math.floor(Date.now() / 1000)
const uid = '11111111-1111-1111-1111-111111111111'
const user = { id: uid, aud: 'authenticated', role: 'authenticated', email: '', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }
const session = { access_token: 'h.' + Buffer.from(JSON.stringify({ sub: uid, exp: NOW + 3600, role: 'authenticated' })).toString('base64url') + '.s', token_type: 'bearer', expires_in: 3600, expires_at: NOW + 3600, refresh_token: 'r', user }
const mk = (n, view, thumb) => ({ user_id: `22222222-2222-2222-2222-${String(n).padStart(12, '0')}`, display_name: 'W' + n, category: 'bartender', categories: ['bartender'], price: 1000, profile_image: `https://mock.supabase.test/storage/v1/object/public/worker-public/u${n}/${n}-public.jpg`, original_path: view ? `u${n}/${n}.jpg` : null, is_online: true, is_boosted: false, rank: n, can_view: view, province: 'x', district: 'y', nearby: null, claimed: true, is_busy: false, grp: 'night', service_mode: null, price_options: [], start_rate: '1h' })
const rows = [mk(1, true), mk(2, true), mk(3, false), mk(4, false)]
;(async () => {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } })
  const seen = { img: [], err: [], rpc: [], sign: 0 }
  page.on('pageerror', (e) => seen.err.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error') seen.err.push(m.text()) })
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url()); const p = u.pathname
    if (u.hostname !== 'mock.supabase.test') return route.continue()
    const j = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(b) })
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } })
    if (p.startsWith('/auth/v1/signup') || p.startsWith('/auth/v1/token')) return j(session)
    if (p.startsWith('/auth/v1/user')) return j(user)
    if (p.includes('/storage/v1/object/sign/') && route.request().method() === 'POST') { seen.sign += 1; const paths = JSON.parse(route.request().postData() ?? '{}').paths ?? []; return j(paths.map((x) => (x.includes('-thumb') && x.includes('u2') ? { error: 'Object not found', path: x, signedURL: null } : { error: null, path: x, signedURL: `/object/sign/worker-originals/${x}?token=t${seen.sign}` }))) }
    if (p.includes('/storage/v1/object/')) { seen.img.push(p + u.search); const miss = p.includes('-thumb') && (p.includes('/u2/') || p.includes('/u4/')); return miss ? route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: 'nf' }) : route.fulfill({ status: 200, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' }, body: JPG }) }
    if (p.startsWith('/rest/v1/rpc/')) { const name = p.split('/').pop(); seen.rpc.push(name); if (name === 'list_workers') return j(rows); if (name === 'agency_directory') return j({ agencies: [], members: {}, badges: {}, paid: {} }); return j([]) }
    if (p.startsWith('/rest/v1/')) return j(route.request().headers()['accept']?.includes('object') ? { id: uid, role: 'customer', vip_tier: 3, vip_expires_at: new Date(Date.now() + 864e5 * 30).toISOString(), wallet_balance: 0, customer_terms_at: new Date().toISOString(), display_name: 'T' } : [])
    return j({})
  })
  await page.goto('http://localhost:4173/', { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  console.log('body:', (await page.innerText('body')).slice(0, 160).replace(/\n/g, ' | '))
  const btn = page.getByText(/^(ชงเหล้า|Bartender)$/).first()
  if (await btn.count()) { await btn.click({ force: true, timeout: 5000 }); await page.waitForTimeout(2500) }
  console.log('cards:', await page.locator('li img').count(), 'imgs requested:', JSON.stringify(seen.img.map((x) => x.split('/').slice(-1)[0].split('?')[0])))
  console.log('errors:', JSON.stringify(seen.err.slice(0, 5)))
  const broken = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0).length)
  console.log('broken images:', broken, 'sign calls:', seen.sign)
  await page.getByText('←').first().click({ force: true }); await page.waitForTimeout(500)
  await page.getByText(/^(ชงเหล้า|Bartender)$/).first().click({ force: true }); await page.waitForTimeout(2000)
  console.log('after 2nd visit: sign calls', seen.sign, 'image requests', seen.img.length, 'cards', await page.locator('li img').count())
  await page.screenshot({ path: '/tmp/feed.png' })
  await browser.close()
})()

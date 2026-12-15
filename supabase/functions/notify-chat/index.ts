// Supabase Edge Function: LINE push (Flex) from the database. Two kinds of calls:
//   { thread_id, recipient_id, sender_id }          a new chat message is waiting -> the button opens that chat room
//   { type: 'booking', event, job_id }              a booking event (new / accepted / declined / expired / arrived / completed / ...)
//                                                    -> the button opens that booking (LIFF ?job=<id>)
//   { type: 'support', event: 'incoming' | 'reply', thread_id }   a seller's customer wrote to the seller's staff / the staff answered
//                                                    (sent through the SELLER's OA with his token; the button opens ?support=<thread>)
//
// Called by the database (trigger notify_chat_message on chat_messages, through pg_net), NOT by the browser:
// it is protected by a shared secret header instead of a login. Deploy with "Verify JWT" OFF.
//
// Secrets (Edge Functions > Secrets):
//   LINE_CHANNEL_ACCESS_TOKEN  channel access token of the Official Account (same one send-renewal uses)
//   LIFF_ID                    your LIFF id
//   CHAT_NOTIFY_SECRET         any long random text; the SAME text is given to the database (configure_chat_notify)
//   APP_URL                    (optional) https://<user>.github.io/<repo> so the card can show the logo
//
// A LINE push counts against the OA's monthly quota; the database sends at most one per chat per 10 minutes.

import { createClient } from 'npm:@supabase/supabase-js@2'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

// ---- BEGIN pure rules ---------------------------------------------------------------------------
export function buildChatFlex(o: { senderName: string; liffId: string; threadId: string; logo?: string }) {
  const url = `https://liff.line.me/${o.liffId}?chat=${o.threadId}`
  const header = o.logo
    ? [{ type: 'image', url: o.logo, size: '40px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }]
    : []
  return {
    type: 'flex',
    altText: `💬 มีข้อความใหม่จาก ${o.senderName}`,
    contents: {
      type: 'bubble', size: 'kilo',
      styles: { body: { backgroundColor: '#161616' }, footer: { backgroundColor: '#161616' } },
      body: {
        type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl',
        contents: [
          { type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center', contents: [
            ...header,
            { type: 'text', text: '💬 ข้อความใหม่', weight: 'bold', size: 'md', color: '#F472B6', gravity: 'center' },
          ] },
          { type: 'text', text: `${o.senderName} ส่งข้อความถึงคุณ`, weight: 'bold', size: 'lg', color: '#FFFFFF', wrap: true },
          { type: 'text', text: 'กดปุ่มเพื่อเปิดห้องแชตและตอบกลับ', size: 'sm', color: '#BBBBBB', wrap: true },
        ],
      },
      footer: {
        type: 'box', layout: 'vertical', paddingAll: 'lg',
        contents: [{ type: 'button', style: 'primary', color: '#EC4899', height: 'md', action: { type: 'uri', label: 'เปิดห้องแชต', uri: url } }],
      },
    },
  }
}

const RATE: Record<string, string> = { '1h': 'รายชั่วโมง', '@4h': '4 ชั่วโมง', '@6h': '6 ชั่วโมง', '@60': '60 นาที', '@90': '90 นาที', '@120': '120 นาที' }
const baht = (n: number) => `${Number(n).toLocaleString('en-US')} บาท`
const when = (v: string) => new Date(v).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' })

// One booking event -> { to: 'worker' | 'customer', flex } (null when nobody needs to hear about it)
type BookingX = { reason?: string; newAt?: string; by?: string; until?: string; v2?: boolean; kind?: string; minutes?: number }
export function buildBookingFlex(o: { event: string; jobId: string; liffId: { worker: string; customer: string }; customer: string; worker: string; rate: string; price: number; at: string; place?: string; source?: string; logo?: string; fee?: number; travel?: string; workerPlace?: string; x?: BookingX }) {
  const fee = o.fee ?? 500
  const x = o.x ?? {}
  const rate = RATE[o.rate] ?? o.rate
  const line = (text: string, extra: Record<string, unknown> = {}) => ({ type: 'text', text, wrap: true, size: 'sm', color: '#DDDDDD', ...extra })
  const card = (to: 'worker' | 'customer', head: string, title: string, lines: string[], button: string, color = '#EC4899', buttons?: { label: string; act: string; secondary?: boolean }[]) => ({
    to, url: `https://liff.line.me/${o.liffId[to]}?job=${o.jobId}`,
    flex: {
      type: 'flex', altText: `${head} ${title}`,
      contents: {
        type: 'bubble', size: 'kilo',
        styles: { body: { backgroundColor: '#161616' }, footer: { backgroundColor: '#161616' } },
        body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl', contents: [
          { type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center', contents: [
            ...(o.logo ? [{ type: 'image', url: o.logo, size: '40px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }] : []),
            { type: 'text', text: head, weight: 'bold', size: 'md', color, gravity: 'center' },
          ] },
          { type: 'text', text: title, weight: 'bold', size: 'lg', color: '#FFFFFF', wrap: true },
          ...lines.map((l) => line(l)),
        ] },
        footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'lg', contents: buttons
          ? buttons.map((b) => ({ type: 'button', style: b.secondary ? 'secondary' : 'primary', color: b.secondary ? undefined : color, height: 'md', action: { type: 'uri', label: b.label, uri: `https://liff.line.me/${o.liffId[to]}?job=${o.jobId}&act=${b.act}` } }))
          : [{ type: 'button', style: 'primary', color, height: 'md', action: { type: 'uri', label: button, uri: `https://liff.line.me/${o.liffId[to]}?job=${o.jobId}` } }] },
      },
    },
  })
  const when1 = `นัด: ${when(o.at)}`
  switch (o.event) {
    case 'new': return card('worker', '🔔 มีการจองใหม่', `${o.customer} จอง ${rate}`, [...(o.source ? [`ลูกค้าจาก: ${o.source}`] : []), when1, `ค่าบริการที่คุณได้รับ (เงินสด): ${baht(o.price)}`, ...(o.travel === 'customer_goes' ? ['ลูกค้าจะเดินทางไปหาคุณ: กรุณากรอกชื่อสถานที่/เลขห้องตอนกดรับงาน'] : o.place ? [`สถานที่: ${o.place}`] : []), 'ตอบรับภายใน 30 นาที ไม่เช่นนั้นงานจะถูกยกเลิก', 'เบอร์และตำแหน่งลูกค้าจะแสดงหลังคุณกดรับงาน'], 'เปิดดูและตอบรับ')
    case 'accepted': return card('customer', '✅ น้องรับงานแล้ว', `${o.worker} รับงานของคุณแล้ว`, [when1, `เรท: ${rate}`, `จ่ายตรงให้น้องเมื่อพบกัน: ${baht(o.price)}`, ...(o.workerPlace ? [`สถานที่ที่น้องแจ้ง: ${o.workerPlace}`] : []), 'ดูเบอร์ติดต่อและสถานะได้ที่หน้าการจอง'], 'ดูรายละเอียดการจอง', '#06C755')
    case 'declined': return card('customer', '❌ น้องปฏิเสธงาน', `${o.worker} ไม่สะดวกรับงานนี้`, [`ค่าธรรมเนียมแพลตฟอร์ม ${fee} บาท คืนเข้า Wallet ของคุณแล้ว`], 'ดูการจอง', '#F59E0B')
    case 'expired': return card('customer', '⏰ งานถูกยกเลิก', `${o.worker} ไม่ได้ตอบภายใน ${x.minutes ?? 30} นาที`, [`ค่าธรรมเนียมแพลตฟอร์ม ${fee} บาท คืนเข้า Wallet ของคุณแล้ว`, 'เลือกคนใหม่ได้เลย'], 'ดูการจอง', '#F59E0B')
    case 'missed': return card('worker', '⏰ งานถูกยกเลิก', `คุณไม่ได้ตอบรับงานของ ${o.customer} ภายใน ${x.minutes ?? 30} นาที`, ['ครั้งต่อไปกรุณาตอบรับหรือปฏิเสธให้เร็วขึ้น'], 'เปิดแอป', '#F59E0B')
    case 'customer': return card('worker', '↩️ ลูกค้ายกเลิกคำขอ', `${o.customer} ยกเลิกการจอง`, [when1], 'เปิดแอป', '#F59E0B')
    case 'arrived': return card('customer', '📍 น้องถึงแล้ว', `${o.worker} ถึงจุดนัดหมายแล้ว`, [when1], 'ดูรายละเอียดการจอง', '#06C755')
    case 'completed': return card('customer', '🎉 งานเสร็จสิ้น', 'ขอบคุณที่ใช้บริการ', [`งานกับ ${o.worker} เสร็จสิ้นแล้ว`], 'ดูการจอง', '#06C755')
    case 'worker_cancelled': return card('customer', '⚠️ น้องยกเลิกงาน', `${o.worker} ยกเลิกงานหลังรับแล้ว`, x.v2 ? [`คืนค่าจอง ${fee} บาท เข้า Wallet ของคุณเต็มจำนวนแล้ว`, 'ขออภัยในความไม่สะดวก เลือกน้องคนอื่นได้เลย'] : ['กรุณาติดต่อแอดมินเพื่อขอคืนค่าธรรมเนียม'], 'ดูการจอง', '#F59E0B')
    // ---- new rules: customer cancels after she accepted (the provider hears the reason) ----
    case 'customer_early': return card('worker', '↩️ ลูกค้ายกเลิกนัดล่วงหน้า', `${o.customer} ยกเลิกนัด`, [when1, ...(x.reason ? [`เหตุผล: ${x.reason}`] : [])], 'เปิดแอป', '#F59E0B')
    case 'customer_late': return card('worker', '↩️ ลูกค้ายกเลิกนัดใกล้เวลา', `${o.customer} ยกเลิกนัด`, [when1, ...(x.reason ? [`เหตุผล: ${x.reason}`] : []), 'บันทึกในประวัติลูกค้าแล้ว'], 'เปิดแอป', '#F59E0B')
    case 'customer_noshow': return card('customer', '🚫 บันทึกว่าไม่มาตามนัด', 'น้องรายงานว่าคุณไม่มาตามนัด', [when1, `ค่าจอง ${fee} บาท ไม่คืน`], 'ดูการจอง', '#EF4444')
    // ---- the provider failed / an admin decided in the customer's favour: the customer is refunded, the provider is told ----
    case 'worker_noshow': return card('customer', '✅ คืนค่าจองแล้ว', `${o.worker} ไม่ไปตามนัด`, [`คืนค่าจอง ${fee} บาท เข้า Wallet ของคุณเต็มจำนวนแล้ว`, 'ขออภัยในความไม่สะดวก'], 'ดูการจอง', '#06C755')
    case 'worker_noshow_w': return card('worker', '⚠️ นับเป็นผิดนัด', 'ลูกค้ารายงานว่าคุณไม่ไปตามนัด', [when1, 'ค่าจองคืนลูกค้าแล้ว นับเป็นผิดนัด 1 ครั้ง ครั้งที่ 2 ขึ้นไปบัญชีจะถูกบล็อกและมีค่าปรับ'], 'เปิดแอป', '#F59E0B')
    case 'imposter': return card('customer', '✅ แอดมินตรวจสอบแล้ว', 'คืนค่าจองเต็มจำนวน', [`แอดมินยืนยันว่ามีคนอื่นไปแทน คืนค่าจอง ${fee} บาท เข้า Wallet แล้ว`], 'ดูการจอง', '#06C755')
    case 'imposter_w': return card('worker', '🚫 บัญชีถูกบล็อก', 'แอดมินยืนยันว่ามีคนอื่นไปแทนตัวจริง', ['ติดต่อแอดมินและส่งเซลฟีสดยืนยันตัวตน เพื่อปลดบล็อก'], 'เปิดแอป', '#EF4444')
    case 'mismatch': return card('customer', '✅ แอดมินตรวจสอบแล้ว', 'คืนค่าจองเต็มจำนวน', [`แอดมินยืนยันว่าไม่ตรงปก คืนค่าจอง ${fee} บาท เข้า Wallet แล้ว`], 'ดูการจอง', '#06C755')
    case 'mismatch_w': return card('worker', '⚠️ นับเป็นผิดนัด', 'แอดมินยืนยันว่ารูปไม่ตรงปก', ['นับเป็นผิดนัด 1 ครั้ง กรุณาแก้รูปโปรไฟล์ให้ตรงกับตัวจริง'], 'เปิดแอป', '#F59E0B')
    case 'worker_fault_other': return card('customer', '✅ แอดมินตรวจสอบแล้ว', 'คืนค่าจองเต็มจำนวน', [`คืนค่าจอง ${fee} บาท เข้า Wallet ของคุณแล้ว`], 'ดูการจอง', '#06C755')
    case 'worker_fault_other_w': return card('worker', '⚠️ นับเป็นผิดนัด', 'แอดมินตรวจสอบเรื่องงานนี้แล้ว', ['นับเป็นผิดนัด 1 ครั้ง'], 'เปิดแอป', '#F59E0B')
    case 'admin_refund': return card('customer', '✅ แอดมินตรวจสอบแล้ว', 'คืนค่าจองเต็มจำนวน', [`ไม่ถือเป็นความผิดของฝ่ายใด คืนค่าจอง ${fee} บาท เข้า Wallet แล้ว`], 'ดูการจอง', '#06C755')
    case 'admin_refund_w': return card('worker', 'ℹ️ แอดมินตรวจสอบแล้ว', 'งานนี้ไม่ถือเป็นความผิดของฝ่ายใด', ['ค่าจองคืนลูกค้า ไม่นับสถิติของคุณ'], 'เปิดแอป', '#06C755')
    case 'dispute': return card('worker', '⚖️ งานนี้รอแอดมินตรวจสอบ', 'ลูกค้าแจ้งปัญหาเกี่ยวกับงานนี้', [when1, 'ระบบพักเงินไว้ แอดมินจะตัดสินและแจ้งผลทาง LINE'], 'ดูรายละเอียด', '#F59E0B')
    case 'noshow_claim': return card('customer', '🚫 น้องแจ้งว่าคุณไม่มาตามนัด', `${o.worker} รายงานว่าไม่พบคุณตามนัด`, [when1, 'ถ้าไม่จริง กดคัดค้านภายในเวลาที่กำหนด แอดมินจะตรวจสอบ ถ้าไม่คัดค้าน ค่าจองไม่คืน'], 'ดูการจอง', '#EF4444', [{ label: 'ไม่จริง ขอให้แอดมินตรวจ', act: 'obj' }])
    case 'resched_request': {
      const toCustomer = x.by === 'worker'
      const warn = toCustomer ? 'ถ้ารับ งานนี้ถือว่าเสร็จสิ้น ค่าจองไม่คืน และนัดใหม่อยู่นอกการคุ้มครองของแพลตฟอร์ม (ไม่มีการรายงานไม่มา/ขอคืนเงิน)' : 'ถ้ารับ งานนี้ถือว่าเสร็จสิ้น และนัดใหม่อยู่นอกการคุ้มครองของแพลตฟอร์ม'
      return card(toCustomer ? 'customer' : 'worker', '🔁 ขอเลื่อนนัด', toCustomer ? `${o.worker} ขอเลื่อนนัด` : `${o.customer} ขอเลื่อนนัด`, [`นัดเดิม: ${when(o.at)}`, `นัดใหม่: ${x.newAt ? when(x.newAt) : '-'}`, warn], 'ดูรายละเอียด', '#38BDF8', [{ label: 'รับเลื่อนนัด', act: 'rs_yes' }, { label: 'ไม่รับ (นัดเดิมยังอยู่)', act: 'rs_no', secondary: true }])
    }
    case 'resched_accepted': return card(x.by === 'worker' ? 'worker' : 'customer', '✅ รับเลื่อนนัดแล้ว', 'อีกฝ่ายรับเลื่อนนัดแล้ว', ['งานนี้ถือว่าเสร็จสิ้น นัดใหม่ตกลงกันเองได้เลย'], 'ดูรายละเอียด', '#06C755')
    case 'resched_declined': return card(x.by === 'worker' ? 'worker' : 'customer', '❌ ไม่รับเลื่อนนัด', 'อีกฝ่ายไม่รับเลื่อนนัด', [`นัดเดิมยังอยู่: ${when(o.at)}`], 'ดูรายละเอียด', '#F59E0B')
    default: return null
  }
}

export function buildSupportFlex(o: { event: 'incoming' | 'reply'; name: string; liffId: string; threadId: string; logo?: string }) {
  const incoming = o.event === 'incoming'
  const url = `https://liff.line.me/${o.liffId}?support=${incoming ? o.threadId : 'open'}`
  return {
    type: 'flex',
    altText: incoming ? `💬 ${o.name} ส่งข้อความถึงแอดมิน` : '💬 แอดมินตอบข้อความของคุณแล้ว',
    contents: {
      type: 'bubble', size: 'kilo',
      styles: { body: { backgroundColor: '#161616' }, footer: { backgroundColor: '#161616' } },
      body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl', contents: [
        { type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center', contents: [
          ...(o.logo ? [{ type: 'image', url: o.logo, size: '40px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }] : []),
          { type: 'text', text: incoming ? '💬 ข้อความจากลูกค้า' : '💬 แอดมินตอบแล้ว', weight: 'bold', size: 'md', color: '#F472B6', gravity: 'center' },
        ] },
        { type: 'text', text: incoming ? `${o.name} ส่งข้อความหาแอดมิน` : 'แอดมินตอบข้อความของคุณแล้ว', weight: 'bold', size: 'lg', color: '#FFFFFF', wrap: true },
        { type: 'text', text: incoming ? 'กดเพื่อเปิดกล่องข้อความและตอบกลับ' : 'กดเพื่อเปิดอ่านและตอบกลับ', size: 'sm', color: '#BBBBBB', wrap: true },
      ] },
      footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [{ type: 'button', style: 'primary', color: '#EC4899', height: 'md', action: { type: 'uri', label: incoming ? 'เปิดกล่องข้อความ' : 'เปิดอ่าน', uri: url } }] },
    },
  }
}
// Plan Flex for a seller (500 THB / 30 days) or an agency: activated | renewed | expiring (3 days before the end)
export function buildPlanFlex(o: { kind: 'seller' | 'agency'; event: string; until: string; liffId: string; logo?: string; now?: number }) {
  const base = `https://liff.line.me/${o.liffId}`
  const exp = new Date(o.until)
  const day = exp.toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium' })
  const left = Math.max(0, Math.ceil((exp.getTime() - (o.now ?? Date.now())) / 86400000))
  const text = (t: string, extra: Record<string, unknown> = {}) => ({ type: 'text', text: t, wrap: true, size: 'sm', color: '#DDDDDD', ...extra })
  const seller = o.kind === 'seller'
  const name = seller ? 'เซลล์' : 'สังกัด'
  const head = o.event === 'expiring' ? `⏰ แพ็กเกจ${name}ใกล้หมดอายุ` : o.event === 'renewed' ? `✅ ต่ออายุ${name}แล้ว` : seller ? '🎉 คุณเป็นเซลล์แล้ว' : '🎉 เปิดใช้งานสังกัดแล้ว'
  const title = o.event === 'expiring' ? `หมดอายุ ${day} (เหลือ ${left} วัน)` : `ใช้งานได้ถึง ${day}`
  const lines = o.event === 'expiring'
    ? [seller ? 'ต่ออายุก่อนหมด เพื่อรับส่วนแบ่ง 40% ของค่าจองจากลูกค้าที่คุณชวนต่อเนื่อง (วันที่เหลือบวกต่อให้)' : 'ต่ออายุก่อนหมด เพื่อให้น้องในสังกัดยังแสดงในหน้าลูกค้า (วันที่เหลือบวกต่อให้)']
    : seller
      ? ['ลูกค้าที่คุณชวนจองน้อง คุณได้ส่วนแบ่ง 40% ของค่าธรรมเนียม และ 20% ของค่าแพ็กเกจที่เขาซื้อ', 'วิธีหาลูกค้า: เลือกน้อง กดดูรูป แล้วกดปุ่มแชร์ ส่งให้ลูกค้าได้เลย หรือส่งข้อความชวนเพื่อนๆ']
      : ['ส่งลิงก์ชวนน้องเข้าสังกัด และดูรูปกับรายละเอียดของน้องในสังกัดได้ที่หลังบ้านสังกัด', 'น้องในสังกัดได้รับการแสดงในหน้าลูกค้าตามปกติ']
  const buttons = o.event === 'expiring'
    ? [{ type: 'button', style: 'primary', color: '#EC4899', height: 'md', action: { type: 'uri', label: `ต่ออายุ${name}`, uri: `${base}?open=${o.kind}` } }]
    : seller
      ? [{ type: 'button', style: 'primary', color: '#EC4899', height: 'md', action: { type: 'uri', label: 'ดูรูปน้องแล้วแชร์', uri: base } },
         { type: 'button', style: 'secondary', height: 'md', action: { type: 'uri', label: 'ส่งข้อความชวนเพื่อน/ลูกค้า', uri: `${base}?open=share` } }]
      : [{ type: 'button', style: 'primary', color: '#EC4899', height: 'md', action: { type: 'uri', label: 'เปิดหลังบ้านสังกัด', uri: `${base}?open=agency` } }]
  return {
    type: 'flex',
    altText: `${head} ${title}`,
    contents: {
      type: 'bubble', size: 'kilo',
      styles: { body: { backgroundColor: '#161616' }, footer: { backgroundColor: '#161616' } },
      body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl', contents: [
        { type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center', contents: [
          ...(o.logo ? [{ type: 'image', url: o.logo, size: '40px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }] : []),
          { type: 'text', text: head, weight: 'bold', size: 'md', color: o.event === 'expiring' ? '#F59E0B' : '#06C755', gravity: 'center', wrap: true },
        ] },
        { type: 'text', text: title, weight: 'bold', size: 'lg', color: '#FFFFFF', wrap: true },
        ...lines.map((l) => text(l)),
      ] },
      footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'lg', contents: buttons },
    },
  }
}
// To the ADMINS: something waits for them; one button opens the right tab of the admin page
const ADMIN_EVENTS: Record<string, { head: string; text: string; tab: string; color: string; button: string }> = {
  application: { head: '🆕 มีผู้สมัครงานใหม่', text: 'รอตรวจและอนุมัติ', tab: 'apps', color: '#EC4899', button: 'เปิดหน้าใบสมัคร' },
  edit: { head: '✏️ คำขอแก้ไขโปรไฟล์', text: 'รอตรวจและอนุมัติ', tab: 'edits', color: '#EC4899', button: 'เปิดหน้าคำขอแก้ไข' },
  deletion: { head: '🗑️ คำขอลบโปรไฟล์', text: 'รอแอดมินจัดการ (ไม่เช่นนั้นระบบลบเองใน 24 ชม.)', tab: 'edits', color: '#F59E0B', button: 'เปิดหน้าคำขอลบ' },
  agency: { head: '🏢 โมเดลลิ่ง/สังกัดสมัครใหม่', text: 'รอตรวจและอนุมัติ', tab: 'agencies', color: '#EC4899', button: 'เปิดหน้าสังกัด' },
  agency_edit: { head: '✏️ สังกัดขอแก้ชื่อ/โลโก้', text: 'ตรวจแล้วอนุมัติ/ปฏิเสธ', tab: 'agencies', color: '#EC4899', button: 'เปิดหน้าสังกัด' },
  draft: { head: '📝 โมเดลลิ่งส่งแบบร่างรออนุมัติ', text: 'ตรวจแบบร่างแล้วอนุมัติ/ตีกลับ', tab: 'drafts', color: '#EC4899', button: 'เปิดแบบร่างให้น้อง' },
  flag: { head: '🚩 ห้องแชตผิดกฎ (ธงเตือน)', text: 'มีการพยายามส่งข้อมูลติดต่อ ตรวจดูห้องที่ติดธง', tab: 'chats', color: '#EF4444', button: 'เปิดหน้าธง/รายงาน' },
  report: { head: '🚩 มีรายงานจากผู้ใช้', text: 'ตรวจรายงานแล้วดำเนินการ', tab: 'chats', color: '#EF4444', button: 'เปิดหน้าธง/รายงาน' },
  identity: { head: '🪪 ขอยืนยันตัวตนเพื่อถอนเงิน', text: 'ตรวจข้อมูลและยืนยันตัวตนทาง LINE แล้วกดอนุมัติ', tab: 'withdrawals', color: '#F59E0B', button: 'เปิดหน้าถอนเงิน' },
  withdraw: { head: '💸 มีคำขอถอนเงิน', text: 'โอนเงินตามยอดสุทธิ แล้วบันทึกเลขอ้างอิงสลิป', tab: 'withdrawals', color: '#F59E0B', button: 'เปิดหน้าถอนเงิน' },
  appeal: { head: '⚖️ มีคำขออุทธรณ์ห้องแชต', text: 'สมาชิกขอให้เปิดห้องแชตที่ถูกระงับ/ปิด ตรวจแล้วเปิดห้องให้หรือปฏิเสธพร้อมเหตุผล', tab: 'chats', color: '#F59E0B', button: 'เปิดหน้าห้องแชต' },
  dispute: { head: '⚖️ มีข้อพิพาทการจอง', text: 'มีคนแจ้งปัญหาเรื่องงาน รอแอดมินตัดสิน (ระบบพักเงินไว้ ไม่คืนอัตโนมัติ)', tab: 'disputes', color: '#F59E0B', button: 'เปิดหน้าข้อพิพาท' },
  slip: { head: '🔎 มีสลิปรอตรวจ', text: 'ระบบตรวจสลิปอัตโนมัติไม่ผ่าน ต้องให้แอดมินตัดสิน', tab: 'reviews', color: '#F59E0B', button: 'เปิดหน้าตรวจสลิป' },
}
export function buildAdminFlex(o: { event: string; detail?: string; liffId: string; logo?: string }) {
  const e = ADMIN_EVENTS[o.event]
  if (!e) return null
  if (o.event === 'flag' && o.detail !== '4') return null      // only a RED flag (room suspended) is pushed to the admins; yellow / orange wait in the queue
  const detail = o.event === 'flag' ? `ระดับธง ${o.detail === '4' ? '🔴 แดง (ห้องถูกระงับ)' : '🟠 ส้ม'}` : o.detail
  const uri = `https://liff.line.me/${o.liffId}/admin.html?tab=${e.tab}`
  return {
    type: 'flex', altText: `${e.head}${detail ? ` · ${detail}` : ''}`,
    contents: {
      type: 'bubble', size: 'kilo',
      styles: { body: { backgroundColor: '#161616' }, footer: { backgroundColor: '#161616' } },
      body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl', contents: [
        { type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center', contents: [
          ...(o.logo ? [{ type: 'image', url: o.logo, size: '40px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }] : []),
          { type: 'text', text: e.head, weight: 'bold', size: 'md', color: e.color, gravity: 'center', wrap: true },
        ] },
        ...(detail ? [{ type: 'text', text: detail, weight: 'bold', size: 'lg', color: '#FFFFFF', wrap: true }] : []),
        { type: 'text', text: e.text, size: 'sm', color: '#DDDDDD', wrap: true },
      ] },
      footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [{ type: 'button', style: 'primary', color: e.color, height: 'md', action: { type: 'uri', label: e.button, uri } }] },
    },
  }
}

// "Are you still working?" for providers who have been silent: confirm (30 d) · last warning (45 d) · hidden (60 d)
export function buildAliveFlex(o: { event: string; detail?: string; liffId: string; logo?: string }) {
  const money = o.detail === 'forfeit' ? ' รวมถึงยอดเงินคงเหลือในบัญชี (Wallet / โบนัส) จะถูกยกเลิก' : ''
  const e: Record<string, { head: string; color: string; title: string; text: string }> = {
    confirm: { head: '⏰ ยังทำงานอยู่ไหม?', color: '#F59E0B', title: 'ยืนยันว่ายังทำงานอยู่', text: 'คุณไม่ได้ใช้งานมา 30 วันแล้ว กดปุ่มด้านล่างเพื่อยืนยัน โปรไฟล์จะแสดงให้ลูกค้าเห็นตามปกติ' },
    final: { head: '⚠️ เตือนครั้งสุดท้าย', color: '#EF4444', title: 'ไม่ได้ใช้งานมา 45 วัน', text: `ถ้าไม่ยืนยันก่อนครบ 60 วัน โปรไฟล์จะถูกซ่อนจากหน้าลูกค้าและปิดแชต และเมื่อครบ 90 วันจะถูกลบถาวร${money}` },
    hidden: { head: '🙈 โปรไฟล์ถูกซ่อนแล้ว', color: '#EF4444', title: 'ไม่ได้ใช้งานครบ 60 วัน', text: `โปรไฟล์ถูกซ่อนและปิดแชตไว้ กดปุ่มด้านล่างเพื่อกลับมาแสดงทันที ถ้าไม่เปิดแอปภายใน 30 วัน (ครบ 90 วัน) โปรไฟล์และรูปจะถูกลบถาวร${money}` },
  }[o.event]
  if (!e) return null
  const uri = `https://liff.line.me/${o.liffId}?open=alive`
  return {
    type: 'flex', altText: `${e.head} ${e.title}`,
    contents: {
      type: 'bubble', size: 'kilo',
      styles: { body: { backgroundColor: '#161616' }, footer: { backgroundColor: '#161616' } },
      body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl', contents: [
        { type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center', contents: [
          ...(o.logo ? [{ type: 'image', url: o.logo, size: '40px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }] : []),
          { type: 'text', text: e.head, weight: 'bold', size: 'md', color: e.color, gravity: 'center', wrap: true },
        ] },
        { type: 'text', text: e.title, weight: 'bold', size: 'lg', color: '#FFFFFF', wrap: true },
        { type: 'text', text: e.text, size: 'sm', color: '#DDDDDD', wrap: true },
      ] },
      footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [{ type: 'button', style: 'primary', color: '#06C755', height: 'md', action: { type: 'uri', label: 'ยืนยันว่ายังทำงานอยู่', uri } }] },
    },
  }
}

// To the person who applied: approved / rejected
// Admin asks for a new mosaic on a public (teaser) photo: to the girl, or to her agency (event 'flagged_agency', detail = her name + the reason)
export function buildMosaicFlex(o: { event: string; detail?: string; liffId: string; logo?: string }) {
  const agency = o.event === 'flagged_agency'
  const uri = `https://liff.line.me/${o.liffId}?open=${agency ? 'agency' : 'worker'}`
  return {
    type: 'flex', altText: '🖼️ แอดมินขอให้วางโมเสกรูปตัวอย่างใหม่',
    contents: {
      type: 'bubble', size: 'kilo',
      styles: { body: { backgroundColor: '#161616' }, footer: { backgroundColor: '#161616' } },
      body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl', contents: [
        { type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center', contents: [
          ...(o.logo ? [{ type: 'image', url: o.logo, size: '40px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }] : []),
          { type: 'text', text: '🖼️ ขอให้แก้โมเสกรูปตัวอย่าง', weight: 'bold', size: 'md', color: '#F59E0B', gravity: 'center', wrap: true },
        ] },
        { type: 'text', text: agency ? 'รูปตัวอย่างของน้องในสังกัดยังเห็นหน้า' : 'รูปตัวอย่างของคุณยังเห็นหน้า', weight: 'bold', size: 'lg', color: '#FFFFFF', wrap: true },
        ...(o.detail ? [{ type: 'text', text: o.detail, size: 'sm', color: '#F59E0B', wrap: true }] : []),
        { type: 'text', text: 'กรุณาแก้ไขรูปและวางโมเสกให้ครอบใบหน้าทุกคนในรูป ภายใน 24 ชม. ถ้าทำเองไม่ได้ แจ้งแอดมินให้วางโมเสกให้ได้', size: 'sm', color: '#DDDDDD', wrap: true },
      ] },
      footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [{ type: 'button', style: 'primary', color: '#F59E0B', height: 'md', action: { type: 'uri', label: agency ? 'เปิดหลังบ้านสังกัด' : 'เปิดหน้าผู้ให้บริการ', uri } }] },
    },
  }
}
export function buildApprovalFlex(o: { kind: string; event: string; detail?: string; liffId: string; logo?: string }) {
  if (o.kind === 'mosaic') return buildMosaicFlex(o)
  if (o.kind === 'alive') return buildAliveFlex(o)
  const ok = o.event === 'approved' || o.event === 'paid'
  const what: Record<string, { name: string; open: string; yes: string; no: string; button: string }> = {
    worker: { name: 'การสมัครเป็นผู้ให้บริการ', open: 'worker', yes: 'โปรไฟล์ของคุณแสดงในระบบแล้ว และสถานะ "ออนไลน์" เปิดให้อัตโนมัติ ลูกค้าจองได้ทันที', no: 'แอดมินยังไม่อนุมัติ แก้ข้อมูลตามเหตุผลแล้วสมัครใหม่ได้', button: 'เปิดหน้าผู้ให้บริการ' },
    agency: { name: 'การสมัครโมเดลลิ่ง/สังกัด', open: 'agency', yes: 'ชำระแพ็กเกจเพื่อเปิดใช้งาน แล้วส่งลิงก์ชวนน้องเข้าสังกัดได้เลย', no: 'แอดมินยังไม่อนุมัติ แก้ข้อมูลตามเหตุผลแล้วส่งใหม่ได้', button: 'เปิดหลังบ้านสังกัด' },
    identity: { name: 'การยืนยันตัวตนเพื่อถอนเงิน', open: 'wallet', yes: 'ยืนยันตัวตนเรียบร้อย กดถอนเงินได้ที่กระเป๋าโบนัส', no: 'ข้อมูลยังไม่ผ่านการตรวจ แก้ไขตามเหตุผลแล้วส่งใหม่ได้', button: 'เปิดกระเป๋าโบนัส' },
    withdraw: { name: 'การถอนเงิน', open: 'wallet', yes: 'โอนเงินเข้าบัญชีพร้อมเพย์ของคุณแล้ว (ยอดสุทธิตามรายการ)', no: 'คำขอถอนเงินถูกปฏิเสธ ยอดเงินคืนเข้ากระเป๋าโบนัสแล้ว', button: 'เปิดกระเป๋าโบนัส' },
    agency_photo: { name: 'คำขอแก้ไขรูปน้องในสังกัด', open: 'agency', yes: 'รูปใหม่ของน้องแสดงในระบบเรียบร้อยแล้ว', no: 'แอดมินยังไม่อนุมัติ ดูเหตุผล แก้แล้วส่งใหม่ได้', button: 'เปิดหลังบ้านสังกัด' },
    edit: { name: 'คำขอแก้ไขโปรไฟล์', open: 'worker', yes: 'ข้อมูลและรูปใหม่แสดงในระบบเรียบร้อยแล้ว', no: 'แอดมินยังไม่อนุมัติการแก้ไข ดูเหตุผลและส่งใหม่ได้', button: 'เปิดหน้าผู้ให้บริการ' },
  }
  const w = what[o.kind]
  if (!w) return null
  const uri = `https://liff.line.me/${o.liffId}?open=${w.open}`
  return {
    type: 'flex', altText: `${ok ? '✅' : '❌'} ${w.name}${o.event === 'paid' ? ' โอนแล้ว' : ok ? ' อนุมัติแล้ว' : ' ไม่ผ่าน'}`,
    contents: {
      type: 'bubble', size: 'kilo',
      styles: { body: { backgroundColor: '#161616' }, footer: { backgroundColor: '#161616' } },
      body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl', contents: [
        { type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center', contents: [
          ...(o.logo ? [{ type: 'image', url: o.logo, size: '40px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }] : []),
          { type: 'text', text: o.event === 'paid' ? '✅ โอนเงินแล้ว' : ok ? '✅ อนุมัติเรียบร้อย' : '❌ ยังไม่ผ่านการตรวจ', weight: 'bold', size: 'md', color: ok ? '#06C755' : '#EF4444', gravity: 'center', wrap: true },
        ] },
        { type: 'text', text: w.name, weight: 'bold', size: 'lg', color: '#FFFFFF', wrap: true },
        { type: 'text', text: ok ? w.yes : w.no, size: 'sm', color: '#DDDDDD', wrap: true },
        ...(!ok && o.detail ? [{ type: 'text', text: `เหตุผล: ${o.detail}`, size: 'sm', color: '#F59E0B', wrap: true }] : []),
        ...(o.event === 'paid' && o.detail ? [{ type: 'text', text: `ยอดโอนสุทธิ ${o.detail} บาท`, weight: 'bold', size: 'md', color: '#FFFFFF', wrap: true }] : []),
      ] },
      footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [{ type: 'button', style: 'primary', color: ok ? '#06C755' : '#EC4899', height: 'md', action: { type: 'uri', label: w.button, uri } }] },
    },
  }
}
// A message the admin wrote to a member (warning / notice): the button opens "แชทกับแอดมิน" so he can read all of it and answer
export function buildAdminMsgFlex(o: { text?: string; liffId: string; logo?: string }) {
  return {
    type: 'flex', altText: '📢 ข้อความจากแอดมิน',
    contents: {
      type: 'bubble', size: 'kilo',
      styles: { body: { backgroundColor: '#161616' }, footer: { backgroundColor: '#161616' } },
      body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl', contents: [
        { type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center', contents: [
          ...(o.logo ? [{ type: 'image', url: o.logo, size: '40px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }] : []),
          { type: 'text', text: '📢 ข้อความจากแอดมิน', weight: 'bold', size: 'md', color: '#F59E0B', gravity: 'center', wrap: true },
        ] },
        ...(o.text ? [{ type: 'text', text: o.text, size: 'sm', color: '#FFFFFF', wrap: true }] : []),
        { type: 'text', text: 'กดปุ่มเพื่ออ่านข้อความเต็มและตอบกลับแอดมิน', size: 'xs', color: '#9CA3AF', wrap: true },
      ] },
      footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [{ type: 'button', style: 'primary', color: '#F59E0B', height: 'md', action: { type: 'uri', label: 'อ่านและตอบกลับ', uri: `https://liff.line.me/${o.liffId}?support=open` } }] },
    },
  }
}
// To a provider: a warning, or the account is blocked (fine / someone else came)
export function buildStrikeFlex(o: { event: string; detail?: string; kind?: string; liffId: string; logo?: string }) {
  const blocked = o.event === 'blocked'
  const imposter = o.kind === 'imposter'
  const head = !blocked ? '⚠️ แจ้งเตือนผิดนัด' : imposter ? '🚫 บัญชีถูกบล็อก' : '🚫 บัญชีถูกบล็อกชั่วคราว'
  const color = blocked ? '#EF4444' : '#F59E0B'
  const text = !blocked ? 'คุณผิดนัดลูกค้า 1 ครั้ง ครั้งถัดไปบัญชีจะถูกบล็อกและมีค่าปรับ (ครั้งที่ 2 = 200 บาท เพิ่มครั้งละ 100) กดปุ่มเพื่อใส่เหตุผล'
    : imposter ? 'แอดมินยืนยันว่ามีคนอื่นไปแทนตัวจริง กรุณาติดต่อแอดมินและส่งเซลฟีสดยืนยันตัวตนเพื่อปลดบล็อก'
    : `ผิดนัดซ้ำ บัญชีถูกบล็อกและมีค่าปรับ ${o.detail ?? ''} บาท ชำระที่หน้าผู้ให้บริการ (หักจากกระเป๋าโบนัสก่อน ส่วนที่เหลือหักจาก Wallet) แล้วกลับมาแสดงและรับงานได้ทันที`
  return {
    type: 'flex', altText: head,
    contents: {
      type: 'bubble', size: 'kilo',
      styles: { body: { backgroundColor: '#161616' }, footer: { backgroundColor: '#161616' } },
      body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl', contents: [
        { type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center', contents: [
          ...(o.logo ? [{ type: 'image', url: o.logo, size: '40px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }] : []),
          { type: 'text', text: head, weight: 'bold', size: 'md', color, gravity: 'center', wrap: true },
        ] },
        { type: 'text', text: text, size: 'sm', color: '#DDDDDD', wrap: true },
      ] },
      footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [{ type: 'button', style: 'primary', color, height: 'md', action: { type: 'uri', label: blocked && !imposter ? 'ชำระค่าปรับ' : 'เปิดหน้าผู้ให้บริการ', uri: `https://liff.line.me/${o.liffId}?open=worker` } }] },
    },
  }
}
// To a girl: an agency asks her consent to give her a seat. The two buttons open the app with her answer (?open=seat&req=<id>&ans=yes|no).
export function buildSeatFlex(o: { agency: string; requestId: string; liffId: string; logo?: string }) {
  const base = `https://liff.line.me/${o.liffId}?open=seat&req=${encodeURIComponent(o.requestId)}`
  return {
    type: 'flex', altText: `💺 ${o.agency} ขอให้ที่นั่งสังกัดแก่คุณ`,
    contents: {
      type: 'bubble', size: 'kilo',
      styles: { body: { backgroundColor: '#161616' }, footer: { backgroundColor: '#161616' } },
      body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl', contents: [
        { type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center', contents: [
          ...(o.logo ? [{ type: 'image', url: o.logo, size: '40px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }] : []),
          { type: 'text', text: '💺 ขอความยินยอมเข้าสังกัด', weight: 'bold', size: 'md', color: '#F5B301', gravity: 'center', wrap: true },
        ] },
        { type: 'text', text: o.agency, weight: 'bold', size: 'lg', color: '#FFFFFF', wrap: true },
        { type: 'text', text: 'สังกัดนี้ขอให้ที่นั่งแก่คุณ ถ้ายินยอม คุณจะมีป้ายสังกัดและต้องอยู่ในสังกัดตามระยะล็อกก่อนออกได้ ถ้าไม่ยินยอม คุณยังเป็นน้องรอที่นั่งและออกจากสังกัดได้ทุกเมื่อ', size: 'sm', color: '#DDDDDD', wrap: true },
        { type: 'text', text: 'คำขอหมดอายุใน 7 วัน', size: 'xs', color: '#9CA3AF', wrap: true },
      ] },
      footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'lg', contents: [
        { type: 'button', style: 'primary', color: '#06C755', height: 'md', action: { type: 'uri', label: 'ยินยอมเข้าสังกัด', uri: `${base}&ans=yes` } },
        { type: 'button', style: 'secondary', height: 'md', action: { type: 'uri', label: 'ไม่ยินยอม', uri: `${base}&ans=no` } },
      ] },
    },
  }
}
// To the customer after a payment: the package he got (with a button for every group it opens) or the Wallet top-up
const PLANS: Record<number, { name: string; icon: string; color: string; groups: [string, string][] }> = {
  1: { name: 'Gold', icon: '🥇', color: '#F5B301', groups: [['bartender', 'ดูน้องชงเหล้า'], ['ent', 'ดูน้อง ENT'], ['pr', 'ดูน้อง PR ร้าน']] },
  2: { name: 'Platinum', icon: '💠', color: '#C9D1DB', groups: [['bartender', 'ดูน้องชงเหล้า'], ['ent', 'ดูน้อง ENT'], ['pr', 'ดูน้อง PR ร้าน'], ['masseuse', 'ดูน้องหมอนวด']] },
  3: { name: 'Diamond', icon: '💎', color: '#7DD3FC', groups: [['bartender', 'ดูน้องชงเหล้า'], ['ent', 'ดูน้อง ENT'], ['pr', 'ดูน้อง PR ร้าน'], ['masseuse', 'ดูน้องหมอนวด'], ['spa', 'ดูน้องสปา VIP']] },
}
const ALL_GROUPS: [string, string, number][] = [['bartender', 'ดูน้องชงเหล้า', 1], ['ent', 'ดูน้อง ENT', 1], ['pr', 'ดูน้อง PR ร้าน', 1], ['masseuse', 'ดูน้องหมอนวด', 2], ['spa', 'ดูน้องสปา VIP', 3]]
export function buildPaymentFlex(o: { kind: string; tier?: number; until?: string; amount?: number; liffId: string; logo?: string }) {
  const base = `https://liff.line.me/${o.liffId}`
  const head = (t: string) => ({ type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center', contents: [
    ...(o.logo ? [{ type: 'image', url: o.logo, size: '40px', aspectMode: 'cover', aspectRatio: '1:1', flex: 0 }] : []),
    { type: 'text', text: t, weight: 'bold', size: 'md', color: '#06C755', gravity: 'center', wrap: true },
  ] })
  const txt = (t: string, extra: Record<string, unknown> = {}) => ({ type: 'text', text: t, wrap: true, size: 'sm', color: '#DDDDDD', ...extra })
  const styles = { body: { backgroundColor: '#161616' }, footer: { backgroundColor: '#161616' } }
  if (o.kind === 'membership') {
    const p = PLANS[o.tier ?? 1] ?? PLANS[1]
    const day = o.until ? new Date(o.until).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium' }) : ''
    return {
      type: 'flex', altText: `✅ ชำระเงินสำเร็จ แพ็กเกจ ${p.name} เปิดใช้งานแล้ว`,
      contents: {
        type: 'bubble', size: 'kilo', styles,
        body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl', contents: [
          head('✅ ชำระเงินสำเร็จ'),
          { type: 'text', text: `${p.icon} แพ็กเกจ ${p.name}`, weight: 'bold', size: 'xl', color: p.color, wrap: true },
          ...(day ? [txt(`ใช้งานได้ถึง ${day}`, { weight: 'bold', color: '#FFFFFF' })] : []),
          txt('กดปุ่มสีชมพูเพื่อเข้าไปดูน้องๆ ตามสิทธิ์ของแพ็กเกจที่คุณชำระ และทักแชตหาน้องได้เลย'),
          ...((o.tier ?? 1) < 3 ? [txt('ปุ่มสีเทา 🔒 = ต้องอัปเกรดแพ็กเกจก่อนจึงจะดูได้ กดเพื่อดูแพ็กเกจ', { size: 'xs', color: '#999999' })] : []),
        ] },
        // pink = this package opens it; grey with a lock = needs a higher package (the button opens the package list)
        footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'lg', contents: ALL_GROUPS.map(([cat, label, need]) => (o.tier ?? 1) >= need
          ? { type: 'button', style: 'primary', color: '#EC4899', height: 'md', action: { type: 'uri', label, uri: `${base}?open=${cat}` } }
          : { type: 'button', style: 'secondary', height: 'md', action: { type: 'uri', label: `🔒 ${label} · ต้อง ${PLANS[need].name}`.slice(0, 40), uri: `${base}?open=plans` } }) },
      },
    }
  }
  return {
    type: 'flex', altText: `✅ เติม Wallet สำเร็จ ${Number(o.amount ?? 0).toLocaleString('en-US')} บาท`,
    contents: {
      type: 'bubble', size: 'kilo', styles,
      body: { type: 'box', layout: 'vertical', spacing: 'md', paddingAll: 'xl', contents: [
        head('✅ เติม Wallet สำเร็จ'),
        { type: 'text', text: `+${Number(o.amount ?? 0).toLocaleString('en-US')} บาท`, weight: 'bold', size: 'xl', color: '#FFFFFF' },
        txt('ใช้เป็นค่าธรรมเนียมจองน้อง ค่าแชต หรือซื้อแพ็กเกจในแอปได้ทันที'),
      ] },
      footer: { type: 'box', layout: 'vertical', paddingAll: 'lg', contents: [{ type: 'button', style: 'primary', color: '#06C755', height: 'md', action: { type: 'uri', label: 'เปิดแอป', uri: base } }] },
    },
  }
}
// ---- END pure rules -----------------------------------------------------------------------------

// Who gets the push and through which OA: a vendor's customer is reached by the vendor's OA (his token and LIFF), everybody else by ours.
// Our two Official Accounts (one LINE Provider, one database): DekEn ("night", the default) and Massage Spa ("spa").
const PUSH = 'https://api.line.me/v2/bot/message/push'
const SPA_TOKEN = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN_SPA') ?? ''
const SPA_LIFF = Deno.env.get('LIFF_ID_SPA') ?? '2000157117-rHgcMxPT'

// Push through the OA the customer used last. A person who has not added that OA cannot be reached by it (LINE refuses with 400 / 403),
// so the push is repeated once through our other OA.
async function pushFetch(init: RequestInit & { headers: Record<string, string> }) {
  const r = await fetch(PUSH, init)
  if (r.ok || (r.status !== 400 && r.status !== 403)) return r
  const used = String(init.headers.Authorization ?? '').replace(/^Bearer\s+/i, '')
  const central = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN') ?? ''
  const other = used === central ? SPA_TOKEN : used === SPA_TOKEN ? central : ''
  if (!other) return r
  return fetch(PUSH, { ...init, headers: { ...init.headers, Authorization: `Bearer ${other}`, 'X-Line-Retry-Key': crypto.randomUUID() } })
}

// Who gets the push and through which OA: a vendor's customer is reached by the vendor's OA (his token and LIFF); everybody else by
// the OA he used last (Massage Spa or DekEn), DekEn when we do not know.
async function recipient(admin: ReturnType<typeof createClient>, userId: string, central: { token: string; liffId: string }) {
  const { data: u } = await admin.from('users').select('*').eq('id', userId).maybeSingle()
  if (!u?.line_user_id) return null
  if (!u.vendor_id) {
    if (u.last_oa === 'spa' && SPA_TOKEN) return { lineId: u.line_user_id as string, token: SPA_TOKEN, liffId: SPA_LIFF }
    return { lineId: u.line_user_id as string, token: central.token, liffId: central.liffId }
  }
  const { data: tok } = await admin.rpc('vendor_token', { p_vendor: u.vendor_id })
  const { data: v } = await admin.from('vendors').select('liff_id').eq('id', u.vendor_id).maybeSingle()
  if (!tok || !v) return null
  return { lineId: String(u.line_user_id).split(':').pop() as string, token: tok as string, liffId: v.liff_id as string }
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('CHAT_NOTIFY_SECRET')
  const token = Deno.env.get('LINE_CHANNEL_ACCESS_TOKEN')
  const liffId = Deno.env.get('LIFF_ID')
  if (!secret || !token || !liffId) return json({ ok: false, code: 'CONFIG_MISSING' }, 500)
  if (req.headers.get('x-webhook-secret') !== secret) return json({ ok: false, code: 'FORBIDDEN' }, 403)

  const input = await req.json().catch(() => ({}))
  const { thread_id, recipient_id, sender_id } = input
  const isBooking = input.type === 'booking'
  const isSupport = input.type === 'support'
  const isAdminPush = input.type === 'admin'
  const isApproval = input.type === 'approval'
  const isPayment = input.type === 'payment'
  const isSeat = input.type === 'seat'
  const isStrike = input.type === 'strike'
  const isAdminMsg = input.type === 'admin_msg'
  const isSeller = input.type === 'seller' || input.type === 'agency'     // plan Flex (seller / agency): input.type tells which
  if (!isBooking && !isSupport && !isSeller && !isAdminPush && !isApproval && !isPayment && !isSeat && !isStrike && !isAdminMsg && (!thread_id || !recipient_id || !sender_id)) return json({ ok: false, code: 'BAD_INPUT' }, 400)
  if (isSupport && !input.thread_id) return json({ ok: false, code: 'BAD_INPUT' }, 400)
  if (isSeller && !input.user_id) return json({ ok: false, code: 'BAD_INPUT' }, 400)
  if (isBooking && (!input.job_id || !input.event)) return json({ ok: false, code: 'BAD_INPUT' }, 400)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  const central = { token, liffId }
  if (isAdminMsg) {
    // the result is written on the message so the admin can see whether the Flex really reached LINE (OA Manager never lists API pushes)
    const mark = async (status: string, detail?: string) => {
      if (/^[0-9a-f-]{36}$/i.test(String(input.message_id ?? ''))) await admin.from('support_messages').update({ push_status: status, push_detail: detail ? detail.slice(0, 200) : null }).eq('id', input.message_id)
    }
    const rs = await recipient(admin, input.user_id, central)
    if (!rs || !/^U[0-9a-f]{32}$/.test(rs.lineId)) { await mark('NO_LINE_ID', 'สมาชิกคนนี้ไม่มี LINE id ที่ส่งหาได้'); return json({ ok: true, status: 'NO_LINE_ID' }) }
    const appUrl = Deno.env.get('APP_URL')?.replace(/\/$/, '')
    const message = buildAdminMsgFlex({ text: input.detail ? String(input.detail) : undefined, liffId: rs.liffId, logo: appUrl ? `${appUrl}/dekn-logo.jpg?v=2` : undefined })
    const r = await pushFetch({
      method: 'POST',
      headers: { Authorization: `Bearer ${rs.token}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': crypto.randomUUID() },
      body: JSON.stringify({ to: rs.lineId, messages: [message] }),
    })
    if (r.ok) await mark('SENT')
    else await mark('FAILED', `LINE ${r.status}: ${(await r.text().catch(() => '')).replace(/\s+/g, ' ')}`)
    return json({ ok: r.ok, status: r.ok ? 'SENT' : 'FAILED' })
  }
  if (isStrike) {
    const rs = await recipient(admin, input.user_id, central)
    if (!rs || !/^U[0-9a-f]{32}$/.test(rs.lineId)) return json({ ok: true, status: 'NO_LINE_ID' })
    const appUrl = Deno.env.get('APP_URL')?.replace(/\/$/, '')
    const message = buildStrikeFlex({ event: String(input.event ?? ''), detail: input.detail ? String(input.detail) : undefined, kind: input.kind ? String(input.kind) : undefined, liffId: rs.liffId, logo: appUrl ? `${appUrl}/dekn-logo.jpg?v=2` : undefined })
    const r = await pushFetch({
      method: 'POST',
      headers: { Authorization: `Bearer ${rs.token}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': crypto.randomUUID() },
      body: JSON.stringify({ to: rs.lineId, messages: [message] }),
    })
    return json({ ok: r.ok, status: r.ok ? 'SENT' : 'FAILED' })
  }
  if (isSeat) {
    // an agency asks a girl for her consent to give her a seat: Flex with the two answer buttons
    const rs = await recipient(admin, input.user_id, central)
    if (!rs || !/^U[0-9a-f]{32}$/.test(rs.lineId)) return json({ ok: true, status: 'NO_LINE_ID' })
    const appUrl = Deno.env.get('APP_URL')?.replace(/\/$/, '')
    if (!/^[0-9a-f-]{36}$/i.test(String(input.request_id ?? ''))) return json({ ok: true, status: 'NO_REQUEST' })
    const message = buildSeatFlex({ agency: String(input.detail ?? '').slice(0, 60), requestId: String(input.request_id), liffId: rs.liffId, logo: appUrl ? `${appUrl}/dekn-logo.jpg?v=2` : undefined })
    const r = await pushFetch({
      method: 'POST',
      headers: { Authorization: `Bearer ${rs.token}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': crypto.randomUUID() },
      body: JSON.stringify({ to: rs.lineId, messages: [message] }),
    })
    return json({ ok: r.ok, status: r.ok ? 'SENT' : 'FAILED' })
  }
  if (isPayment) {
    const rp = await recipient(admin, input.user_id, central)
    if (!rp || !/^U[0-9a-f]{32}$/.test(rp.lineId)) return json({ ok: true, status: 'NO_LINE_ID' })
    const { data: pu } = await admin.from('users').select('vip_tier, vip_expires_at').eq('id', input.user_id).maybeSingle()
    const appUrl = Deno.env.get('APP_URL')?.replace(/\/$/, '')
    // the tier he holds now (an upgrade or a renewal keeps the higher plan)
    const tier = Math.max(Number(input.tier ?? 0), Number(pu?.vip_tier ?? 0)) || 1
    const message = buildPaymentFlex({ kind: input.kind === 'membership' ? 'membership' : 'topup', tier, until: pu?.vip_expires_at as string | undefined, amount: Number(input.amount ?? 0), liffId: rp.liffId, logo: appUrl ? `${appUrl}/dekn-logo.jpg?v=2` : undefined })
    const r = await pushFetch({
      method: 'POST',
      headers: { Authorization: `Bearer ${rp.token}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': crypto.randomUUID() },
      body: JSON.stringify({ to: rp.lineId, messages: [message] }),
    })
    return json({ ok: r.ok, status: r.ok ? 'SENT' : 'FAILED' })
  }
  if (isAdminPush) {
    // every admin with a LINE id gets the card through our OA
    const appUrl = Deno.env.get('APP_URL')?.replace(/\/$/, '')
    const message = buildAdminFlex({ event: String(input.event ?? ''), detail: input.detail ? String(input.detail) : undefined, liffId, logo: appUrl ? `${appUrl}/dekn-logo.jpg?v=2` : undefined })
    if (!message) return json({ ok: true, status: 'UNKNOWN_EVENT' })
    const { data: ads } = await admin.from('admins').select('user_id')
    const ids = (ads ?? []).map((a: { user_id: string }) => a.user_id)
    const { data: us } = ids.length ? await admin.from('users').select('line_user_id, vendor_id').in('id', ids) : { data: [] }
    const results: unknown[] = []
    for (const u of (us ?? []) as { line_user_id: string; vendor_id: string | null }[]) {
      if (u.vendor_id || !/^U[0-9a-f]{32}$/.test(String(u.line_user_id))) continue
      const r = await pushFetch({
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': crypto.randomUUID() },
        body: JSON.stringify({ to: u.line_user_id, messages: [message] }),
      })
      results.push({ status: r.ok ? 'SENT' : 'FAILED' })
    }
    return json({ ok: true, results })
  }
  if (isApproval) {
    const ra = await recipient(admin, input.user_id, central)
    if (!ra || !/^U[0-9a-f]{32}$/.test(ra.lineId)) return json({ ok: true, status: 'NO_LINE_ID' })
    const appUrl = Deno.env.get('APP_URL')?.replace(/\/$/, '')
    const message = buildApprovalFlex({ kind: String(input.kind ?? ''), event: String(input.event ?? ''), detail: input.detail ? String(input.detail) : undefined, liffId: ra.liffId, logo: appUrl ? `${appUrl}/dekn-logo.jpg?v=2` : undefined })
    if (!message) return json({ ok: true, status: 'UNKNOWN_KIND' })
    const r = await pushFetch({
      method: 'POST',
      headers: { Authorization: `Bearer ${ra.token}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': crypto.randomUUID() },
      body: JSON.stringify({ to: ra.lineId, messages: [message] }),
    })
    return json({ ok: r.ok, status: r.ok ? 'SENT' : 'FAILED' })
  }
  if (isSeller) {
    // plan Flex: the member is reached through the OA he is a friend of (his seller's OA, else ours)
    const agency = input.type === 'agency'
    const { data: until } = agency
      ? await admin.from('agencies').select('plan_expires_at').eq('user_id', input.user_id).maybeSingle()
      : await admin.from('users').select('seller_until').eq('id', input.user_id).maybeSingle()
    const exp = (agency ? (until as { plan_expires_at?: string } | null)?.plan_expires_at : (until as { seller_until?: string } | null)?.seller_until) ?? null
    const rs = await recipient(admin, input.user_id, central)
    if (!exp || !rs || !/^U[0-9a-f]{32}$/.test(rs.lineId)) return json({ ok: true, status: 'NO_LINE_ID' })
    const appUrl = Deno.env.get('APP_URL')?.replace(/\/$/, '')
    const ev = input.event === 'renewed' ? 'renewed' : input.event === 'expiring' ? 'expiring' : 'activated'
    const message = buildPlanFlex({ kind: agency ? 'agency' : 'seller', event: ev, until: exp, liffId: rs.liffId, logo: appUrl ? `${appUrl}/dekn-logo.jpg?v=2` : undefined })
    const r = await pushFetch({
      method: 'POST',
      headers: { Authorization: `Bearer ${rs.token}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': crypto.randomUUID() },
      body: JSON.stringify({ to: rs.lineId, messages: [message] }),
    })
    return json({ ok: r.ok, status: r.ok ? 'SENT' : 'FAILED' })
  }
  if (isSupport) {
    // only a seller's customers have a seller's staff; the push leaves through the seller's own OA
    const { data: th } = await admin.from('support_threads').select('id, user_id, vendor_id').eq('id', input.thread_id).maybeSingle()
    if (!th?.vendor_id) return json({ ok: true, status: 'NOT_A_VENDOR_THREAD' })
    const { data: vtoken } = await admin.rpc('vendor_token', { p_vendor: th.vendor_id })
    const { data: vv } = await admin.from('vendors').select('liff_id').eq('id', th.vendor_id).maybeSingle()
    if (!vtoken || !vv) return json({ ok: true, status: 'NO_VENDOR_TOKEN' })
    const { data: cust } = await admin.from('users').select('display_name, line_user_id').eq('id', th.user_id).maybeSingle()
    const appUrl = Deno.env.get('APP_URL')?.replace(/\/$/, '')
    const message = buildSupportFlex({ event: input.event === 'reply' ? 'reply' : 'incoming', name: String(cust?.display_name ?? 'ลูกค้า').slice(0, 40), liffId: vv.liff_id as string, threadId: th.id, logo: appUrl ? `${appUrl}/dekn-logo.jpg?v=2` : undefined })
    let targets: string[] = []
    if (input.event === 'reply') targets = [String(cust?.line_user_id ?? '').split(':').pop() ?? '']
    else { const { data: ids } = await admin.rpc('vendor_staff_line_ids', { p_vendor: th.vendor_id }); targets = (ids ?? []) as string[] }
    const results: unknown[] = []
    for (const to of targets.filter((x) => /^U[0-9a-f]{32}$/.test(x))) {
      const r = await pushFetch({
        method: 'POST',
        headers: { Authorization: `Bearer ${vtoken}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': crypto.randomUUID() },
        body: JSON.stringify({ to, messages: [message] }),
      })
      results.push({ status: r.ok ? 'SENT' : 'FAILED' })
    }
    return json({ ok: true, results })
  }
  if (isBooking) {
    const { data: job } = await admin.from('jobs').select('id, customer_id, worker_id, rate_label, service_price, scheduled_at, place_note, source_label, booking_fee, travel_mode, cancel_note, rules_v2, resched_to, resched_by').eq('id', input.job_id).maybeSingle()
    if (!job) return json({ ok: false, code: 'NOT_FOUND' }, 404)
    const { data: cu } = await admin.from('users').select('display_name').eq('id', job.customer_id).maybeSingle()
    const { data: ww } = await admin.from('workers').select('display_name').eq('user_id', job.worker_id).maybeSingle()
    const { data: jp } = await admin.from('job_private').select('worker_place').eq('job_id', job.id).maybeSingle()
    const rw = await recipient(admin, job.worker_id, central)
    const rc = await recipient(admin, job.customer_id, central)
    const appUrl = Deno.env.get('APP_URL')?.replace(/\/$/, '')
    const results: unknown[] = []
    // a missed / expired booking tells both sides
    const BOTH = ['worker_noshow', 'imposter', 'mismatch', 'worker_fault_other', 'admin_refund']     // the customer and the provider are both told
    const { data: setr } = await admin.from('app_settings').select('value').eq('key', 'job_response_minutes').maybeSingle()
    const x = { reason: job.cancel_note ?? undefined, newAt: job.resched_to ?? undefined, by: job.resched_by ?? undefined, v2: !!job.rules_v2, minutes: Number(setr?.value ?? 30) || 30 }
    const events = input.event === 'expired' ? ['expired', 'missed'] : BOTH.includes(String(input.event)) ? [input.event, `${input.event}_w`]
      : input.event === 'resched_accepted' || input.event === 'resched_declined' ? [input.event] : [input.event]
    for (const ev of events) {
      const card = buildBookingFlex({ event: ev, jobId: job.id, liffId: { worker: rw?.liffId ?? liffId, customer: rc?.liffId ?? liffId }, customer: cu?.display_name ?? 'ลูกค้า', worker: ww?.display_name ?? 'น้อง', rate: job.rate_label ?? '', price: Number(job.service_price), at: job.scheduled_at, place: job.place_note ?? undefined, source: job.source_label ?? undefined, fee: Number(job.booking_fee), travel: job.travel_mode, workerPlace: jp?.worker_place ?? undefined, x, logo: appUrl ? `${appUrl}/dekn-logo.jpg?v=2` : undefined })
      if (!card) { results.push({ event: ev, status: 'SKIPPED' }); continue }
      const rcp = card.to === 'worker' ? rw : rc
      if (!rcp || !/^U[0-9a-f]{32}$/.test(rcp.lineId)) { results.push({ event: ev, status: 'NO_LINE_ID' }); continue }
      const r = await pushFetch({
        method: 'POST',
        headers: { Authorization: `Bearer ${rcp.token}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': crypto.randomUUID() },
        body: JSON.stringify({ to: rcp.lineId, messages: [card.flex] }),
      })
      results.push({ event: ev, status: r.ok ? 'SENT' : 'FAILED' })
    }
    return json({ ok: true, results })
  }
  const to = await recipient(admin, recipient_id, central)
  if (!to || !/^U[0-9a-f]{32}$/.test(to.lineId)) return json({ ok: true, status: 'NO_LINE_ID' })   // mock / anonymous accounts

  // Providers are known by their stage name, customers by their LINE name
  const { data: w } = await admin.from('workers').select('display_name').eq('user_id', sender_id).maybeSingle()
  const { data: u } = await admin.from('users').select('display_name').eq('id', sender_id).maybeSingle()
  const senderName = String(w?.display_name ?? u?.display_name ?? 'สมาชิก').slice(0, 40)

  const appUrl = Deno.env.get('APP_URL')?.replace(/\/$/, '')
  const message = buildChatFlex({ senderName, liffId: to.liffId, threadId: thread_id, logo: appUrl ? `${appUrl}/dekn-logo.jpg?v=2` : undefined })
  const r = await pushFetch({
    method: 'POST',
    headers: { Authorization: `Bearer ${to.token}`, 'Content-Type': 'application/json', 'X-Line-Retry-Key': crypto.randomUUID() },
    body: JSON.stringify({ to: to.lineId, messages: [message] }),
  })
  if (r.ok) return json({ ok: true, status: 'SENT' })
  const body = await r.json().catch(() => null)
  return json({ ok: false, status: 'FAILED', detail: String(body?.message ?? r.status).slice(0, 200) })
})

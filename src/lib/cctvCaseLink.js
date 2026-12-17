// CCTV_LINE_DEEP_LINK_V1
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const asId = value => UUID.test(String(value || '')) ? String(value).toLowerCase() : null

export function readCctvCaseLink(href) {
  const url = new URL(href)
  if (!url.searchParams.has('vss_case')) return null
  return {caseId:asId(url.searchParams.get('vss_case')),imageId:asId(url.searchParams.get('vss_image'))}
}

export function buildCctvCaseLink(caseId, imageId=null) {
  const c=asId(caseId), f=asId(imageId)
  if (!c || (imageId && !f)) throw new Error('รหัสใบคำร้องหรือภาพไม่ถูกต้อง')
  const configured=import.meta.env?.VITE_PUBLIC_APP_URL
  const url=new URL(configured || window.location.href)
  if (url.protocol!=='https:' || url.username || url.password || ['localhost','127.0.0.1','[::1]'].includes(url.hostname)) {
    throw new Error('กรุณาแชร์ LINE จากหน้าเว็บ HTTPS ที่ผู้รับเข้าถึงได้ หรือกำหนด VITE_PUBLIC_APP_URL เป็น URL เว็บจริง')
  }
  // Never pass along login tokens, LIFF state, or unrelated URL parameters.
  url.search='';url.hash=''
  url.searchParams.set('vss_case',c)
  if(f)url.searchParams.set('vss_image',f)
  return url.href
}

export function clearCctvCaseLink() {
  const url=new URL(window.location.href)
  url.searchParams.delete('vss_case');url.searchParams.delete('vss_image')
  try { window.history.replaceState(window.history.state,'',url.href) } catch(e) { console.warn('CCTV deep link history',e) }
}

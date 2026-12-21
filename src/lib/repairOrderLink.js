// VSS_REPAIR_WORKFLOW_V13 — authenticated deep link; no evidence URLs or credentials.
const asOrderId=value=>{
 const s=String(value??'')
 return /^[1-9]\d{0,18}$/.test(s)&&BigInt(s)<=9223372036854775807n?s:null
}
export function readRepairOrderLink(href){
 const url=new URL(href)
 if(!url.searchParams.has('vss_repair'))return null
 return {orderId:asOrderId(url.searchParams.get('vss_repair'))}
}
export function buildRepairOrderLink(id){
 const orderId=asOrderId(id)
 if(!orderId)throw new Error('รหัสใบงานไม่ถูกต้อง')
 const url=new URL(import.meta.env?.VITE_PUBLIC_APP_URL||window.location.href)
 if(url.protocol!=='https:'||url.username||url.password||['localhost','127.0.0.1','[::1]'].includes(url.hostname))
  throw new Error('กรุณาแชร์จากหน้าเว็บ HTTPS ของระบบ')
 url.search='';url.hash=''
 url.searchParams.set('vss_repair',orderId)
 return url.href
}
export function clearRepairOrderLink(){
 const url=new URL(window.location.href)
 url.searchParams.delete('vss_repair')
 try{window.history.replaceState(window.history.state,'',url.href)}catch{}
}

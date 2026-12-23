export const HEALTH_REFRESH_MS=60000
export const API_STALE_MS=180000
const CLOCK_TOLERANCE_MS=60000
export function healthState(row,now=Date.now()){
 const ms=Date.parse(row?.checked_at||'')
 if(!Number.isFinite(ms)||ms>now+CLOCK_TOLERANCE_MS)return 'unknown'
 if(now-ms>API_STALE_MS)return 'stale'
 return ['online','unreachable'].includes(row.api_status)?row.api_status:'unknown'
}
export function safeHealthUrl(value){
 try{
  const u=new URL(value)
  if(u.protocol!=='http:'||u.username||u.password||u.port||u.search||u.hash||u.pathname!=='/zabbix')return null
  if(!/^172[.]17[.][0-9]{1,3}[.][0-9]{1,3}$/.test(u.hostname))return null
  return u.href
 }catch{return null}
}
export function permittedRows(rows,role,centerId){
 if(role==='admin'||role==='supervisor')return rows
 return rows.filter(r=>String(r.center_id)===String(centerId))
}
export function permittedLinks(rows,role,centerId){
 if(role==='supervisor')return []
 return permittedRows(rows,role,centerId).flatMap(r=>{
  const url=safeHealthUrl(r.zabbix_url)
  return url?[{center_id:r.center_id,url}]:[]
 })
}
export function numberLabel(value,suffix='',digits=0){
 if(value===null||value===undefined||value==='')return '—'
 const n=Number(value)
 return !Number.isFinite(n)||n<0?'—':n.toLocaleString('th-TH',{maximumFractionDigits:digits})+suffix
}
export function dateLabel(value){
 const t=Date.parse(value||'')
 return Number.isFinite(t)?new Date(t).toLocaleString('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'short',timeStyle:'medium'}):'—'
}

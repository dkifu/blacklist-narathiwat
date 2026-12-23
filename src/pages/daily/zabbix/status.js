export const normalizeIp = value => String(value ?? '').split('/')[0].trim()
const status = r => r && !r.error && r.observed_at && ['online','offline'].includes(r.value_text) ? r.value_text : 'unknown'
const tcp = r => r && !r.error && r.observed_at && typeof r.value_number === 'number' && Number.isFinite(r.value_number) && r.value_number >= 0 ? (r.value_number > 0 ? 'online' : 'offline') : 'unknown'
export function cameraState(metrics = {}, method = 'combined') {
 const icmp = status(metrics['icmp:availability'])
 const snmp = status(metrics['snmp:availability'])
 const web = tcp(metrics['tcp:web_ms'])
 const media = tcp(metrics['tcp:media_ms'])
 const service = web === 'online' || media === 'online' ? 'online' : web === 'offline' && media === 'offline' ? 'offline' : 'unknown'
 if(method==='icmp') return icmp
 if(method==='snmp') return snmp
 if(method==='tcp') return service
 // ICMP if collected; TCP fallback only when no usable ICMP. SNMP never decides camera reachability.
 return icmp !== 'unknown' ? icmp : service
}
export function summarize(rows) {
 const out = {total: rows.length,online:0,offline:0,unknown:0,fullUnitCount:0,fullUnitCameraCount:0,partialOfflineCount:0}
 const units = new Map()
 for(const r of rows) {
  out[r.status]++
  const label=String(r.service_box??'').trim().toUpperCase()
  if(!label){if(r.status==='offline')out.partialOfflineCount++;continue}
  const key=String(r.center_id)+':'+label
  if(!units.has(key))units.set(key,[])
  units.get(key).push(r)
 }
 for(const group of units.values()){
  const down=group.filter(r=>r.status==='offline').length
  if(down && down===group.length){out.fullUnitCount++;out.fullUnitCameraCount+=down}
  else out.partialOfflineCount+=down
 }
 return out
}

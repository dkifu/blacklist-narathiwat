export const REFRESH_MS=60000
export const SYNC_WARN_MS=5*60000
export const METRIC_WARN_MS=10*60000
export const CLOCK_SKEW_MS=60000
export function timestamp(value){
 if(!value)return null
 const ms=Date.parse(value)
 return Number.isFinite(ms)?ms:null
}
export function metricFreshness(metric,now=Date.now()){
 const ms=timestamp(metric?.observed_at)
 if(metric?.error||ms===null||ms>now+CLOCK_SKEW_MS)return 'invalid'
 return now-ms>METRIC_WARN_MS?'stale':'fresh'
}
export function syncFreshness(ms,now=Date.now()){
 if(ms===null||ms===undefined)return 'missing'
 if(ms>now+CLOCK_SKEW_MS)return 'clock'
 return now-ms>SYNC_WARN_MS?'stale':'fresh'
}
export function summarizeFreshness(rows,permitted,now=Date.now()){
 const centers=new Map(permitted.map(id=>[String(id),{id:String(id),syncAt:null,observedAt:null,total:0,stale:0,invalid:0,fresh:0}]))
 const result={syncAt:null,observedAt:null,total:0,stale:0,invalid:0,fresh:0,centers:[]}
 for(const row of rows){
  const center=centers.get(String(row.center_id))
  if(!center)continue
  for(const metric of Object.values(row.metrics||{})){
   const sync=timestamp(metric.fetched_at),obs=timestamp(metric.observed_at)
   const state=metricFreshness(metric,now)
   for(const summary of [center,result]){
    summary.total++
    summary[state]++
    if(sync!==null&&(summary.syncAt===null||sync>summary.syncAt))summary.syncAt=sync
    if(obs!==null&&!metric.error&&obs<=now+CLOCK_SKEW_MS&&(summary.observedAt===null||obs>summary.observedAt))summary.observedAt=obs
   }
  }
 }
 result.centers=[...centers.values()].map(c=>({...c,status:syncFreshness(c.syncAt,now)}))
 return result
}
export function formatDate(ms){
 return ms===null||ms===undefined?'—':new Date(ms).toLocaleString('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'short',timeStyle:'medium'})
}

// SECTION12_DAILY_AUTO_V1 — read-only daily sources, starting 2026-12-01.
import { supabase } from '../../lib/supabase'

const CENTERS = [1, 2, 4, 7, 8, 9]
const DISTRICTS = {1:'อ.เมืองนราธิวาส',2:'อ.เมืองปัตตานี',4:'อ.หาดใหญ่',7:'อ.ตากใบ',8:'อ.สุไหงโก-ลก',9:'อ.เบตง'}
const CENTER_NAMES = {1:'นราธิวาส',2:'ปัตตานี',4:'หาดใหญ่',7:'ตากใบ',8:'สุไหง-โกลก',9:'เบตง'}
const txt = value => String(value ?? '').trim()
const calendarYear = y => Number(y) >= 2400 ? Number(y)-543 : Number(y)
const pad = n => String(n).padStart(2,'0')
const iso = (y,m,d) => `${y}-${pad(m)}-${pad(d)}`
const isNum = n => n != null && n !== '' && Number.isSafeInteger(Number(n)) && Number(n) >= 0
const list = v => Array.isArray(v) ? v : []
export const isSection12AutoMonth = (year, month) => {
  const y=calendarYear(year), m=Number(month)
  return Number.isInteger(y) && Number.isInteger(m) && m>=1 && m<=12 && (y>2026 || (y===2026 && m===12))
}
const todayThai = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Bangkok'})
const knownResult = value => {
  const t=txt(value).normalize('NFKC').replace(/\s+/g,'').toLowerCase()
  if(['match','ตรง','ใบหน้าตรง','ยืนยันตรง','ยืนยันใบหน้าตรง'].includes(t))return 'match'
  if(['not_match','ไม่ตรง','ใบหน้าไม่ตรง','ไม่ใช่','ยืนยันใบหน้าไม่ตรง'].includes(t))return 'not_match'
  return 'pending'
}
const displayDate = d => { const [y,m,day]=d.split('-'); return `${day}/${m}/${Number(y)+543}` }
const displayTime = t => {const m=txt(t).match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?$/);return m && +m[1]<24 && +m[2]<60 ? `${pad(+m[1])}.${m[2]} น.` : txt(t)}
const fields = ['date','time','checkpoint','district','target','personGroup','allegation','result','action','photo']
const emptyField = (key,v) => key==='result' ? knownResult(v)==='pending' : !txt(v)
const blobUrl = blob => new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(r.error);r.readAsDataURL(blob)})
const rpc = async (name,args) => {const {data,error}=await supabase.rpc(name,args);if(error)throw new Error(`${name}: ${error.message}`);return data}

// Read saved annotations only; the central role already reads these same report rows.
export async function readSection12CentralSaved(year, month, includeLegacy=false) {
  const start=includeLegacy?1:calendarYear(year)===2026?12:1
  const {data:reports,error}=await supabase.from('monthly_reports').select('id,center_id,report_month')
    .in('center_id',CENTERS).eq('report_year',Number(year)).gte('report_month',start).lte('report_month',Number(month))
  if(error)throw new Error(error.message)
  const ids=new Map(list(reports).map(r=>[String(r.id),r]));const rows=[]
  // Avoid large JSON responses (historical reports can contain user-uploaded photos).
  for(const r of ids.values()){
    const {data,error}=await supabase.from('monthly_report_sections').select('report_id,content').eq('section_no',12).eq('report_id',r.id).maybeSingle()
    if(error)throw new Error(error.message)
    if(data?.content?.version===1)rows.push({center_id:Number(r.center_id),m:Number(r.report_month),content:data.content})
  }
  return rows
}

// Used when the existing combined-report loader has no current-month report headers.
export function section12LegacyCentral(records, month) {
  const annuals=[], stats=Array.from({length:12},()=>[])
  for(const center of CENTERS){
    const rows=records.filter(r=>r.center_id===center).sort((a,b)=>a.m-b.m)
    const last=[...rows].reverse().find(r=>r.m<=Number(month)&&Array.isArray(r.content?.annual))
    if(last)annuals.push(last.content.annual)
    const edits={}
    for(const row of rows)for(const [key,e] of Object.entries(row.content?.alertStatEdits||{})){
      if(e&&typeof e==='object'&&(!edits[key]||(Date.parse(e.at)||0)>=(Date.parse(edits[key].at)||0)))edits[key]=e
    }
    for(let mi=1;mi<=12;mi++){
      const row=rows.find(r=>r.m===mi), e=edits[mi]
      let v=Array.isArray(row?.content?.cases)?sourceStats(row.content.cases):null
      if(e&&!e.deleted&&[e.alerts,e.matched,e.unmatched].every(isNum)&&Number(e.matched)+Number(e.unmatched)<=Number(e.alerts)){
        v={alerts:Number(e.alerts),matched:Number(e.matched),unmatched:Number(e.unmatched),pending:Number(e.alerts)-Number(e.matched)-Number(e.unmatched)}
      }
      if(v)stats[mi-1].push(v)
    }
  }
  return {annual:Array.from({length:12},(_,i)=>{const nums=annuals.map(a=>a[i]).filter(isNum);return nums.length?nums.reduce((s,v)=>s+Number(v),0):null}),
    otherStats:stats.map(rows=>rows.length?Object.fromEntries(['alerts','matched','unmatched','pending'].map(k=>[k,rows.reduce((n,r)=>n+r[k],0)])):null),saved:records.length>0}
}

const makeCase = (rec,item,hit,ordinal) => {
  const center=Number(rec.center_id), itemKey=txt(item.vss05Key)
  if(!itemKey)throw new Error('พบรายการแจ้งเตือนที่ยังไม่มีรหัสอ้างอิง กรุณาให้ผู้ดูแลตรวจสอบ VSS05 ก่อน')
  // vss05Key identifies a source item, not an individual sighting.
  // Match exact sightings first; when both old and new contain only one, reuse its annotations.
  const sourceItemKey=`${center}:${itemKey}`
  const sig=JSON.stringify([hit.d,txt(hit.t),txt(hit.place)])
  const sourceKey=`${sourceItemKey}:${encodeURIComponent(sig)}:${ordinal}`
  const rawResult=txt(item.result), result=knownResult(rawResult), action=txt(item.arrest)
  const path=txt(item.image_path)
  const prefix=`${center}/${rec.report_date}/`
  const sourceImagePath=path.startsWith(prefix)&&/^[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/i.test(path.slice(prefix.length))?path:''
  return {id:sourceKey,sourceKey,sourceItemKey,sourceCenterId:center,sourceCenter:CENTER_NAMES[center],sourceImagePath,
    sourceOwner:txt(item.owner),sourceResult:rawResult,date:displayDate(hit.d),time:displayTime(hit.t),checkpoint:txt(hit.place),
    district:DISTRICTS[center],target:txt(item.name),personGroup:'',allegation:txt(item.type),result,
    action,photo:'',manualFields:[]}
}
const sourceStats = cases => {const matched=cases.filter(c=>c.result==='match').length,unmatched=cases.filter(c=>c.result==='not_match').length;return {alerts:cases.length,matched,unmatched,pending:cases.length-matched-unmatched}}
const distinct = rows => [...new Map(rows.filter(c=>c?.sourceKey).map(c=>[c.sourceKey,c])).values()]

// Never attach conflicting per-event annotations to a different sighting.
// Keep unmatched annotations in the saved archive, so an edited/deleted sighting does not erase them.
function mergeAnnotations(fresh, old) {
  const past=distinct(old), byKey=new Map(past.map(c=>[c.sourceKey,c])), used=new Set()
  const group=(rows,key)=>rows.filter(c=>c.sourceItemKey===key)
  const merged=fresh.map(c=>{
    const current=group(fresh,c.sourceItemKey), previous=group(past,c.sourceItemKey)
    let saved=byKey.get(c.sourceKey)
    if(!saved && current.length===1 && previous.length===1)saved=previous[0]
    if(saved){
      used.add(saved.sourceKey)
      c.id=saved.id||c.id
      const manual=new Set(list(saved.manualFields).filter(k=>fields.includes(k)))
      for(const key of fields){
        if(manual.has(key)) c[key]=saved[key]??(key==='result'?'pending':'')
        else if(!Array.isArray(saved.manualFields) && emptyField(key,c[key]) && !emptyField(key,saved[key]) && !(key==='photo' && saved.sourceImagePath)){
          c[key]=saved[key];manual.add(key)
        }
      }
      c.manualFields=[...manual]
      if(c.manualFields.includes('photo'))c.photoName=saved.photoName||''
    }else if(previous.length){
      // Person group is item-level, safe to carry forward only if every known value agrees.
      const groups=[...new Set(previous.map(p=>txt(p.personGroup)).filter(Boolean))]
      if(groups.length===1){c.personGroup=groups[0];c.manualFields=['personGroup']}
    }
    return c
  })
  return {cases:merged,archive:[...past.filter(c=>!used.has(c.sourceKey)),...new Map(old.filter(c=>c && !c.sourceKey && c.id).map(c=>[c.id,c])).values()]}
}

export async function loadSection12Daily(year, month, centerId, savedRecords=[]) {
  const y=calendarYear(year), m=Number(month), scope=Number(centerId)
  if(!isSection12AutoMonth(y,m) || ![...CENTERS,10].includes(scope))throw new Error('Invalid Section 12 daily scope')
  const centers=scope===10?CENTERS:[scope], start=y===2026?12:1
  const annual=Array(12).fill(null), stats=Array(12).fill(null), casesByMonth=Array.from({length:12},()=>[]), archiveByMonth=Array.from({length:12},()=>[])
  const now=todayThai(), saved=list(savedRecords)
  let photoErrors=0, malformedPaths=0, archived=0, known=false
  for(let mi=start;mi<=m;mi++){
    const first=iso(y,mi,1), last=iso(y,mi,new Date(Date.UTC(y,mi,0)).getUTCDate())
    if(first>now)continue
    const [tcc,history]=await Promise.all([
      rpc('tcc_monthly_overview',{p_year:y,p_month:mi,p_center_id:scope===10?null:scope}),
      rpc('vss05_history_get',{p_center_id:scope,p_start:first,p_end:last}),
    ])
    if(!Array.isArray(tcc?.rows)||!Array.isArray(history?.records))throw new Error('รูปแบบข้อมูลรายวันไม่ถูกต้อง')
    const rows=tcc.rows.filter(r=>centers.includes(Number(r.center_id))&&txt(r.data_date)>=first&&txt(r.data_date)<=last)
    const faceRows=rows.filter(r=>r.face_saved===true&&isNum(r.face_in)&&isNum(r.face_out))
    if(faceRows.length){annual[mi-1]=faceRows.reduce((n,r)=>n+Number(r.face_in)+Number(r.face_out),0);known=true}
    const newCases=[];const itemKeys=new Set()
    for(const rec of history.records){
      const center=Number(rec.center_id);if(!centers.includes(center))throw new Error('VSS05 ส่งข้อมูลนอกขอบเขตศูนย์')
      for(const item of list(rec.payload?.face)){
        const hits=list(item.s).filter(h=>/^\d{4}-\d{2}-\d{2}$/.test(txt(h?.d))&&h.d>=first&&h.d<=last)
        if(!hits.length)continue
        const itemIdentity=`${center}:${txt(item.vss05Key)}`
        if(itemKeys.has(itemIdentity))throw new Error('พบรหัสอ้างอิงใบหน้าซ้ำใน VSS05 กรุณาตรวจสอบก่อน')
        itemKeys.add(itemIdentity)
        const occurrences=new Map()
        for(const hit of hits){
          const signature=JSON.stringify([hit.d,txt(hit.t),txt(hit.place)]), ord=occurrences.get(signature)||0
          occurrences.set(signature,ord+1)
          const c=makeCase(rec,item,hit,ord)
          if(txt(item.image_path)&&!c.sourceImagePath)malformedPaths++
          newCases.push(c)
        }
      }
    }
    const old=saved.filter(r=>Number(r.m)===mi&&centers.includes(Number(r.center_id))).flatMap(r=>[...list(r.content?.autoSupplementArchive),...list(r.content?.cases)])
    const {cases,archive}=mergeAnnotations(newCases,old)
    casesByMonth[mi-1]=cases;archiveByMonth[mi-1]=archive;archived+=archive.filter(c=>!c.sourceKey||list(c.manualFields).length).length
    // A saved zero is known, but a missing report is not a zero.
    if(rows.some(r=>r.alert_saved===true)||cases.length){stats[mi-1]=sourceStats(cases);known=true}
  }
  const current=casesByMonth[m-1]
  const paths=[...new Set(current.filter(c=>!c.manualFields.includes('photo')&&c.sourceImagePath).map(c=>c.sourceImagePath))]
  const photos=new Map()
  for(let i=0;i<paths.length;i+=4){await Promise.all(paths.slice(i,i+4).map(async path=>{
    try{const {data,error}=await supabase.storage.from('vss05-daily-assets').download(path);if(error||!data)throw error||new Error('missing');photos.set(path,await blobUrl(data))}catch{photoErrors++}
  }))}
  for(const c of current)if(!c.manualFields.includes('photo'))c.photo=photos.get(c.sourceImagePath)||c.photo||''
  const notice=[`ข้อมูลรายวันอัตโนมัติ · ${current.length} เหตุการณ์`,photoErrors||malformedPaths?`ภาพต้นทางอ่านไม่ได้ ${photoErrors+malformedPaths} รายการ`: '',archived?`มีข้อมูลเสริมเดิมที่ยังจับคู่เหตุการณ์ไม่ได้ ${archived} รายการ (ระบบเก็บรักษาไว้)`: ''].filter(Boolean).join(' · ')
  return {annual,stats,cases:current,archive:archiveByMonth[m-1],known,notice}
}

export function section12SavedAutoCase(c){
  if(!c.sourceKey)return c
  // Don't persist a second copy of a daily image. Manual supplemental images are retained.
  return {...c,photo:c.manualFields?.includes('photo')?c.photo||'':'',photoName:c.manualFields?.includes('photo')?c.photoName||'':''}
}

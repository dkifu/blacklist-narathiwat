// CCTV_REQUESTS_CENTRAL_READ_V1
// CCTV_REQUESTS_RELIABILITY_V1
// CCTV_REQUESTS_MANUAL_CASE_V4
import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw, FileSpreadsheet } from 'lucide-react'
import * as XLSX from 'xlsx'
import { supabase } from '../../lib/supabase'
import './CctvRequests.css'

const names = {1:'นราธิวาส',2:'ปัตตานี',4:'หาดใหญ่',7:'ตากใบ',8:'สุไหง-โกลก',9:'เบตง'}
const shifts = { morning:'กะเช้า',afternoon:'กะบ่าย',night:'กะดึก' }
const today = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Bangkok'})
const label = c => c.case_reference ||
  `CR-${String(c.case_number).padStart(6,'0')}` // legacy fallback
// Read all matching rows, including when PostgREST caps a page below 200.
async function readAllPages(makeQuery, isCurrent = () => true) {
  const rows = []
  let offset = 0
  while (isCurrent()) {
    const {data, error} = await makeQuery().range(offset, offset + 199)
    if (error) throw error
    if (!isCurrent()) return null
    const page = data || []
    if (!page.length) return rows
    rows.push(...page)
    offset += page.length
  }
  return null
}

export default function CctvRequestsDashboard({profile,shift}) {
  const [date,setDate] = useState(today)
  const [summary,setSummary] = useState(null)
  const [rows,setRows] = useState([])
  const [error,setError] = useState('')
  const [loading,setLoading] = useState(false)
  const [refresh,setRefresh] = useState(0)
  const manager = ['admin','supervisor'].includes(profile?.role)
  const central = profile?.role==='center' && Number(profile?.center_id)===10
  const canChooseCenter = manager || central
  const [center,setCenter] = useState(0)
  const seqRef = useRef(0)
  const scope = `${date}|${shift}|${center}|${profile?.id || ''}|${profile?.role || ''}|${profile?.center_id || ''}`
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  const [loadedScope,setLoadedScope] = useState(null)
  const ready = loadedScope === scope && !loading
  const load = useCallback(async () => {
    const seq = ++seqRef.current
    const current = () => seq === seqRef.current && scopeRef.current === scope
    setLoading(true);setError('');setLoadedScope(null);setSummary(null);setRows([])
    try {
      let sum
      let submittedRows = []
      if (canChooseCenter) {
        // The old summary RPC exposes only totals to center 10. Read through RLS
        // and derive matching totals and detail rows from the same result set.
        const ids = center === 0 ? [1,2,4,7,8,9] : [center]
        const all = await readAllPages(() => supabase.from('cctv_request_cases')
          .select('id,case_number,case_reference,center_id,report_date,shift,alarm_source,event_type_code,operator_name,camera_name,camera_ip,status,submitted_at')
          .eq('report_date',date).eq('shift',shift).in('center_id',ids)
          .order('submitted_at',{ascending:false,nullsFirst:false}).order('id',{ascending:false}),current)
        if (!current() || all === null) return
        submittedRows = all.filter(c=>c.status==='submitted')
        sum = {
          total:all.length, submitted:submittedRows.length,
          lpr:submittedRows.filter(c=>c.alarm_source==='LPR').length,
          requests:submittedRows.filter(c=>c.alarm_source==='ใบคำร้อง').length,
          centers:ids.map(id=>({center_id:id,total:all.filter(c=>Number(c.center_id)===id).length,submitted:submittedRows.filter(c=>Number(c.center_id)===id).length})),
        }
      } else {
        const {data:result,error:sumError} = await supabase.rpc('cctv_request_daily_summary',{
          p_report_date:date,p_shift:shift,
        })
        if (!current()) return
        if (sumError) throw sumError
        sum=result
        submittedRows=await readAllPages(()=>supabase.from('cctv_request_cases')
          .select('id,case_number,case_reference,center_id,report_date,shift,alarm_source,event_type_code,operator_name,camera_name,camera_ip,status,submitted_at')
          .eq('report_date',date).eq('shift',shift).eq('status','submitted').eq('center_id',Number(profile?.center_id))
          .order('submitted_at',{ascending:false}).order('id',{ascending:false}),current)
      }
      if(!current())return
      setSummary(sum);setRows(submittedRows||[]);setLoadedScope(scope)
    }catch(e){if(current()){setError(e?.message||String(e));setSummary(null);setRows([])}}
    finally{if(current())setLoading(false)}
  },[date,shift,center,canChooseCenter,profile?.center_id,scope])
  useEffect(()=>{load();return()=>{++seqRef.current}},[load,refresh])
  const exportExcel=()=>{
    if(!ready || !rows.length)return
    const wb=XLSX.utils.book_new()
    const data=[['เลขเคส','ศูนย์','วันที่รายงาน','กะ','ประเภทเหตุ','ที่มา Alarm','กล้อง','IP','Operator','วันเวลาส่ง'],
      ...rows.map(c=>[label(c),names[c.center_id]||c.center_id,c.report_date,shifts[c.shift],c.event_type_code||'',c.alarm_source||'',c.camera_name||'',c.camera_ip||'',c.operator_name||'',c.submitted_at||''])]
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(data),'รายงานชั่วโมงที่ 8')
    XLSX.writeFile(wb,`CCTV_REQUESTS_HOUR08_${date}_${shift}_${canChooseCenter ? (center||'ALL') : profile?.center_id}.xlsx`)
  }
  return <div className="cr-wrap">
    <div className="cr-toolbar"><div><h2>HOUR 08 · สรุปส่งงาน CCTV REQUESTS</h2><p>{shifts[shift]} · สรุปข้อมูลที่เจ้าหน้าที่ส่งแล้วจากหน้า CCTV REQUESTS</p></div></div>
    <div className="cr-panel cr-filters">{canChooseCenter&&<label className="cr-field"><span>ศูนย์</span><select value={center} onChange={e=>setCenter(Number(e.target.value))}><option value={0}>ทุกศูนย์</option>{Object.entries(names).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>}<label className="cr-field"><span>วันที่รายงาน</span><input type="date" value={date} onChange={e=>{if(e.target.value)setDate(e.target.value)}}/></label>
      <button className="cr-btn" disabled={loading} onClick={()=>setRefresh(n=>n+1)}><RefreshCw size={16}/> รีเฟรช</button>
      <button className="cr-btn" disabled={!ready||!rows.length} onClick={exportExcel}><FileSpreadsheet size={16}/> Excel</button>
    </div>
    {error&&<div className="cr-error">{error}</div>}
    {!ready&&!error&&<div className="cr-panel cr-muted">กำลังโหลดข้อมูล...</div>}
    {ready&&summary&&<>
      <div className="cr-metrics"><div><span>เคสทั้งหมด</span><strong>{summary.total??0}</strong></div><div><span>ส่งแล้ว</span><strong>{summary.submitted??0}</strong></div>
        <div><span>เคส LPR ที่ส่ง</span><strong>{summary.lpr??0}</strong></div><div><span>ใบคำร้องที่ส่ง</span><strong>{summary.requests??0}</strong></div></div>
      {canChooseCenter&&Array.isArray(summary.centers)&&<div className="cr-panel"><h3>ยอดส่งงานแยกศูนย์</h3><div className="cr-metrics">{summary.centers.map(c=><div key={c.center_id}><span>{names[c.center_id]||c.center_id}</span><strong>{c.submitted} / {c.total}</strong></div>)}</div></div>}
      {<div className="cr-panel cr-table-wrap"><h3>รายการที่ส่งแล้ว</h3><table className="cr-table"><thead><tr><th>เลขเคส</th><th>ศูนย์</th><th>ประเภท</th><th>IP</th><th>Operator</th><th>ส่งเมื่อ</th></tr></thead>
        <tbody>{rows.map(c=><tr key={c.id}><td>{label(c)}</td><td>{names[c.center_id]||c.center_id}</td><td>{c.alarm_source||'-'}</td><td>{c.camera_ip||'-'}</td><td>{c.operator_name||'-'}</td><td>{c.submitted_at?new Date(c.submitted_at).toLocaleString('th-TH',{timeZone:'Asia/Bangkok'}):'-'}</td></tr>)}
          {!rows.length&&<tr><td colSpan="6" className="cr-empty">ยังไม่มีเคสที่ส่งในวันที่และกะนี้</td></tr>}</tbody></table></div>}
    </>}
  </div>
}

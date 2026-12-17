// MONTHLY_REPAIR_AUTO_V1
import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import './RepairReviewPanel.css'

export const repairCalendarYear = year => Number(year) >= 2400 ? Number(year)-543 : Number(year)
export const isRepairAutoMonth = (year,month) => {
  const y=repairCalendarYear(year), m=Number(month)
  return Number.isInteger(y) && Number.isInteger(m) && m>=1 && m<=12 && (y>2026 || (y===2026 && m===12))
}
const bangkokToday = () => new Date(Date.now()+7*3600000).toISOString().slice(0,10)
const monthKey = (y,m) => `${repairCalendarYear(y)}-${String(m).padStart(2,'0')}`
const ended = (y,m) => monthKey(y,m)<bangkokToday().slice(0,7)
const currentOrPast = (y,m) => monthKey(y,m)<=bangkokToday().slice(0,7)
const MONTHS = ['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม']
const FIELDS4 = [
  {key:'reports',label:'จำนวนแจ้งซ่อม'}, {key:'sites',label:'จำนวน Site เข้าซ่อม'},
  {key:'withinSla',label:'ไม่เกิน SLA'}, {key:'overSla',label:'เกิน SLA'},
]
const FIELDS5 = [
  ['camera','Camera'],['switch8','Switch 8 port'],['power1224','Power supply 12–24 V'],
  ['mediaConverter','Media Converter'],['power5','Power supply 5 V'],['computer','Computer'],
  ['nvr','NVR'],['ups','UPS'],['dummyCamera','มุมกล้อง'],['fiberOptic','Fiber optic'],
  ['sfp','SFP'],['lan','สาย LAN'],['electrical','ระบบไฟฟ้า'],['serviceBox','Service Box'],['selfRecovered','ใช้งานได้เอง'],
].map(([key,label])=>({key,label}))
const CENTERS=[1,2,4,7,8,9]
const fmt=n=>Number(n).toLocaleString('th-TH')
const count = v => typeof v === 'number' && Number.isSafeInteger(v) && v>=0

export async function loadRepairReviews(year,month,centerId) {
  const id=Number(centerId)
  const {data,error}=await supabase.rpc('monthly_repair_review_get',{
    p_report_year:Number(year),p_report_month:Number(month),p_center_id:id,
  })
  if(error) throw error
  const expected=id===10?CENTERS:[id]
  if (!Array.isArray(data) || data.length!==expected.length*2) throw new Error('ข้อมูลสถิติซ่อมไม่ครบ')
  for(const cid of expected) for(const sec of [4,5]) {
    const matches=data.filter(x=>Number(x.center_id)===cid && Number(x.section_no)===sec)
    const r=matches[0], fields=sec===4?FIELDS4:FIELDS5
    if(matches.length!==1 || typeof r.confirmed!=='boolean' || typeof r.source_signature!=='string' ||
      fields.some(f=>!count(r.actual_values?.[f.key]) || !count(r.report_values?.[f.key]))) {
      throw new Error('ข้อมูลสถิติซ่อมไม่ถูกต้อง')
    }
  }
  return data
}
const sumValues=(rows,fields)=>Object.fromEntries(fields.map(f=>[f.key,rows.reduce((n,r)=>n+r.report_values[f.key],0)]))
const emptyAnnual=()=>MONTHS.map(month=>({month,reports:null,sites:null,withinSla:null,overSla:null}))

// REPAIR_REVIEW_PANEL_V2: edit panel only; keep RPC validation and paper unchanged.
function ReviewFields({record,fields,year,month,centerId,section,onSaved}) {
  const initial = () => Object.fromEntries(fields.map(f=>[f.key,String(record.report_values[f.key])]))
  const [values,setValues]=useState(initial)
  const [reason,setReason]=useState(record.reason||'')
  const [evidence,setEvidence]=useState(record.evidence_ref||'')
  const [request,setRequest]=useState(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const valid=fields.every(f=>/^\d{1,10}$/.test(values[f.key]) && Number(values[f.key])<=2147483647)
  const overrides=valid?Object.fromEntries(fields.filter(f=>Number(values[f.key])!==record.actual_values[f.key]).map(f=>[f.key,Number(values[f.key])])):{}
  const adjusted=Object.keys(overrides).length>0
  const slaAdjusted=section===4 && ('withinSla' in overrides || 'overSla' in overrides)
  const pending=Number(record.source_details?.pending_sla||0)
  const badEquipment=section===5 && (Number(record.source_details?.unmapped_equipment||0)>0 || Number(record.source_details?.missing_equipment_orders||0)>0)
  const dirty=fields.some(f=>values[f.key]!==String(record.report_values[f.key]))
  const confirmed=record.confirmed&&!dirty
  const locked=busy||request!==null
  async function save(confirm,detailsAccepted=false) {
    if(busy || !valid || (confirm && (!ended(year,month)||badEquipment))) return
    setError('')
    if(section===4 && Number(values.withinSla)+Number(values.overSla)>Number(values.reports)){setError('ยอดผล SLA มากกว่าจำนวนแจ้งซ่อม');return}
    const needsDetails=adjusted || (confirm && pending>0)
    if(needsDetails && !detailsAccepted){
      if(dirty || record.source_changed){setReason('');setEvidence('')}
      setRequest({confirm});return
    }
    if(needsDetails && reason.trim().length<5){setError('กรุณาระบุเหตุผลอย่างน้อย 5 ตัวอักษร');return}
    if(slaAdjusted && !evidence.trim()){setError('กรุณาระบุหลักฐานจริงสำหรับการแก้ไข SLA');return}
    if(confirm && !window.confirm('ยืนยันข้อมูลรายงานเดือนนี้ตามข้อเท็จจริงที่ตรวจสอบแล้วหรือไม่?'))return
    setBusy(true)
    try {
      const {error:err}=await supabase.rpc('monthly_repair_review_save',{
        p_report_year:Number(year),p_report_month:Number(month),p_center_id:Number(centerId),p_section_no:section,
        p_expected_review_id:record.review_id??null,p_source_signature:record.source_signature,
        p_overrides:overrides,p_reason:needsDetails?reason:'',p_evidence_ref:slaAdjusted?evidence:'',p_confirm:confirm,
      })
      if(err)throw err
      window.dispatchEvent(new Event('vss-monthly-repair-review-change'))
      onSaved(confirm?'ยืนยันรายงานเรียบร้อย':'บันทึกแบบร่างเรียบร้อย')
    }catch(e){setError(e.message||'บันทึกไม่สำเร็จ')}
    finally{setBusy(false)}
  }
  return <div className="rr-stack">
    <div className={`rr-status ${confirmed?'rr-status-ok':''}`}>
      <strong>{confirmed?'ยืนยันแล้ว':!ended(year,month)?'ยังไม่สิ้นเดือน · รอยืนยัน':'รอตรวจสอบและยืนยัน'}</strong>
      <small>{section===5?'รวมจำนวนเสียและค้าง/Reset':'อ้างอิงวันที่แจ้งซ่อม'}</small>
      {record.source_changed&&<p>ยอดต้นทางเปลี่ยน กรุณาตรวจสอบใหม่</p>}
      {dirty&&<p>มีการแก้ไขที่ยังไม่ได้บันทึก</p>}
      {pending>0&&<p>รอผล SLA {fmt(pending)} ใบ (ยังไม่นับเป็นผ่าน SLA)</p>}
      {badEquipment&&<p>ข้อมูลอุปกรณ์ไม่สมบูรณ์ กรุณาตรวจสอบใบงาน</p>}
    </div>
    <div className="rr-group">
      <div className="rr-group-title">{section===4?'สถิติการซ่อม':'สถิติอุปกรณ์'}<span>ยอดจากใบงานจริง</span></div>
      <div className="rr-fields">
        {fields.map(f=><label className="rr-field" key={f.key}>
          <span className="rr-field-head"><span>{f.label}</span><small>จริง {fmt(record.actual_values[f.key])}</small></span>
          <input aria-label={f.label} type="text" inputMode="numeric" value={values[f.key]} disabled={locked} onFocus={e=>e.target.select()} onChange={e=>{setError('');setValues(v=>({...v,[f.key]:e.target.value.replace(/\D/g,'').slice(0,10)}))}}/>
          {f.key==='ups'&&<small className="rr-muted">กรอกเอง (ไม่มีข้อมูลต้นทาง)</small>}
        </label>)}
      </div>
      <button type="button" className="rr-btn rr-secondary" disabled={locked} onClick={()=>{setValues(Object.fromEntries(fields.map(f=>[f.key,String(record.actual_values[f.key])])));setError('')}}>คืนยอดจริง</button>
    </div>
    <div className="rr-group rr-actions">
      <div className="rr-group-title">บันทึกข้อมูล</div>
      {request===null?<>
        <button className="rr-btn rr-primary" type="button" disabled={busy||!valid} onClick={()=>save(false)}>{busy?'กำลังบันทึก...':'บันทึกแบบร่าง'}</button>
        <button className="rr-btn rr-confirm" type="button" disabled={busy||!valid||!ended(year,month)||badEquipment} onClick={()=>save(true)}>ยืนยันข้อมูลหลังสิ้นเดือน</button>
      </>:<div className="rr-details">
        <strong>ตรวจสอบการปรับยอด</strong>
        <small>แสดงเฉพาะเมื่อปรับยอดจากใบงานจริง หรือยืนยันขณะที่ยังมีงานค้าง</small>
        <label className="rr-field"><span>รายละเอียดการปรับยอด / งานค้าง</span><textarea rows={3} value={reason} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
        {slaAdjusted&&<label className="rr-field"><span>หลักฐานอ้างอิง SLA</span><input value={evidence} disabled={busy} onChange={e=>setEvidence(e.target.value)}/><small>ต้องมีหลักฐานจริงและสิทธิ์ Admin / Supervisor</small></label>}
        <button className="rr-btn rr-primary" type="button" disabled={busy} onClick={()=>save(request.confirm,true)}>{busy?'กำลังบันทึก...':'ดำเนินการต่อ'}</button>
        <button className="rr-btn rr-secondary" type="button" disabled={busy} onClick={()=>{setRequest(null);setError('')}}>ยกเลิก</button>
      </div>}
      {error&&<p role="alert" className="rr-error">{error}</p>}
      <small className="rr-muted">บันทึกเฉพาะรายงาน ไม่แก้ไขใบงานจริง</small>
    </div>
  </div>
}
export function RepairReviewPanel({autoReview,section,year,centerId,exportAction,exportDisabled}) {
  const {byMonth,months,onSaved,reload,notice}=autoReview
  const [selected,setSelected]=useState(months[months.length-1])
  const chosen=months.includes(selected)?selected:months[months.length-1]
  const r=byMonth[chosen]?.[0]
  const cls=`section0${section}`
  return <aside className={`${cls}-panel rr-panel`}>
    <div className={`${cls}-panel-head rr-header`}><span>หัวข้อ 0{section}</span><h3>ตรวจสอบข้อมูลรายงาน</h3><p>ดึงข้อมูลจากใบงานช่างอัตโนมัติ</p></div>
    <div className={`${cls}-panel-body rr-body`}>
      <div className="rr-group">
        {section===4&&<label className="rr-field"><span>เดือนที่ต้องการตรวจสอบ</span><select value={chosen} onChange={e=>{if(window.confirm('เปลี่ยนเดือน? ข้อมูลที่ยังไม่บันทึกจะถูกยกเลิก'))setSelected(Number(e.target.value))}}>{months.map(m=><option key={m} value={m}>{MONTHS[m-1]}</option>)}</select></label>}
        <button type="button" className="rr-btn rr-secondary" onClick={()=>{if(window.confirm('โหลดข้อมูลจริงใหม่? ข้อมูลที่ยังไม่บันทึกจะถูกยกเลิก'))reload()}}>รีเฟรชข้อมูลใบงาน</button>
      </div>
      {notice&&<p role="status" className="rr-success">{notice}</p>}
      {r&&<ReviewFields key={`${chosen}:${r.review_id}:${r.source_signature}`} record={r} fields={section===4?FIELDS4:FIELDS5} year={year} month={chosen} centerId={centerId} section={section} onSaved={onSaved}/>}
      <div className="rr-group rr-export"><div className="rr-group-title">ส่งออกรายงาน</div>{autoReview.hasUnconfirmedAdjustments&&<p className="rr-muted">กรุณายืนยันค่าปรับปรุงก่อนส่งออก</p>}<button type="button" className="rr-btn rr-secondary" onClick={exportAction} disabled={exportDisabled||autoReview.hasUnconfirmedAdjustments}>บันทึกหน้า 0{section} เป็น PNG</button></div>
    </div>
  </aside>
}

// Reuses the original paper and export implementation; never writes legacy sections.
export function RepairAutoReport({editor:Editor,editorRef,section,...props}) {
  const {year,month,center,report,sctAggregate,onDataChange,canEdit}=props
  const id=Number(center?.id), m=Number(month), y=repairCalendarYear(year)
  const key=`${id}:${y}:${m}:${section}`
  const [state,setState]=useState(null)
  const [version,setVersion]=useState(0)
  const [notice,setNotice]=useState('')
  const reload=()=>setVersion(v=>v+1)
  useEffect(()=>{
    let live=true
    setState(null)
    async function run(){
      try {
        if(!id || !currentOrPast(year,month))throw new Error('ยังไม่ถึงเดือนรายงานที่เลือก')
        const months=section===5?[m]:Array.from({length:m},(_,i)=>i+1).filter(mm=>isRepairAutoMonth(year,mm))
        const batches=await Promise.all(months.map(async mm=>[mm,(await loadRepairReviews(year,mm,id)).filter(r=>Number(r.section_no)===section)]))
        const byMonth=Object.fromEntries(batches)
        let aggregate
        if(section===4){
          let rows=emptyAnnual()
          if(y===2026){
            let legacy
            if(id===10){
              if(!sctAggregate?.sections?.[4])throw new Error('ยังไม่พร้อมรวมรายงานย้อนหลัง')
              legacy=sctAggregate.sections[4].rows
            }else{
              const {data,error}=await supabase.from('monthly_report_annual_sections').select('content').eq('center_id',id).eq('report_year',Number(year)).eq('section_no',4).maybeSingle()
              if(error)throw error
              if(Number(data?.content?.year)===y)legacy=data?.content?.rows
            }
            if(Array.isArray(legacy))rows=rows.map((r,i)=>i<11?{...r,...Object.fromEntries(FIELDS4.map(f=>[f.key,count(legacy[i]?.[f.key])?legacy[i][f.key]:null]))}:r)
          }
          for(const mm of months)rows[mm-1]={...rows[mm-1],...sumValues(byMonth[mm],FIELDS4)}
          aggregate={sections:{4:{rows,saved:true}}}
        }else{
          const sums=sumValues(byMonth[m],FIELDS5)
          aggregate={sections:{5:{items:FIELDS5.map(f=>({...f,count:sums[f.key]})),saved:true}}}
        }
        if(live)setState({key,version,months,byMonth,aggregate,error:''})
      }catch(e){if(live)setState({key,version,error:e.message||'โหลดสถิติซ่อมไม่สำเร็จ'})}
    }
    run()
    return()=>{live=false}
  },[key,version,sctAggregate,report?.id])
  const ready=state?.key===key&&state?.version===version
  if(!ready)return <div role="status" style={{padding:20}}>กำลังโหลดสถิติจากใบงานช่าง...</div>
  if(state.error)return <div role="alert" style={{padding:20}}>{state.error} <button type="button" onClick={reload}>ลองใหม่</button></div>
  const hasUnconfirmedAdjustments=Object.values(state.byMonth).flat().some(r=>!r.confirmed && Object.keys(r.overrides||{}).length>0)
  const autoReview={...state,hasUnconfirmedAdjustments,visibleCount:m,notice,reload,onSaved:message=>{setNotice(message);reload();onDataChange?.()}}
  return <Editor {...props} key={`${key}:${version}`} ref={editorRef} canEdit={canEdit&&id!==10} sctAggregate={state.aggregate} autoReview={autoReview}/>
}

import { useEffect, useMemo, useRef, useState } from 'react'
import html2canvas from 'html2canvas'
import { ArrowLeft, ClipboardCheck, Save, Copy, Download, Sunrise, Sun, Moon, Plus, Trash2, ImagePlus } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import './DailyChecklist.css'

const SHIFTS = [{id:'morning',name:'กะเช้า',Icon:Sunrise},{id:'afternoon',name:'กะบ่าย',Icon:Sun},{id:'night',name:'กะดึก',Icon:Moon}]
const IDS = [1,2,4,7,8,9,10] // DAILY_CHECKLIST_CENTER10_ROW_ALIGN_V1
const BUCKET = 'daily-checklist-images'
const PREVIEW_SIZE = {single:{width:1920,height:1080},all:{width:1680,height:1360}} // DAILY_CHECKLIST_COMBINED_PROPORTION_V1
const today = () => new Date(Date.now()+7*3600000).toISOString().slice(0,10)
const addDay = (date,n=1) => { const d = new Date(date+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+n); return d.toISOString().slice(0,10) }
const dateLabel = date => date ? new Intl.DateTimeFormat('th-TH',{dateStyle:'long',timeZone:'Asia/Bangkok'}).format(new Date(date+'T12:00:00+07:00')) : '—'
const timeLabel = value => value ? new Intl.DateTimeFormat('th-TH',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Bangkok'}).format(new Date(value)) : '—'
const labels = {normal:'ปกติ',issue:'พบปัญหา',pending:'ยังไม่ตรวจ'}
// DAILY_CHECKLIST_SEPARATE_CENTER10_TEMPLATES_V1
const templateScope = center => Number(center)===10?10:0
const templateFor = (versions,date,shift,center=0) => versions.filter(v=>Number(v.template_scope)===templateScope(center) && v.shift_code===shift && v.effective_date<=date).sort((a,b)=>b.effective_date.localeCompare(a.effective_date))[0]
const emptyReport = (versions,date,shift,center=0) => ({shift_code:shift,items:(templateFor(versions,date,shift,center)?.items || []).map(i=>({...i,result:'pending',remark:''})),remark:'',image_paths:[],revision:0})
// DAILY_CHECKLIST_SYNC_TODAY_TEMPLATE_V1
const templateDiff = (report,template) => {
  if(!report?.revision||!template?.items?.length)return null
  const old=report.items||[], next=template.items
  const same=(a,b)=>a?.id===b?.id&&a?.title===b?.title
  if(old.length===next.length&&next.every((x,i)=>same(x,old[i])))return null
  return {reset:next.filter(x=>!old.some(y=>same(x,y))).length,removed:old.filter(x=>!next.some(y=>y.id===x.id)).length}
}
const counts = r => { const items=r?.items||[]; const normal=items.filter(i=>i.result==='normal').length, issue=items.filter(i=>i.result==='issue').length; return {total:items.length,normal,issue,checked:normal+issue,pending:items.length-normal-issue,photos:r?.image_paths?.length||0} }
const stateOf = (r,date) => !r?.revision ? (date===today()?'waiting':'missing') : counts(r).total>0 && counts(r).pending===0?'complete':'partial'
const stateLabels = {waiting:'ยังไม่บันทึกวันนี้',missing:'ขาดส่ง',complete:'ตรวจครบ',partial:'ตรวจไม่ครบ'}
const errText = e => e?.message || String(e)
async function allRows(makeQuery) {
  const out=[]
  for(let start=0;;start+=500){const {data,error}=await makeQuery().range(start,start+499);if(error)throw error;out.push(...(data||[]));if(!data||data.length<500)return out}
}
async function optimize(file) {
  if(!file.type.startsWith('image/')) throw new Error('กรุณาเลือกไฟล์ภาพ')
  const bitmap=await createImageBitmap(file)
  try {
    const k=Math.min(1,1600/Math.max(bitmap.width,bitmap.height)), c=document.createElement('canvas')
    c.width=Math.max(1,Math.round(bitmap.width*k)); c.height=Math.max(1,Math.round(bitmap.height*k))
    const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bitmap,0,0,c.width,c.height)
    const blob=await new Promise(resolve=>c.toBlob(resolve,'image/webp',.82))
    if(!blob||blob.size>2097152||!['image/webp','image/jpeg','image/png'].includes(blob.type)) throw new Error('ไม่สามารถบีบอัดภาพได้')
    if(blob.type==='image/png') {const jpg=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',.8));if(!jpg||jpg.size>2097152)throw new Error('ภาพมีขนาดใหญ่เกินไป');return jpg}
    return blob
  } finally {bitmap.close()}
}
function blobUrl(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob)})}
function usePhotos(paths) {
  const key=JSON.stringify([...new Set(paths)])
  const [state,setState]=useState({key:'',urls:{},error:''})
  useEffect(()=>{let live=true;const list=JSON.parse(key);setState({key:'',urls:{},error:''});Promise.all(list.map(async path=>{const {data,error}=await supabase.storage.from(BUCKET).download(path);if(error)throw error;return [path,await blobUrl(data)]})).then(entries=>{if(live)setState({key,urls:Object.fromEntries(entries),error:''})}).catch(e=>{if(live)setState({key,urls:{},error:errText(e)})});return()=>{live=false}},[key])
  return {...state,ready:state.key===key&&!state.error}
}

function Photos({paths,urls}) {
  return <div className={'dc-photo-grid count-'+paths.length}>{paths.length?paths.map((p,i)=><div key={p} className="dc-photo">{urls[p]?<img src={urls[p]} alt={'ภาพประกอบ '+(i+1)}/>:<span>ภาพที่ {i+1} · กำลังโหลด</span>}</div>):<div className="dc-no-photo">ไม่มีภาพประกอบ</div>}</div>
}
function Metrics({list}) {
  const c=list.map(counts).reduce((a,b)=>Object.fromEntries(Object.keys(a).map(k=>[k,a[k]+b[k]])),{total:0,normal:0,issue:0,checked:0,pending:0,photos:0})
  return <div className="dc-metrics">{[['ตรวจแล้ว',`${c.checked}/${c.total}`,''],['ปกติ',c.normal,'normal'],['พบปัญหา',c.issue,'issue'],['แนบภาพ',`${c.photos}/${list.length*4}`,'']].map(([t,n,cls])=><div key={t} className={cls}><span>{t}</span><strong>{n}</strong></div>)}</div>
}
function ResultList({report}) {
  return <div className="dc-results">{report.items.map((item,i)=><div className="dc-result" key={item.id}><span className="dc-num">{i+1}</span><div><span>{item.title}</span>{item.remark&&<small className={item.result==='issue'?'dc-issue-reason':undefined}>{item.remark}</small>}</div><b className={item.result}>{labels[item.result]||labels.pending}</b></div>)}</div>
}
// DAILY_CHECKLIST_THREE_COLUMN_PREVIEW_V1
function CombinedMetrics({list}) {
  const total=list.reduce((a,r)=>{const c=counts(r);return {total:a.total+c.total,checked:a.checked+c.checked,normal:a.normal+c.normal,issue:a.issue+c.issue}}, {total:0,checked:0,normal:0,issue:0})
  return <div className="dc-combined-metrics">{[['หัวข้อทั้งหมด',total.total,'total'],['ตรวจแล้ว',total.checked,'checked'],['ปกติ',total.normal,'normal'],['พบปัญหา',total.issue,'issue']].map(([label,value,kind])=><div key={kind} className={'dc-combined-kpi '+kind}><strong>{value}</strong><span>{label}</span></div>)}</div>
}
function CombinedColumns({list,date,urls}) {
  return <div className="dc-combined-columns">{SHIFTS.map((s,index)=>{
    const report=list.find(x=>x.shift_code===s.id)||emptyReport([],date,s.id), c=counts(report), paths=(report.image_paths||[]).slice(0,4)
    const complete=c.total>0&&c.pending===0
    const status=!c.total?'ไม่มีหัวข้อ':complete?'ตรวจครบแล้ว':!report.revision&&!c.checked?stateLabels[stateOf(report,date)]:`ขาด ${c.pending} หัวข้อ`
    return <section key={s.id} className={'dc-combined-column '+s.id}>
      <div className="dc-combined-shift-head"><s.Icon size={36}/><div><span>SHIFT 0{index+1}</span><h2>{s.name}</h2></div><strong>{c.checked}/{c.total}</strong></div>
      <div className="dc-combined-results">{report.items.map((item,i)=>{
        const result=['normal','issue'].includes(item.result)?item.result:'pending'
        return <div key={item.id} className="dc-combined-result"><span className="dc-combined-num">{i+1}.</span><div className="dc-combined-title"><span>{item.title}</span>{item.remark&&<small className={item.result==='issue'?'dc-issue-reason':undefined}>{item.remark}</small>}</div><span className={'dc-combined-result-status '+result}><i aria-hidden="true">{result==='normal'?'✓':result==='issue'?'!':'–'}</i><span>{labels[result]}</span></span></div>
      })}{!c.total&&<div className="dc-combined-empty">ไม่พบหัวข้อสำหรับวันที่เลือก</div>}</div>
      {report.remark&&<div className="dc-combined-note"><b>หมายเหตุ: </b>{report.remark}</div>}
      <div className="dc-combined-photo-area"><div className="dc-combined-photo-head"><b>ภาพประกอบ</b><span>{paths.length}/4 ภาพ</span></div><div className="dc-combined-photos">{Array.from({length:4},(_,i)=>{const path=paths[i];return <div className="dc-combined-photo" key={i}>{path&&urls[path]?<img src={urls[path]} alt={'ภาพประกอบ '+(i+1)}/>:<div><ImagePlus size={25}/><span>{path?'กำลังโหลด':'ยังไม่แนบภาพ'} {i+1}</span></div>}</div>})}</div></div>
      <StaffCheck report={report}/>
      <div className={'dc-combined-shift-status '+(complete?'normal':'pending')}>{status}</div>
      <div className="dc-combined-inspector">ผู้บันทึก: {report.inspector_name||'—'} <span>{timeLabel(report.saved_at)}</span></div>
    </section>
  })}</div>
}
function CombinedSummary({list,date}) {
  const totals=list.map(counts), total=totals.reduce((a,c)=>a+c.total,0), checked=totals.reduce((a,c)=>a+c.checked,0), done=totals.filter(c=>c.total>0&&c.pending===0).length
  const missing=SHIFTS.map(s=>{const r=list.find(x=>x.shift_code===s.id),c=counts(r);return !r||!c.total?`${s.name}: ไม่มีหัวข้อ`:c.pending?`${s.name}: ขาด ${c.pending} หัวข้อ`:null}).filter(Boolean)
  const percent=total?Math.min(100,checked/total*100):0
  return <div className="dc-combined-summary"><div className="dc-combined-summary-line"><div><b>สรุปความครบถ้วนประจำวัน</b><p>ตรวจครบ {done} จาก 3 กะ{missing.length?' | '+missing.join(' · '):' | ตรวจครบทุกหัวข้อ'}</p></div><strong className={done===3?'normal':'pending'}>{checked}/{total}</strong></div><div className="dc-combined-progress"><div style={{width:percent+'%'}}/></div></div>
}

// DAILY_CHECKLIST_STAFF_STATUS_V1
const STAFF_TITLE = 'เจ้าหน้าที่ประจำกะ'
const staffStatus = report => ['normal','issue'].includes(report?.staff_status) ? report.staff_status : 'pending'
function StaffCheck({report}) {
  const result=staffStatus(report)
  return <div className="dc-staff-check"><span className="dc-staff-title">{STAFF_TITLE}</span><span className={'dc-staff-status '+result}><i aria-hidden="true">{result==='normal'?'✓':result==='issue'?'!':'–'}</i>{labels[result]}</span></div>
}


// DAILY_CHECKLIST_SINGLE_FINAL_V1
function SingleReport({report,shift,urls}) {
  const s=SHIFTS.find(x=>x.id===shift)||SHIFTS[0]
  const c=counts(report), paths=(report.image_paths||[]).slice(0,4)
  return <div className={'dc-final-layout '+s.id}>
    <section className="dc-final-checklist">
      <div className="dc-final-head"><s.Icon size={34}/><div><span>SHIFT 0{SHIFTS.indexOf(s)+1}</span><h2>{s.name} · ผลการตรวจสอบ</h2></div><strong>{c.checked}/{c.total}</strong></div>
      <div className="dc-final-table-head"><span>ลำดับ</span><span>รายการตรวจสอบ</span><span>ผลตรวจ</span></div>
      <div className="dc-final-results">{(report.items||[]).map((item,i)=>{
        const result=['normal','issue'].includes(item.result)?item.result:'pending'
        return <div className="dc-final-row" key={item.id}><span className="dc-final-num">{i+1}.</span><div className="dc-final-text"><span>{item.title}</span>{item.remark&&<small className={item.result==='issue'?'dc-issue-reason':undefined}>{item.remark}</small>}</div><span className={'dc-final-status '+result}><i aria-hidden="true">{result==='normal'?'✓':result==='issue'?'!':'–'}</i>{labels[result]}</span></div>
      })}{!c.total&&<div className="dc-final-empty">ไม่พบหัวข้อสำหรับวันที่เลือก</div>}</div>
      {report.remark&&<div className="dc-final-note"><b>หมายเหตุ / ปัญหาที่พบ</b><div>{report.remark}</div></div>}
    </section>
    <section className="dc-final-evidence">
      <div className="dc-final-head"><ImagePlus size={34}/><div><span>PHOTO EVIDENCE</span><h2>ภาพประกอบการตรวจสอบ</h2></div><strong>{paths.length}/4</strong></div>
      <div className="dc-final-photos">{Array.from({length:4},(_,i)=>{const path=paths[i];return <div className="dc-final-photo" key={i}>{path&&urls[path]?<img src={urls[path]} alt={'ภาพประกอบ '+(i+1)}/>:<div className="dc-final-placeholder"><ImagePlus size={40}/><span>ภาพที่ {i+1}</span><small>{path?'กำลังโหลด':'ยังไม่แนบภาพ'}</small></div>}</div>})}</div>
      <StaffCheck report={report}/>
    </section>
  </div>
}
function SingleReportSummary({report}) {
  const c=counts(report), pct=c.total?Math.round(c.checked/c.total*100):0
  return <div className="dc-final-summary"><div className="dc-final-summary-line"><div><b>สรุปความครบถ้วนของการตรวจสอบ</b><p>{!c.total?'ไม่มีหัวข้อตรวจสอบ':c.pending?`ยังไม่ตรวจ ${c.pending} หัวข้อ`:'ตรวจครบทุกหัวข้อ'}{` · พบปัญหา ${c.issue} รายการ`}</p></div><strong className={c.total&&!c.pending?'normal':'pending'}>{pct}%</strong></div><div className="dc-final-progress"><div style={{width:pct+'%'}}/></div></div>
}

function Preview({reports,shift,mode,center,date,urls,paperRef}) {
  const selected=mode==='all'?reports:reports.filter(r=>r.shift_code===shift)
  const holder=useRef(null), inner=useRef(null)
  const [scale,setScale]=useState(1),[fit,setFit]=useState(1)
  // DAILY_CHECKLIST_COMBINED_AUTO_HEIGHT_V1
  const native=mode==='all'?PREVIEW_SIZE.all:PREVIEW_SIZE.single
  const [combinedHeight,setCombinedHeight]=useState(PREVIEW_SIZE.all.height)
  const displayHeight=mode==='all'?combinedHeight:native.height
  useEffect(()=>{
    if(mode!=='all'||!paperRef.current)return
    const el=paperRef.current
    let live=true
    const measure=()=>{if(live)setCombinedHeight(el.offsetHeight)}
    measure()
    const ro=new ResizeObserver(measure);ro.observe(el)
    document.fonts?.ready.then(measure)
    return()=>{live=false;ro.disconnect()}
  },[mode,paperRef])
  // Fixed native dimensions, responsive display only. Capture unscaled clone.
  useEffect(()=>{if(!holder.current)return;const resize=()=>setScale(Math.min(1,holder.current.clientWidth/native.width));resize();const ro=new ResizeObserver(resize);ro.observe(holder.current);return()=>ro.disconnect()},[native.width])
  useEffect(()=>{if(mode==='all')return;const el=inner.current;if(!el)return;let live=true;const recalc=()=>{if(!live)return;const available=el.parentElement.clientHeight;const needed=el.scrollHeight;setFit(Math.min(1,available/Math.max(1,needed)))};recalc();document.fonts?.ready.then(recalc);const ro=new ResizeObserver(recalc);ro.observe(el);return()=>{live=false;ro.disconnect()}},[reports,shift,mode])
  const r=selected[0]||emptyReport([],date,shift)
  return <div ref={holder} className={'dc-preview-holder '+(mode==='all'?'all':'single')} style={{height:displayHeight*scale}}><div style={{width:native.width,height:displayHeight,transform:`scale(${scale})`,transformOrigin:'top left'}}><div ref={paperRef} className={'dc-paper '+(mode==='all'?'all':'single')} style={{width:native.width,height:mode==='all'?'auto':native.height}}>
    <header><span>DAILY SUPERVISOR CHECKLIST</span><h1>{mode==='all'?'สรุปการตรวจสอบการปฏิบัติงานประจำวัน':'รายงานตรวจสอบการปฏิบัติงานประจำวัน'}</h1><p>{center}　|　{dateLabel(date)}　|　{mode==='all'?'รวม 3 กะ':SHIFTS.find(s=>s.id===shift)?.name}</p></header>
    {mode==='all'?<CombinedMetrics list={selected}/>:<Metrics list={selected}/>}
    <div className="dc-paper-body">
      <div ref={inner} className="dc-fit-content" style={{transform:mode==='all'?'none':`scale(${fit})`,transformOrigin:'top center'}}>
      {mode==='single'?<SingleReport report={r} shift={shift} urls={urls}/>:<CombinedColumns list={selected} date={date} urls={urls}/>}
      </div>
    </div>
    {mode==='all'?<CombinedSummary list={selected} date={date}/>:<SingleReportSummary report={r}/>}
    <footer><span>{mode==='single'?`ผู้บันทึก: ${r.inspector_name||'—'}`:'สรุปผลจากข้อมูลของทั้ง 3 กะ'}</span><span>{mode==='single'?`บันทึก: ${timeLabel(r.saved_at)}`:`บันทึกล่าสุด: ${timeLabel(selected.map(x=>x.saved_at||'').sort().at(-1))}`}</span></footer>
  </div></div></div>
}

function ChecklistSettings({versions,reload,admin}) {
  const [scope,setScope]=useState(admin?0:10),[shift,setShift]=useState('morning'),[items,setItems]=useState([]),[busy,setBusy]=useState(false),[msg,setMsg]=useState(''),[changed,setChanged]=useState(false)
  const activeScope=admin?scope:10
  const current=templateFor(versions,today(),shift,activeScope)
  useEffect(()=>{setItems((current?.items||[]).map(x=>({...x})));setChanged(false)},[current,shift,activeScope])
  const edit=fn=>{setItems(fn);setChanged(true);setMsg('')}
  const move=(i,d)=>edit(old=>{const next=[...old];[next[i],next[i+d]]=[next[i+d],next[i]];return next})
  const switchTo=fn=>{if(changed&&!window.confirm('มีหัวข้อที่ยังไม่บันทึก ต้องการเปลี่ยนรายการหรือไม่?'))return;setMsg('');fn()}
  const save=async()=>{setBusy(true);setMsg('');try{const {data,error}=await supabase.rpc('dc_save_template_scoped',{p_scope:activeScope,p_shift:shift,p_items:items.map(x=>({id:x.id,title:x.title.trim()}))});if(error)throw error;await reload();setChanged(false);setMsg('บันทึกหัวข้อแล้ว มีผลทันทีตั้งแต่ '+dateLabel(data))}catch(e){setMsg(errText(e))}finally{setBusy(false)}}
  return <section className="dc-panel"><h2>จัดการหัวข้อเช็คลิส · {admin?'Admin':'ศปก.ตร.สน.'}</h2>
    {admin?<div className="dc-toolbar"><label>ชุดหัวข้อ<select disabled={busy} value={activeScope} onChange={e=>{const v=Number(e.target.value);switchTo(()=>setScope(v))}}><option value={0}>ชุดกลาง · สภ. ทั้ง 6 ศูนย์</option><option value={10}>ชุดเฉพาะ · ศปก.ตร.สน.</option></select></label></div>:null}
    <p><b>{activeScope===10?'ชุดเฉพาะ ศปก.ตร.สน.':'ชุดกลาง สภ. ทั้ง 6 ศูนย์'}</b> · การแก้ไขมีผลเฉพาะชุดนี้ สำหรับรายงานวันนี้และวันถัดไป · รายงานวันนี้ที่บันทึกแล้วสามารถกดอัปเดตหัวข้อในหน้าตรวจงานได้ ส่วนประวัติวันก่อนยังคงหัวข้อเดิม</p>
    <div className="dc-tabs">{SHIFTS.map(s=><button disabled={busy} key={s.id} className={shift===s.id?'active':''} onClick={()=>{if(s.id!==shift)switchTo(()=>setShift(s.id))}}>{s.name}</button>)}</div>
    {!current&&<p className="dc-error">ไม่พบชุดหัวข้อสำหรับวันที่ปัจจุบัน กรุณาตรวจสอบ SQL ก่อนใช้งาน</p>}
    <div className="dc-settings-list">{items.map((x,i)=><div key={x.id}><span>{i+1}</span><input disabled={busy} maxLength={160} value={x.title} onChange={e=>edit(old=>old.map(y=>y.id===x.id?{...y,title:e.target.value}:y))}/><button disabled={busy||i===0} onClick={()=>move(i,-1)}>↑</button><button disabled={busy||i===items.length-1} onClick={()=>move(i,1)}>↓</button><button disabled={busy||items.length<=1} onClick={()=>edit(old=>old.filter(y=>y.id!==x.id))}><Trash2 size={16}/></button></div>)}</div>
    <div className="dc-toolbar"><button disabled={busy||!current||items.length>=40} onClick={()=>edit(old=>[...old,{id:crypto.randomUUID(),title:''}])}><Plus size={16}/> เพิ่มหัวข้อ</button><button className="primary" disabled={busy||!current||!changed||!items.length||items.some(x=>!x.title.trim())} onClick={save}><Save size={16}/> บันทึกหัวข้อ</button></div>{msg&&<p role="status">{msg}</p>}</section>
}

function Dashboard({centers,versions,open}) {
  const start=versions.map(v=>v.effective_date).sort()[0]||today()
  const [from,setFrom]=useState(today),[to,setTo]=useState(today),[center,setCenter]=useState('all'),[shift,setShift]=useState('all'),[status,setStatus]=useState('all'),[rows,setRows]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[page,setPage]=useState(0)
  const valid=from&&to&&from>=start&&from<=to&&to<=today()&&(new Date(to)-new Date(from))/86400000<=365
  useEffect(()=>{let live=true;setRows([]);setPage(0);setError('');if(!valid){setBusy(false);return}setBusy(true);allRows(()=>supabase.from('daily_checklist_reports').select('center_id,report_date,shift_code,items,revision').gte('report_date',from).lte('report_date',to).in('center_id',centers.map(c=>c.id)).order('report_date').order('center_id').order('shift_code')).then(r=>{if(live)setRows(r)}).catch(e=>{if(live)setError(errText(e))}).finally(()=>{if(live)setBusy(false)});return()=>{live=false}},[from,to,centers,valid])
  const expected=useMemo(()=>{if(!valid||busy||error)return [];const map=new Map(rows.map(r=>[`${r.center_id}/${r.report_date}/${r.shift_code}`,r])),out=[];for(let d=from;d<=to;d=addDay(d)){for(const c of centers){if(center!=='all'&&String(c.id)!==center)continue;for(const s of SHIFTS){if(shift!=='all'&&s.id!==shift)continue;const t=templateFor(versions,d,s.id,c.id);const existing=map.get(`${c.id}/${d}/${s.id}`);if(!t&&!existing)continue;const r=existing||emptyReport(versions,d,s.id,c.id);out.push({d,c,s,r,state:stateOf(r,d),count:counts(r)})}}}return out.reverse()},[valid,busy,error,rows,from,to,centers,center,shift,versions])
  const filtered=expected.filter(x=>status==='all'||(status==='issue'?x.count.issue>0:x.state===status))
  useEffect(()=>setPage(0),[center,shift,status])
  return <section className="dc-panel"><h2>สรุป / ประวัติการตรวจงาน</h2><div className="dc-toolbar"><label>ตั้งแต่<input type="date" min={start} max={today()} value={from} onChange={e=>setFrom(e.target.value)}/></label><label>ถึง<input type="date" min={start} max={today()} value={to} onChange={e=>setTo(e.target.value)}/></label><label>ศูนย์<select value={center} onChange={e=>setCenter(e.target.value)}><option value="all">ทุกศูนย์ตามสิทธิ์</option>{centers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>กะ<select value={shift} onChange={e=>setShift(e.target.value)}><option value="all">ทุกกะ</option>{SHIFTS.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>สถานะ<select value={status} onChange={e=>setStatus(e.target.value)}><option value="all">ทุกสถานะ</option>{Object.entries(stateLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}<option value="issue">พบปัญหา</option></select></label></div><div className="dc-toolbar">{[['วันนี้',today(),today()],['เดือนนี้',today().slice(0,7)+'-01',today()],['ปีนี้',today().slice(0,4)+'-01-01',today()]].map(([label,a,b])=><button key={label} onClick={()=>{setFrom(a<start?start:a);setTo(b)}}>{label}</button>)}</div>{!valid?<p>เลือกช่วงวันที่ตั้งแต่ {dateLabel(start)} ถึงวันนี้ ไม่เกิน 366 วัน</p>:busy?<p>กำลังโหลด...</p>:error?<p className="dc-error">{error}</p>:<><div className="dc-dashboard-kpis">{[['ต้องตรวจ',expected.length],...Object.entries(stateLabels).map(([k,v])=>[v,expected.filter(x=>x.state===k).length])].map(([k,v])=><div key={k}><span>{k}</span><strong>{v}</strong></div>)}</div><p>พบ {filtered.length} กะ · กะที่ยังไม่บันทึกวันนี้ยังไม่ถือว่าขาดส่ง</p><div className="dc-history"><table><thead><tr>{['วันที่','ศูนย์','กะ','สถานะ','ตรวจแล้ว','หัวข้อที่ขาด / พบปัญหา',''].map((h,i)=><th key={i}>{h}</th>)}</tr></thead><tbody>{filtered.slice(page*20,page*20+20).map(x=><tr key={`${x.c.id}/${x.d}/${x.s.id}`}><td>{dateLabel(x.d)}</td><td>{x.c.name}</td><td>{x.s.name}</td><td>{stateLabels[x.state]}</td><td>{x.count.checked}/{x.count.total}</td><td>{x.r.items.filter(i=>i.result!=='normal').map(i=><div key={i.id} className={i.result}>{i.title}{i.result==='issue'?' — '+i.remark:' — ยังไม่ตรวจ'}</div>)}</td><td><button onClick={()=>open(x.c.id,x.d,x.s.id)}>เปิด</button></td></tr>)}</tbody></table></div><div className="dc-toolbar"><button disabled={page===0} onClick={()=>setPage(p=>p-1)}>ก่อนหน้า</button><span>{page+1} / {Math.max(1,Math.ceil(filtered.length/20))}</span><button disabled={(page+1)*20>=filtered.length} onClick={()=>setPage(p=>p+1)}>ถัดไป</button></div></>}</section>
}

export default function DailyChecklist({profile,onBack}) {
  const admin=profile?.role==='admin', sup=profile?.role==='supervisor', own=profile?.role==='center'&&IDS.includes(Number(profile?.center_id)), allowed=profile?.active===true&&(admin||sup||own), canWrite=allowed&&(admin||own)
  const [centers,setCenters]=useState([]),[versions,setVersions]=useState([]),[initBusy,setInitBusy]=useState(true),[initError,setInitError]=useState('')
  const [centerId,setCenterId]=useState(own?String(profile.center_id):''),[date,setDate]=useState(today),[shift,setShift]=useState('morning'),[tab,setTab]=useState('daily'),[mode,setMode]=useState('single')
  const [saved,setSaved]=useState([]),[pendingDraft,setDraft]=useState(null),[loadedKey,setLoadedKey]=useState(''),[loading,setLoading]=useState(false),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[refresh,setRefresh]=useState(0)
  const photoInputRef=useRef(null), uploadLock=useRef(false)
  const [dragOver,setDragOver]=useState(false),[photoUploading,setPhotoUploading]=useState(false)
  const paperRef=useRef(null), key=`${centerId}/${date}`, start=versions.map(v=>v.effective_date).sort()[0]||today()
  const reload=async()=>{const v=await allRows(()=>supabase.from('daily_checklist_templates').select('*').order('effective_date').order('shift_code'));setVersions(v)}
  useEffect(()=>{if(!allowed){setInitBusy(false);return}let live=true;setInitBusy(true);setInitError('');Promise.all([supabase.from('centers').select('id,name,active').in('id',own?[Number(profile.center_id)]:IDS).eq('active',true).order('name'),allRows(()=>supabase.from('daily_checklist_templates').select('*').order('effective_date').order('shift_code'))]).then(([c,v])=>{if(c.error)throw c.error;if(!c.data?.length||!v.length)throw new Error('ไม่พบศูนย์หรือหัวข้อเช็คลิส กรุณาตรวจสอบ SQL/RLS');if(v.some(row=>row.template_scope==null))throw new Error('กรุณาติดตั้ง DAILY_CHECKLIST_SEPARATE_CENTER10_TEMPLATES.sql ก่อนใช้งาน');if(!live)return;setCenters(c.data.map(row=>Number(row.id)===10?{...row,name:'ศปก.ตร.สน.'}:row));setVersions(v);setCenterId(old=>c.data.some(x=>String(x.id)===old)?old:String(c.data[0].id))}).catch(e=>{if(live)setInitError(errText(e))}).finally(()=>{if(live)setInitBusy(false)});return()=>{live=false}},[allowed,own,profile?.center_id,profile?.id])
  useEffect(()=>{if(!allowed||!centerId||!versions.length)return;let live=true;setLoading(true);setLoadedKey('');setSaved([]);setDraft(null);setDirty(false);setError('');setNotice('');supabase.from('daily_checklist_reports').select('*').eq('center_id',Number(centerId)).eq('report_date',date).then(({data,error})=>{if(error)throw error;if(live){setSaved(data||[]);setLoadedKey(key)}}).catch(e=>{if(live)setError(errText(e))}).finally(()=>{if(live)setLoading(false)});return()=>{live=false}},[allowed,centerId,date,versions,refresh,key])
  const reports=useMemo(()=>SHIFTS.map(s=>saved.find(r=>r.shift_code===s.id)||emptyReport(versions,date,s.id,centerId)),[saved,versions,date,centerId])
  // DAILY_CHECKLIST_ALWAYS_EDITOR_V1
  const baseActive=reports.find(r=>r.shift_code===shift)
  const latestTemplate=templateFor(versions,date,shift,centerId)
  const syncDiff=date===today()?templateDiff(baseActive,latestTemplate):null
  const ready=loadedKey===key&&!loading&&!initBusy&&baseActive?.items?.length>0
  const editing=Boolean(canWrite&&tab==='daily'&&ready)
  const draft=editing?(pendingDraft||baseActive):null
  const displayed=useMemo(()=>reports.map(r=>draft&&r.shift_code===shift?draft:r),[reports,draft,shift])
  const active=displayed.find(r=>r.shift_code===shift), selected=mode==='all'?displayed:[active], centerName=centers.find(c=>String(c.id)===centerId)?.name||'—'
  const paths=[...selected.flatMap(r=>r.image_paths||[]),...(editing?active.image_paths||[]:[])], photos=usePhotos(paths)
  const canExport=ready&&!dirty&&!busy&&photos.ready&&selected.every(r=>r.revision>0)
  const guard=fn=>{if(busy)return;if(dirty&&!window.confirm('มีข้อมูลที่ยังไม่บันทึก ต้องการออกโดยไม่บันทึกหรือไม่?'))return;setDraft(null);setDirty(false);setError('');setNotice('');fn()}
  useEffect(()=>{const handler=e=>{if(dirty){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',handler);return()=>window.removeEventListener('beforeunload',handler)},[dirty])
  const changeDraft=fn=>{if(!editing||!draft)return;setDraft(old=>fn(old||draft));setDirty(true);setNotice('')}
  const save=async()=>{if(!canWrite||!draft||!ready||busy)return;setError('');setNotice('');if(draft.items.some(i=>i.result==='issue'&&!i.remark.trim())){setError('กรุณาระบุรายละเอียดทุกหัวข้อที่พบปัญหา');return}setBusy(true);try{const {data,error}=await supabase.rpc('dc_save_report_staff',{p_center:Number(centerId),p_date:date,p_shift:shift,p_results:draft.items.map(i=>({id:i.id,result:i.result,remark:i.remark||''})),p_remark:draft.remark||'',p_images:draft.image_paths||[],p_revision:draft.revision||0,p_staff_status:staffStatus(draft)});if(error)throw error;const r=Array.isArray(data)?data[0]:data;if(!r?.revision)throw new Error('ไม่พบผลการบันทึก');setSaved(old=>[...old.filter(x=>x.shift_code!==shift),r]);setDraft(null);setDirty(false);setNotice('บันทึกผลสำเร็จ')}catch(e){setError(errText(e))}finally{setBusy(false)}}
  const syncTemplate=async()=>{
    if(!editing||!ready||!syncDiff||!baseActive?.revision||dirty||busy||date!==today())return
    if(!window.confirm(`อัปเดตหัวข้อของกะนี้เป็นชุดล่าสุดและบันทึกทันที?\nข้อใหม่หรือเปลี่ยนข้อความ ${syncDiff.reset} ข้อ จะกลับเป็นยังไม่ตรวจ\nข้อที่ถูกลบ ${syncDiff.removed} ข้อ จะออกจากรายงานนี้\nผลตรวจของข้อที่ตรงกัน ภาพประกอบ สถานะเจ้าหน้าที่ และหมายเหตุภาพรวมจะคงเดิม`))return
    setBusy(true);setError('');setNotice('')
    try{
      const {data,error}=await supabase.rpc('dc_sync_today_template',{p_center:Number(centerId),p_date:date,p_shift:shift,p_revision:baseActive.revision,p_expected_items:latestTemplate.items})
      if(error)throw error
      const r=Array.isArray(data)?data[0]:data
      if(!r?.revision)throw new Error('ไม่พบผลการอัปเดตหัวข้อ')
      setSaved(old=>[...old.filter(x=>x.shift_code!==shift),r]);setDraft(null);setDirty(false)
      setNotice('อัปเดตหัวข้อแล้ว กรุณาตรวจข้อใหม่หรือข้อที่เปลี่ยนข้อความอีกครั้ง')
    }catch(e){setError(errText(e))}finally{setBusy(false)}
  }
  // DAILY_CHECKLIST_IMAGE_DROPZONE_V1 — common upload path for picker, paste and drop
  const uploadFiles=async incoming=>{
    if(!canWrite||!editing||!draft||!ready||busy||uploadLock.current)return
    const files=Array.from(incoming||[])
    if(!files.length)return
    if(files.some(file=>!file.type.startsWith('image/'))){setError('กรุณาเลือกเฉพาะไฟล์ภาพ');return}
    if(files.length+draft.image_paths.length>4){setError(`แนบได้สูงสุด 4 ภาพต่อกะ (เหลือ ${4-draft.image_paths.length} ภาพ)`);return}
    uploadLock.current=true
    setPhotoUploading(true);setBusy(true);setError('');setDragOver(false)
    try{
      for(const file of files){
        const blob=await optimize(file),path=`${centerId}/${date}/${shift}/${crypto.randomUUID()}.${blob.type==='image/webp'?'webp':'jpg'}`
        const {error}=await supabase.storage.from(BUCKET).upload(path,blob,{contentType:blob.type,upsert:false})
        if(error)throw error
        changeDraft(old=>({...old,image_paths:[...old.image_paths,path]}))
      }
    }catch(e){setError(errText(e))}finally{uploadLock.current=false;setPhotoUploading(false);setBusy(false)}
  }
  const upload=e=>{const files=Array.from(e.target.files||[]);e.target.value='';void uploadFiles(files)}
  useEffect(()=>{
    if(!canWrite||!editing||!draft||!ready||tab!=='daily')return
    const onPaste=e=>{
      const clipboard=e.clipboardData
      if(!clipboard)return
      const files=Array.from(clipboard.items||[]).filter(i=>i.kind==='file'&&i.type.startsWith('image/')).map(i=>i.getAsFile()).filter(Boolean)
      const images=files.length?files:Array.from(clipboard.files||[]).filter(f=>f.type.startsWith('image/'))
      if(!images.length)return // normal text paste remains available in notes
      e.preventDefault()
      if(!busy&&!uploadLock.current)void uploadFiles(images)
    }
    window.addEventListener('paste',onPaste)
    return()=>window.removeEventListener('paste',onPaste)
  })
  const dropImages=e=>{e.preventDefault();e.stopPropagation();setDragOver(false);if(!busy)void uploadFiles(e.dataTransfer.files)}
  const capture=async()=>{if(!paperRef.current)throw new Error('ไม่พบพรีวิว');await document.fonts?.ready;const size=mode==='all'?{width:paperRef.current.offsetWidth,height:paperRef.current.offsetHeight}:PREVIEW_SIZE.single;const copy=paperRef.current.cloneNode(true);const host=document.createElement('div');host.style.cssText=`position:fixed;left:0;top:0;z-index:-10000;pointer-events:none;width:${size.width}px;height:${size.height}px`;host.className='dc-capture';host.append(copy);document.body.append(host);try{await Promise.all([...copy.querySelectorAll('img')].map(img=>img.decode().catch(()=>{})));const captureHeight=mode==='all'?copy.offsetHeight:size.height;const canvas=await html2canvas(copy,{width:size.width,height:captureHeight,scale:1,backgroundColor:'#ffffff',logging:false,windowWidth:size.width,windowHeight:captureHeight});return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('สร้างภาพไม่สำเร็จ')),'image/png'))}finally{host.remove()}}
  const exportImage=async clipboard=>{if(!canExport)return;setBusy(true);setError('');try{if(clipboard){if(!navigator.clipboard?.write||!window.ClipboardItem)throw new Error('เบราว์เซอร์ไม่รองรับคัดลอกภาพ กรุณาใช้ PNG');await navigator.clipboard.write([new ClipboardItem({'image/png':capture()})]);setNotice('คัดลอกภาพแล้ว')}else{const blob=await capture(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`Checklist_${centerId}_${date}_${mode==='all'?'all':shift}.png`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice('สร้าง PNG แล้ว')}}catch(e){setError(errText(e))}finally{setBusy(false)}}
  if(!allowed)return <section className="dc-panel"><button onClick={onBack}>กลับ</button><p>บัญชีนี้ไม่มีสิทธิ์เข้าถึงระบบตรวจงาน</p></section>
  return <div className="dc-page"><div className="dc-toolbar dc-top"><button disabled={busy} onClick={()=>guard(onBack)}><ArrowLeft size={18}/> กลับไปรายงานประจำวัน</button><div><span>DAILY SUPERVISOR CHECKLIST</span><h2>ตรวจสอบการปฏิบัติงานประจำวัน</h2></div></div>{initBusy?<p>กำลังโหลดระบบ...</p>:initError?<p className="dc-error">{initError}</p>:<><div className="dc-tabs">{[['daily','ตรวจงานประจำวัน'],['summary','สรุป / ประวัติ'],...((admin||(own&&Number(profile.center_id)===10))?[['settings','จัดการหัวข้อ']]:[])].map(([id,label])=><button key={id} disabled={busy} className={tab===id?'active':''} onClick={()=>{if(id!==tab)guard(()=>setTab(id))}}>{label}</button>)}</div>{tab==='settings'?<ChecklistSettings versions={versions} reload={reload} admin={admin}/>:tab==='summary'?<Dashboard centers={centers} versions={versions} open={(id,d,s)=>guard(()=>{setCenterId(String(id));setDate(d);setShift(s);setTab('daily');setMode('single')})}/>:<><section className="dc-panel"><div className="dc-toolbar"><label>ศูนย์<select disabled={busy||own} value={centerId} onChange={e=>guard(()=>setCenterId(e.target.value))}>{centers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>วันที่ปฏิบัติงาน<input disabled={busy} type="date" min={start} max={today()} value={date} onChange={e=>{const v=e.target.value;if(v>=start&&v<=today())guard(()=>setDate(v))}}/></label><button disabled={busy} onClick={()=>guard(async()=>{setBusy(true);try{await reload()}catch(e){setError(errText(e))}finally{setBusy(false)}})}>โหลดใหม่</button></div><div className="dc-shift-tabs">{SHIFTS.map(s=>{const r=displayed.find(x=>x.shift_code===s.id),c=counts(r);return <button disabled={busy} className={shift===s.id?'active':''} key={s.id} onClick={()=>{if(shift!==s.id)guard(()=>setShift(s.id))}}><s.Icon size={25}/><div><b>{s.name}</b><small>{stateLabels[stateOf(r,date)]}</small></div><strong>{c.checked}/{c.total}</strong></button>})}</div><div className="dc-toolbar"><label>รูปแบบพรีวิว<select disabled={busy} value={mode} onChange={e=>setMode(e.target.value)}><option value="single">แยกรายกะ</option><option value="all">รวม 3 กะ</option></select></label><button disabled={!canExport} onClick={()=>exportImage(true)}><Copy size={17}/> คัดลอกภาพ</button><button disabled={!canExport} onClick={()=>exportImage(false)}><Download size={17}/> PNG</button></div>{!editing&&error&&<p className="dc-error" role="alert">{error}</p>}{notice&&<p className="dc-notice" role="status">{notice}</p>}{photos.error&&<p className="dc-error">โหลดภาพไม่ได้: {photos.error}</p>}{!canExport&&<small>บันทึกผลของกะที่ต้องการส่งให้เรียบร้อยก่อนคัดลอกหรือดาวน์โหลด (แบบรวมต้องบันทึกทั้ง 3 กะ)</small>}</section>{loading?<p>กำลังโหลดรายงาน...</p>:ready?<div className={"dc-workspace"+(editing&&draft?" dc-workspace-editing":"")}>{/* DAILY_CHECKLIST_LEFT_EDITOR_V1 */}{editing&&draft&&<aside className="dc-panel dc-left-editor"><div className="dc-left-editor-head"><small>EDIT CHECKLIST</small><h2>แก้ไขผลตรวจ {SHIFTS.find(s=>s.id===shift)?.name}</h2><p>{dirty?'มีข้อมูลที่ยังไม่บันทึก':'แก้ไขได้ทันที · พรีวิวอัปเดตอัตโนมัติ'}</p>{syncDiff&&<div role="status" style={{display:'grid',gap:6,marginTop:8,padding:9,border:'1px solid #a77a39',borderRadius:8,background:'#352b20',color:'#ffe1ab'}}><b style={{fontSize:12}}>มีหัวข้อชุดใหม่</b><span style={{fontSize:11}}>ข้อใหม่/เปลี่ยนข้อความ {syncDiff.reset} · ข้อที่ถูกลบ {syncDiff.removed}</span><button type="button" disabled={busy||dirty} onClick={syncTemplate} style={{width:'100%',fontSize:12}}>อัปเดตหัวข้อเป็นชุดล่าสุด</button>{dirty&&<span style={{fontSize:11}}>บันทึกผลหรือคืนค่าเดิมก่อนอัปเดตหัวข้อ</span>}</div>}</div><div className="dc-left-editor-scroll"><div className="dc-editor-list">{draft.items.map((item,i)=><div key={item.id}><b>{i+1}. {item.title}</b><div className="dc-tabs">{Object.entries(labels).map(([id,label])=><button key={id} disabled={busy} className={item.result===id?'active '+id:''} onClick={()=>changeDraft(old=>({...old,items:old.items.map(x=>x.id===item.id?{...x,result:id}:x)}))}>{label}</button>)}</div><input className={item.result==='issue'?'dc-issue-reason':undefined} disabled={busy} maxLength={1000} placeholder={item.result==='issue'?'ระบุปัญหาที่พบ (จำเป็น)':'รายละเอียด / หมายเหตุ'} value={item.remark||''} onChange={e=>changeDraft(old=>({...old,items:old.items.map(x=>x.id===item.id?{...x,remark:e.target.value}:x)}))}/></div>)}</div><div className="dc-staff-editor"><small>FIXED CHECKLIST</small><b>{STAFF_TITLE}</b><div className="dc-tabs">{Object.entries(labels).map(([id,label])=><button type="button" key={id} disabled={busy} aria-pressed={staffStatus(draft)===id} className={staffStatus(draft)===id?'active '+id:''} onClick={()=>changeDraft(old=>({...old,staff_status:id}))}>{label}</button>)}</div><span>ตรวจสอบแยกจากรายการเช็คลิสหลัก</span></div><label>หมายเหตุภาพรวม<textarea disabled={busy} maxLength={2000} value={draft.remark||''} onChange={e=>changeDraft(old=>({...old,remark:e.target.value}))}/></label><h3>ภาพประกอบ {draft.image_paths.length}/4</h3><div className="dc-edit-photos">{draft.image_paths.map(p=><div key={p}>{photos.urls[p]?<img src={photos.urls[p]} alt="ภาพประกอบ"/>:<span>กำลังโหลด</span>}<button disabled={busy} onClick={()=>changeDraft(old=>({...old,image_paths:old.image_paths.filter(x=>x!==p)}))}><Trash2 size={16}/> นำออก</button></div>)}<div className="dc-dropzone-wrap" onDragOver={e=>{if(Array.from(e.dataTransfer.types||[]).includes('Files')){e.preventDefault();e.dataTransfer.dropEffect=busy||draft.image_paths.length>=4?'none':'copy';if(!busy&&draft.image_paths.length<4)setDragOver(true)}}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget))setDragOver(false)}} onDrop={dropImages}>
  <input ref={photoInputRef} className="dc-photo-file-input" hidden disabled={busy||draft.image_paths.length>=4} type="file" accept="image/*" multiple onChange={upload}/>
  <button type="button" className={'dc-dropzone'+(dragOver&&!busy?' is-dragging':'')} disabled={busy||draft.image_paths.length>=4} onClick={()=>photoInputRef.current?.click()} aria-label="แนบภาพประกอบ คลิกเลือกไฟล์ หรือลากวาง หรือ Ctrl+V">
    <span className="dc-dropzone-icon"><ImagePlus size={26}/></span>
    <strong>{photoUploading?'กำลังอัปโหลดภาพ...':draft.image_paths.length>=4?'แนบภาพครบ 4 ภาพแล้ว':dragOver?'ปล่อยเพื่อแนบภาพ':'คลิกเพื่ออัปโหลดภาพ'}</strong>
    <span className="dc-dropzone-help">{draft.image_paths.length>=4?'นำภาพเดิมออกก่อนเพิ่มภาพใหม่':'ลากไฟล์มาวาง หรือกด Ctrl + V'}</span>
    <span className="dc-dropzone-meta">{draft.image_paths.length}/4 ภาพ · เลือกได้หลายไฟล์</span>
  </button>
</div></div></div><div className="dc-left-editor-foot">{error&&<p className="dc-error" role="alert">{error}</p>}<button className="primary" disabled={busy||!ready||(!dirty&&draft.revision>0)} onClick={save}><Save size={17}/> บันทึกผล</button><button disabled={busy||!dirty} onClick={()=>guard(()=>{})}>คืนค่าเดิม</button></div></aside>}<div className="dc-workspace-preview"><Preview reports={displayed} shift={shift} mode={mode} center={centerName} date={date} urls={photos.urls} paperRef={paperRef}/></div></div>:<p>ไม่พบข้อมูลหัวข้อสำหรับวันที่เลือก</p>}</>}</>}</div>
}

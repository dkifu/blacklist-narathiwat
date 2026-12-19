import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import './VssMapping.css'

const CENTERS = [[1,'นราธิวาส'],[2,'ปัตตานี'],[4,'หาดใหญ่'],[7,'ตากใบ'],[8,'สุไหงโก-ลก'],[9,'เบตง']]
const emptySource = kind => ({id:null,name:'',host:'',port:kind==='lpr'?'9200':'80',username:'',index_name:'lprresult',password:'',password_configured:false})
const directions = [['unknown','รอ Mapping'],['in','ขาเข้า'],['out','ขาออก']]
const errorText = e => /schema cache|PGRST205|42P01/i.test(e?.message || '') ? 'ยังไม่ได้ติดตั้งฐานข้อมูล Mapping กรุณาติดตั้ง SQL ก่อนใช้งาน' : (e?.message || 'ไม่สามารถดำเนินการได้')
const ipCompare = (a,b) => a.identifier.localeCompare(b.identifier,undefined,{numeric:true})

const pingLabels = {online:'Ping ปกติ',offline:'Ping ไม่ตอบสนอง',warning:'รอยืนยันการขาดการตอบสนอง',stale:'ข้อมูลเก่า / Agent ไม่อัปเดต',unknown:'รอตรวจสอบ',error:'ตรวจสอบไม่สำเร็จ'}
function PingLed({ping}) {
  const state = Object.prototype.hasOwnProperty.call(pingLabels,ping?.status) ? ping.status : 'unknown'
  const time=ping?.checked_at ? new Date(ping.checked_at) : null
  const stamp=time&&!Number.isNaN(time.getTime()) ? time.toLocaleString('th-TH',{timeZone:'Asia/Bangkok',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}) : ''
  const latency=state==='online'&&ping?.latency_ms!=null&&Number.isFinite(Number(ping.latency_ms)) ? ' · '+Number(ping.latency_ms).toFixed(1)+' ms' : ''
  return <span className="vm-ping" title={pingLabels[state]+(stamp?' · '+stamp+' น.':'')+latency}><span aria-hidden="true" className={'vm-led vm-led-'+state}/><span>{pingLabels[state]}{stamp&&<small>{stamp} น.{latency}</small>}</span></span>
}
function CameraPanel({source, kind, onError, onDirty, busy, setBusy}) {
  const [rows,setRows]=useState([])
  const [edits,setEdits]=useState({})
  const [search,setSearch]=useState('')
  const [filter,setFilter]=useState('all')
  const [add,setAdd]=useState('')
  const [loading,setLoading]=useState(true)
  const [message,setMessage]=useState('')
  const [reload,setReload]=useState(0)
  const [pingById,setPingById]=useState({})
  const [pingWarning,setPingWarning]=useState('')
  useEffect(()=>{
    if(kind!=='lpr') return
    let live=true,timer,controller
    setPingById({})
    setPingWarning('')
    const read=async()=>{
      controller=new AbortController()
      const deadline=setTimeout(()=>controller.abort(),8000)
      try {
        const {data,error}=await supabase.rpc('vss_mapping_lpr_live_status',{p_source_id:source.id}).abortSignal(controller.signal)
        if(!live)return
        if(error)throw error
        setPingById(Object.fromEntries((data||[]).map(row=>[String(row.camera_id),row])))
        setPingWarning('')
      } catch {
        if(!live)return
        setPingById({})
        setPingWarning('ไม่สามารถโหลดสถานะสดได้ · กำลังลองใหม่')
      } finally {
        clearTimeout(deadline)
        if(live) timer=setTimeout(read,5000)
      }
    }
    read()
    return()=>{live=false;clearTimeout(timer);controller?.abort()}
  },[source.id,kind,reload])
  const pending=Object.keys(edits).length
  useEffect(()=>{onDirty(pending>0);return()=>onDirty(false)},[pending,onDirty])
  useEffect(()=>{
    let live=true
    setLoading(true)
    supabase.from('vss_mapping_cameras').select('id,source_id,identifier,checkpoint,direction,enabled').eq('source_id',source.id).order('identifier').then(({data,error})=>{
      if(!live)return
      setLoading(false)
      if(error){onError(errorText(error));return}
      setRows((data||[]).sort(ipCompare));setEdits({})
    })
    return()=>{live=false}
  },[source.id,reload,onError])
  const merged=useMemo(()=>rows.map(r=>({...r,...edits[r.id]})),[rows,edits])
  const visible=merged.filter(r=>(filter==='all'||r.direction===filter)&&[r.identifier,r.checkpoint].some(x=>String(x||'').toLowerCase().includes(search.toLowerCase())))
  const update=(r,patch)=>setEdits(old=>({...old,[r.id]:{...r,...old[r.id],...patch}}))
  const run=async fn=>{setBusy(true);setMessage('');try{await fn()}catch(e){onError(errorText(e))}finally{setBusy(false)}}
  const save=()=>run(async()=>{
    const payload=Object.values(edits).map(({id,checkpoint,direction,enabled})=>({id,checkpoint,direction,enabled:direction!=='unknown'&&enabled}))
    const {error}=await supabase.rpc('vss_mapping_save_cameras_v3',{p_source_id:source.id,p_rows:payload})
    if(error)throw error
    setMessage('บันทึก Mapping เรียบร้อย');setEdits({});setReload(x=>x+1)
  })
  const addRows=()=>run(async()=>{
    const ids=[...new Set(add.split(/[\s,;]+/).map(x=>x.trim()).filter(Boolean))]
    if(!ids.length || ids.length>250)throw Error('กรอก IP หรือ Channel จำนวน 1–250 รายการ')
    const valid=kind==='lpr'?x=>/^(\d{1,3}\.){3}\d{1,3}$/.test(x)&&x.split('.').every(p=>Number(p)<=255):x=>/^\d{1,4}$/.test(x)&&Number(x)>0
    if(!ids.every(valid))throw Error(kind==='lpr'?'กรอก IPv4 ของกล้องให้ถูกต้อง':'กรอกหมายเลข Channel ตั้งแต่ 1 ขึ้นไป')
    const normalized=[...new Set(ids.map(x=>kind==='face'?String(Number(x)):x.split('.').map(Number).join('.')))]
    const newRows=normalized.filter(x=>!rows.some(r=>r.identifier===x)).map(identifier=>({source_id:source.id,identifier,direction:'unknown',enabled:false}))
    if(!newRows.length){setMessage('มีรายการนี้อยู่แล้ว');return}
    const {error}=await supabase.from('vss_mapping_cameras').insert(newRows)
    if(error)throw error
    setAdd('');setMessage('เพิ่ม '+newRows.length+' รายการ');setReload(x=>x+1)
  })
  const remove=r=>{if(!window.confirm('ลบ '+r.identifier+' ออกจาก Mapping?'))return;run(async()=>{const {error}=await supabase.from('vss_mapping_cameras').delete().eq('id',r.id).eq('source_id',source.id);if(error)throw error;setReload(x=>x+1)})}
  return <section className="vm-card vm-camera">
    <div className="vm-card-top"><div><h3>Mapping กล้อง · {source.name}</h3><p>{kind==='lpr'?'IP กล้อง LPR':'Channel กล้องใบหน้า'} · ระบุชื่อด่านและทิศทางก่อนเปิดใช้งาน</p></div>{pending>0&&<button type="button" className="vm-secondary" disabled={busy} onClick={()=>setEdits({})}>ยกเลิกการแก้ไข</button>}<button type="button" className="vm-primary" disabled={busy||!pending||loading} onClick={save}>บันทึกการแก้ไข{pending?' ('+pending+')':''}</button></div>
    <div className="vm-stats">{[['ทั้งหมด',merged.length],['ขาเข้า',merged.filter(r=>r.direction==='in').length],['ขาออก',merged.filter(r=>r.direction==='out').length],['รอ Mapping',merged.filter(r=>r.direction==='unknown').length]].map(([label,n])=><div key={label}><span>{label}</span><strong>{n}</strong></div>)}</div>
    {kind==='lpr'&&<div className="vm-ping-guide"><span><i className="vm-led vm-led-online"/> ปกติ</span><span><i className="vm-led vm-led-offline"/> ไม่ตอบสนอง 3 รอบ</span><span><i className="vm-led vm-led-warning"/> รอยืนยัน</span><span><i className="vm-led vm-led-stale"/> ไม่มีข้อมูล / เก่ากว่า 45 วินาที / ตรวจสอบไม่ได้</span><small role="status">{pingWarning||'Live Monitoring · ตรวจ Ping โดย Server · รีเฟรชหน้าสถานะทุก 5 วินาที'}</small></div>}
    <div className="vm-toolbar">
      <input aria-label="ค้นหากล้อง" placeholder="ค้นหา IP / Channel / ชื่อด่าน" value={search} onChange={e=>setSearch(e.target.value)}/>
      <select aria-label="กรองทิศทาง" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">ทุกทิศทาง</option>{directions.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select>
    </div>
    <form className="vm-toolbar" onSubmit={e=>{e.preventDefault();if(!pending)addRows()}}><input aria-label="เพิ่มกล้อง" placeholder={kind==='lpr'?'เพิ่ม IP กล้อง (คั่นด้วยจุลภาค)':'เพิ่ม Channel เช่น 2,3,9'} value={add} onChange={e=>setAdd(e.target.value)}/><button className="vm-secondary" disabled={busy||!!pending||loading||!add.trim()}>+ เพิ่มรายการ</button></form>
    {message&&<p role="status" className="vm-note">{message}</p>}
    {loading?<p>กำลังโหลดรายการกล้อง…</p>:<div className="vm-table-wrap"><table><thead><tr><th>{kind==='lpr'?'IP กล้อง / สถานะ Ping':'Channel'}</th><th>ชื่อด่าน / จุดติดตั้ง</th><th>ทิศทาง</th><th>นำมานับ</th><th>จัดการ</th></tr></thead><tbody>
      {visible.map(r=><tr key={r.id} className={edits[r.id]?'vm-changed':''}><td><span className="vm-mono">{r.identifier}</span>{kind==='lpr'&&<PingLed ping={pingById[String(r.id)]?.identifier===r.identifier?pingById[String(r.id)]:undefined}/>}</td><td><input aria-label={'ชื่อด่าน '+r.identifier} value={r.checkpoint||''} maxLength={255} placeholder="ระบุชื่อด่าน" disabled={busy} onChange={e=>update(r,{checkpoint:e.target.value})}/></td><td><select aria-label={'ทิศทาง '+r.identifier} value={r.direction} disabled={busy} onChange={e=>update(r,{direction:e.target.value,enabled:e.target.value!=='unknown'&&r.enabled})}>{directions.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></td><td><label className="vm-toggle"><input type="checkbox" checked={r.enabled&&r.direction!=='unknown'} disabled={busy||r.direction==='unknown'} onChange={e=>update(r,{enabled:e.target.checked})}/><span>{r.enabled&&r.direction!=='unknown'?'ใช้งาน':'ไม่นับ'}</span></label></td><td><button type="button" className="vm-danger" disabled={busy||!!pending} onClick={()=>remove(r)}>ลบ</button></td></tr>)}
      {!visible.length&&<tr><td colSpan={5} className="vm-empty">ไม่พบรายการกล้อง</td></tr>}
    </tbody></table></div>}
  </section>
}
function CenterPanel({center,kind,onDirty}) {
  const [sources,setSources]=useState([])
  const [selected,setSelected]=useState(null)
  const [form,setForm]=useState(emptySource(kind))
  const [showForm,setShowForm]=useState(false)
  const [busy,setBusy]=useState(false)
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  const [dirty,setDirty]=useState(false)
  const [refresh,setRefresh]=useState(0)
  const source=sources.find(s=>s.id===selected)
  useEffect(()=>{onDirty(dirty||busy);return()=>onDirty(false)},[dirty,busy,onDirty])
  useEffect(()=>{
    let live=true
    setLoading(true);setError('')
    supabase.from('vss_mapping_sources').select('id,name,host,port,username,index_name,password_configured').eq('center_id',center).eq('kind',kind).order('name').then(({data,error})=>{
      if(!live)return
      setLoading(false)
      if(error){setError(errorText(error));return}
      setSources(data||[]);setSelected(old=>(data||[]).some(x=>x.id===old)?old:(data||[])[0]?.id||null)
    })
    return()=>{live=false}
  },[center,kind,refresh])
  const run=async fn=>{setBusy(true);setError('');try{await fn()}catch(e){setError(errorText(e))}finally{setBusy(false)}}
  const save=e=>{e.preventDefault();run(async()=>{
    const {data,error}=await supabase.rpc('vss_mapping_save_source_v3',{p_id:form.id,p_center_id:center,p_kind:kind,p_name:form.name.trim(),p_host:form.host.trim(),p_port:Number(form.port),p_username:form.username.trim(),p_index_name:kind==='lpr'?form.index_name.trim():null,p_password:form.password||null})
    if(error)throw error
    setForm(emptySource(kind));setShowForm(false);setSelected(data);setRefresh(x=>x+1)
  })}
  const remove=()=>{if(!source||!window.confirm('ลบ '+source.name+' พร้อม Mapping และรหัสผ่านที่จัดเก็บ?'))return;run(async()=>{const {error}=await supabase.rpc('vss_mapping_delete_source_v3',{p_id:source.id});if(error)throw error;setSelected(null);setShowForm(false);setRefresh(x=>x+1)})}
  const block=busy||dirty
  return <>
    {error&&<div role="alert" className="vm-alert"><strong>ไม่สามารถโหลดหรือบันทึกข้อมูล</strong><span>{error}</span><button className="vm-secondary" disabled={block} onClick={()=>setRefresh(x=>x+1)}>ลองใหม่</button></div>}
    <section className="vm-card">
      <div className="vm-card-top"><div><h3>{kind==='lpr'?'LPR Server':'NVR กล้องใบหน้า'}</h3><p>{loading?'กำลังโหลด…':sources.length+' อุปกรณ์'}</p></div><button className="vm-primary" disabled={loading||block||!!error} onClick={()=>{setForm(emptySource(kind));setShowForm(true)}}>+ เพิ่มอุปกรณ์</button></div>
      {!loading&&!sources.length&&!error&&<p className="vm-empty">ยังไม่มีอุปกรณ์ในศูนย์นี้</p>}
      <div className="vm-source-grid">{sources.map(s=><button type="button" key={s.id} disabled={block} onClick={()=>{setSelected(s.id);setShowForm(false)}} className={'vm-source '+(selected===s.id?'vm-selected':'')}><strong>{s.name}</strong><span className="vm-mono">{s.host}:{s.port}</span><small>{kind==='lpr'?'Index: '+s.index_name:s.password_configured?'ตั้งรหัสผ่านแล้ว':'ยังไม่ตั้งรหัสผ่าน'}</small></button>)}</div>
      {source&&<div className="vm-source-actions"><span>เลือก: <strong>{source.name}</strong></span><button type="button" className="vm-secondary" disabled={block} onClick={()=>{setForm({...source,password:''});setShowForm(true)}}>แก้ไขอุปกรณ์</button><button type="button" className="vm-danger" disabled={block} onClick={remove}>ลบอุปกรณ์</button></div>}
      {showForm&&<form className="vm-form" onSubmit={save}>
        <h4>{form.id?'แก้ไขอุปกรณ์':'เพิ่มอุปกรณ์'}</h4>
        <div className="vm-form-grid">
          <label>ชื่ออุปกรณ์<input required maxLength={120} value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label>
          <label>IP Address<input required placeholder="172.17.x.x" value={form.host} onChange={e=>setForm({...form,host:e.target.value})}/></label>
          <label>Port<input required type="number" min={1} max={65535} value={form.port??''} onChange={e=>setForm({...form,port:e.target.value})}/></label>
          <label>Username<input autoComplete="off" value={form.username||''} onChange={e=>setForm({...form,username:e.target.value})}/></label>
          <label>Password<input type="password" autoComplete="new-password" placeholder={form.password_configured?'เว้นว่างเพื่อใช้รหัสเดิม':'กรอกรหัสผ่านเมื่อจำเป็น'} value={form.password} onChange={e=>setForm({...form,password:e.target.value})}/></label>
          {kind==='lpr'&&<label>Index<input required value={form.index_name||''} onChange={e=>setForm({...form,index_name:e.target.value})}/></label>}
        </div><div className="vm-form-actions"><button className="vm-secondary" type="button" disabled={busy} onClick={()=>{setForm(emptySource(kind));setShowForm(false)}}>ยกเลิก</button><button className="vm-primary" disabled={block}>บันทึกอุปกรณ์</button></div>
      </form>}
    </section>
    {source&&!loading&&<CameraPanel key={source.id} source={source} kind={kind} onError={setError} onDirty={setDirty} busy={busy} setBusy={setBusy}/>}
  </>
}
export default function VssMapping({profile}) {
  const [center,setCenter]=useState(1)
  const [kind,setKind]=useState('lpr')
  const [dirty,setDirty]=useState(false)
  if(profile?.role!=='admin'||profile?.active!==true)return null
  return <div className="vm-root">
    <div className="vm-heading"><div><h2>แหล่งข้อมูลและ Mapping</h2><p>จัดการการตั้งค่า LPR และกล้องใบหน้าของแต่ละศูนย์</p></div></div>
    <div className="vm-centers" aria-label="เลือกศูนย์">{CENTERS.map(([id,name])=><button key={id} type="button" disabled={dirty} aria-pressed={center===id} className={center===id?'vm-center vm-active':'vm-center'} onClick={()=>setCenter(id)}>{name}</button>)}</div>
    <div className="vm-tabs"><button type="button" disabled={dirty} className={kind==='lpr'?'vm-tab vm-active':'vm-tab'} onClick={()=>setKind('lpr')}>LPR · ทะเบียนรถ</button><button type="button" disabled={dirty} className={kind==='face'?'vm-tab vm-active':'vm-tab'} onClick={()=>setKind('face')}>Face · กล้องใบหน้า</button></div>
    <CenterPanel key={center+'-'+kind} center={center} kind={kind} onDirty={setDirty}/>
  </div>
}

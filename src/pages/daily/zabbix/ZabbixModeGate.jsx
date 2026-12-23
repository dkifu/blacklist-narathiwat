import { useEffect, useMemo, useState, useCallback } from 'react'
import { Building, Waypoints, Settings2 } from 'lucide-react'
import { supabase } from '../../../lib/supabase'
import { summarize, cameraState } from './status'
import {useZabbixSnapshot} from './useZabbixSnapshot'
import ZabbixFreshness from './ZabbixFreshness'
import ZabbixBoxList from './ZabbixBoxList'
import ZabbixServerHealth from './serverHealth/ZabbixServerHealth'
import './zabbix.css'

const CENTERS = [1,2,4,7,8,9]
const CENTER_NAMES = {1:"นราธิวาส",2:"ปัตตานี",4:"หาดใหญ่",7:"ตากใบ",8:"สุไหงโก-ลก",9:"เบตง",10:"ศปก.ตร.สน."}
const DEFAULTS = {show_ping:true,show_zabbix:false}
const fmt = n => Number(n).toLocaleString('th-TH')
const pct = (n,t) => t ? n/t*100 : 0
function DashboardPanel({rows,network}){
 const s=summarize(rows), label=network==='general'?'กล้องทั่วไป':'กล้องด่าน', unit=network==='general'?'ตู้':'ด่าน'
 let pos=0
 return <article className="csr-dashboard-network-panel">
  <div className="csr-dashboard-panel-title"><div><span>{network==='general'?'01 / CAMERA NETWORK':'02 / CHECKPOINT NETWORK'}</span><h3>{label}</h3></div><div className={'csr-dashboard-data-label '+(s.unknown===0&&s.total?'is-saved':'is-unsaved')}>{s.total&&s.unknown===0?'มีผลล่าสุดครบ':'ข้อมูลยังไม่ครบ'}</div></div>
  <div className="csr-dashboard-donut-row">
   <div className="csr-dashboard-donut"><svg viewBox="0 0 120 120" role="img" aria-label={label}>
    <circle cx="60" cy="60" r="49" fill="none" stroke="#27384e" strokeWidth="13"/>
    {[[s.online,'#27c997'],[s.offline,'#f56876'],[s.unknown,'#fbbf67']].map(([n,c])=>{const start=pos,len=pct(n,s.total)*3.07876;pos+=len;return <circle key={c} cx="60" cy="60" r="49" fill="none" stroke={c} strokeWidth="13" strokeDasharray={len+' '+(307.876-len)} strokeDashoffset={-start} transform="rotate(-90 60 60)"/>})}
   </svg><div className="csr-dashboard-donut-center"><strong>{s.total&&s.unknown!==s.total?pct(s.online,s.total).toFixed(1)+'%':'—'}</strong><small>กล้องใช้งานได้</small></div></div>
   <div className="csr-dashboard-mini-stats csr-modern-stats">
    <div className="csr-stat-item is-total"><span className="csr-dot is-blue"/><small>กล้องทั้งหมด</small><strong style={{color:'#a4ceff'}}>{fmt(s.total)}</strong></div>
    {[[s.online,'online','green','กล้องติด'],[s.offline,'offline','red','กล้องดับ']].map(([n,k,c,title])=><div key={k} className={'csr-stat-item is-'+k}><span className={'csr-dot is-'+c}/><small>{title}</small><strong>{fmt(n)}</strong><span className="csr-meter"><i className={'csr-meter-'+c} style={{width:pct(n,s.total)+'%'}}/></span><em>{pct(n,s.total).toFixed(1)}%</em></div>)}
    {s.unknown>0&&<div className="zbx-unknown">ยังไม่ทราบสถานะ {fmt(s.unknown)} ตัว</div>}
   </div>
  </div>
  <div className="csr-dashboard-outage-box"><strong>ปัญหา{label}</strong><div className="csr-dashboard-outage-three">
  {[[Building,s.fullUnitCount,'ดับทั้ง'+unit,unit],[Waypoints,s.fullUnitCameraCount,'กล้องดับเป็น'+unit,'ตัว'],[Settings2,s.partialOfflineCount,'กล้องดับรายตัว','ตัว']].map(([Icon,n,t,u])=><div key={t} className="csr-fault-item"><Icon className="csr-report-camera-icon"/><b><span className={'csr-fault-number '+(n===0?'is-ok':'')}>{s.total&&s.unknown!==s.total?n:'—'}</span><span className="csr-fault-unit">{u}</span></b><small>{t}</small></div>)}
  </div></div>
 </article>
}
function ZabbixDashboard({centerId,centers,isAdmin,modes,onOpenRepair,shift}){
 const [now,setNow]=useState(()=>Date.now())
 const permitted=useMemo(()=>String(centerId)==='10'?CENTERS.filter(id=>isAdmin||modes.some(m=>Number(m.center_id)===id&&m.show_zabbix)):[Number(centerId)],[centerId,isAdmin,modes])
 const {rows:sourceRows,busy,error,hasSnapshot,loadedAt,refresh}=useZabbixSnapshot(permitted)
 const rows=useMemo(()=>sourceRows.map(r=>{
  const metrics=Object.fromEntries(Object.entries(r.metrics||{}).filter(([k])=>k.startsWith('icmp:')))
  return {...r,metrics,status:cameraState(metrics,'icmp')}
 }),[sourceRows])
 const centerName=useCallback(id=>centers.find(c=>String(c.id)===String(id))?.name||CENTER_NAMES[id]||('ศูนย์ '+id),[centers])
 useEffect(()=>{const tick=setInterval(()=>setNow(Date.now()),15000);return()=>clearInterval(tick)},[])
 const title=centers.find(c=>String(c.id)===String(centerId))?.name||CENTER_NAMES[centerId]||('ศูนย์ '+centerId)
 return <div className="csr-root zbx-dashboard">
  <div className="zbx-data-toolbar"><span className="zbx-data-caption"><span className="zbx-source-dot"/>สถานะล่าสุดจาก Zabbix ICMP</span><button className="zbx-refresh" type="button" onClick={refresh} disabled={busy}>{busy?'กำลังรีเฟรช…':'รีเฟรชข้อมูล'}</button>{typeof onOpenRepair==='function'&&<button type="button" className="zbx-refresh zbx-repair-link" onClick={()=>onOpenRepair({centerId:Number(centerId),reportDate:new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Bangkok'}),shift})}>{String(centerId)==='10'?'ดูใบแจ้งซ่อมทุกศูนย์':'ไปหน้าใบแจ้งซ่อม'}</button>}</div>
  {hasSnapshot&&error&&<p className="zbx-refresh-error" role="alert">รีเฟรชไม่สำเร็จ · แสดงข้อมูลรอบก่อนหน้า: {error}</p>}
  {!hasSnapshot?(busy?<p>กำลังโหลดข้อมูล...</p>:<p role="alert">โหลดข้อมูลไม่สำเร็จ: {error||'ไม่พบข้อมูล'}</p>):<>
   <ZabbixFreshness rows={rows} permitted={permitted} centerName={centerName} now={now} loadedAt={loadedAt} busy={busy}/>
   <div className="csr-dashboard-paper csr-modern-report zbx-paper">
    <header className="csr-dashboard-paper-head"><div><span className="csr-dashboard-paper-kicker">CCTV NETWORK · ZABBIX STATUS</span><h2>สรุปรายงานสถานะกล้อง</h2><p>{title} • สถานะล่าสุดจาก Zabbix</p></div><div className="csr-dashboard-report-date">Zabbix ICMP</div></header>
    <div className="csr-dashboard-network-grid">{['general','checkpoint'].map(n=><DashboardPanel key={n} network={n} rows={rows.filter(r=>r.network_type===n)}/>)}</div>
   </div>
   <p className="zbx-note">สถานะล่าสุดที่บันทึกไว้ ไม่ใช่การยืนยันภาพวิดีโอหรือผลยืนยันของเจ้าหน้าที่</p>
   <ZabbixBoxList key={String(centerId)} rows={rows} module="icmp" centerName={centerName} showCenter={String(centerId)==="10"} now={now}/>
  </>}
 </div>
}
export default function ZabbixModeGate({profile,centerId,centers=[],onCenterChange,alwaysShowCenter=false,onOpenRepair,shift,children}){
 const isAdmin=String(profile?.role||'').toLowerCase()==='admin'
 const [modes,setModes]=useState([]),[loaded,setLoaded]=useState(false),[error,setError]=useState(''),[mode,setMode]=useState('ping'),[saving,setSaving]=useState(false),[reload,setReload]=useState(0)
 useEffect(()=>{let cancel=false;setLoaded(false);setError('');supabase.from('vss_camera_monitor_modes').select('center_id,show_ping,show_zabbix').then(({data,error})=>{if(cancel)return;if(error)setError(error.message);else setModes(data||[]);setLoaded(true)});return()=>{cancel=true}},[profile?.id,reload])
 const current=modes.find(m=>String(m.center_id)===String(centerId))||DEFAULTS
 const ping=current.show_ping||isAdmin,zabbix=current.show_zabbix||isAdmin
 const shown=mode==='ping'&&ping?'ping':zabbix?'zabbix':ping?'ping':null
 async function toggle(field){
  if(saving||!isAdmin)return;setSaving(true);setError('')
  const {data,error}=await supabase.from('vss_camera_monitor_modes').update({[field]:!current[field]}).eq('center_id',Number(centerId)).select('center_id,show_ping,show_zabbix').single()
  if(error)setError(error.message);else setModes(prev=>prev.map(m=>String(m.center_id)===String(centerId)?data:m))
  setSaving(false)
 }
 return <div className="zbx-gate">
 <ZabbixServerHealth key={JSON.stringify([profile?.id,profile?.role,profile?.center_id,profile?.active])} profile={profile} centerName={id=>centers.find(c=>String(c.id)===String(id))?.name||CENTER_NAMES[id]||('ศูนย์ '+id)}/>
 {!loaded?<p className="zbx-message">กำลังตรวจสอบการเปิดระบบ...</p>:error&&modes.length===0?<div className="zbx-toolbar" role="alert">ตรวจสอบการตั้งค่าไม่สำเร็จ: {error} <button type="button" onClick={()=>setReload(x=>x+1)}>ลองใหม่</button>{alwaysShowCenter&&onCenterChange&&<label className="zbx-center-select"><span>ศูนย์</span><select value={centerId} onChange={e=>onCenterChange(e.target.value)}>{centers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}</div>:<>
  <div className="zbx-toolbar">
   <div className="zbx-toolbar-main">
    <div className="zbx-segmented" role="group" aria-label="แหล่งข้อมูลสถานะกล้อง">
     {ping&&<button type="button" aria-pressed={shown==='ping'} onClick={()=>setMode('ping')}>Ping Agent {isAdmin&&!current.show_ping&&<small>Preview</small>}</button>}
     {zabbix&&<button type="button" aria-pressed={shown==='zabbix'} onClick={()=>setMode('zabbix')}>Zabbix <span className="zbx-method-label">ICMP</span>{isAdmin&&!current.show_zabbix&&<small>Preview</small>}</button>}
    </div>
    {(alwaysShowCenter||shown!=='ping')&&onCenterChange&&<label className="zbx-center-select"><span>ศูนย์</span><select value={centerId} onChange={e=>{if(alwaysShowCenter||window.confirm('เปลี่ยนศูนย์? ผล Ping ที่ยังไม่ได้บันทึกอาจสูญหาย'))onCenterChange(e.target.value)}}>{centers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
   </div>
   {isAdmin&&<div className="zbx-settings" aria-label="การแสดงผลสำหรับเจ้าหน้าที่">
    <strong>ให้เจ้าหน้าที่เห็น · {centers.find(c=>String(c.id)===String(centerId))?.name||CENTER_NAMES[centerId]||centerId}</strong>
    { [['show_ping','Ping Agent'],['show_zabbix','Zabbix']].map(([field,label])=><label className="zbx-switch" key={field}><input type="checkbox" role="switch" checked={!!current[field]} disabled={saving||!modes.some(m=>String(m.center_id)===String(centerId))} onChange={()=>toggle(field)}/><span>{label}</span></label>)}
   </div>}
  </div>
  {error&&<p className="zbx-message" role="alert">{error}</p>}
  {ping&&<div className="zbx-legacy" hidden={shown!=='ping'}>{children}</div>}
  {shown==='zabbix'&&<ZabbixDashboard centerId={centerId} centers={centers} isAdmin={isAdmin} modes={modes} onOpenRepair={onOpenRepair} shift={shift}/>}
  {!shown&&<p className="zbx-message">ระบบตรวจสอบสถานะกล้องยังไม่ได้เปิดให้ใช้งาน</p>}
 </>}
 </div>
}

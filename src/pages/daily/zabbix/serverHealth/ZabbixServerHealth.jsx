import {useEffect,useId,useState} from 'react'
import {Server,ChevronDown,ExternalLink,RefreshCw} from 'lucide-react'
import {useServerHealth} from './useServerHealth'
import {healthState,numberLabel,dateLabel} from './healthModel'
import './serverHealth.css'

const labels={online:'API ONLINE',unreachable:'API UNREACHABLE',stale:'ข้อมูลเก่า',unknown:'ยังไม่ทราบ'}
const resources=[
 ['cpu_percent','CPU',' %'],['ram_percent','RAM',' %'],
 ['swap_percent','Swap',' %'],['disk_percent','Disk',' %'],
 ['io_wait_percent','I/O Wait',' %'],['queue_count','Queue',''],
 ['queue_10m_count','Queue > 10 นาที',''],['uptime_seconds','Uptime',' s']
]
function HealthCard({row,name,link,now}){
 const state=healthState(row,now)
 const observed=Date.parse(row.metrics_observed_at||'')
 const hasMetrics=Number.isFinite(observed)&&observed<=now+60000
 const oldMetrics=hasMetrics&&now-observed>600000
 return <article className={'zsh-card '+state}>
  <header className="zsh-card-header">
   <div className="zsh-server-icon"><Server size={20} aria-hidden="true"/></div>
   <div className="zsh-card-name"><strong>{name}</strong><small>Version {row.api_version||'—'}</small></div>
   <span className={'zsh-badge '+state}>{labels[state]}</span>
  </header>
  <div className="zsh-response"><span>API Response Time</span><strong>{numberLabel(row.response_ms,' ms',0)}</strong></div>
  <div className="zsh-time">ตรวจสอบล่าสุด <b>{dateLabel(row.checked_at)}</b></div>
  <div className="zsh-resource-grid">
   {resources.map(([key,title,suffix])=><div key={key}><span>{title}</span><b>{hasMetrics?numberLabel(row[key],suffix,1):'—'}</b></div>)}
  </div>
  <div className={'zsh-resource-note'+(oldMetrics?' warn':'')}>{hasMetrics?(oldMetrics?'ข้อมูลทรัพยากรเก่า · ':'ทรัพยากรอัปเดต · ')+dateLabel(row.metrics_observed_at):'ยังไม่มีข้อมูลทรัพยากรจาก Zabbix'}</div>
  {link&&<a className="zsh-link" href={link} target="_blank" rel="noopener noreferrer"><span><strong>เปิด Zabbix</strong><small>{link}</small></span><ExternalLink size={15} aria-hidden="true"/></a>}
 </article>
}
export default function ZabbixServerHealth({profile,centerName}){
 const [open,setOpen]=useState(false)
 const [now,setNow]=useState(()=>Date.now())
 const panelId=useId()
 const {rows,links,busy,loaded,error,linkError,refresh}=useServerHealth(profile)
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),15000);return()=>clearInterval(timer)},[])
 const online=rows.filter(r=>healthState(r,now)==='online').length
 const unreachable=rows.filter(r=>healthState(r,now)==='unreachable').length
 const unknown=rows.length-online-unreachable
 const linkMap=new Map(links.map(l=>[String(l.center_id),l.url]))
 return <section className="zsh-shell" aria-label="Zabbix Server Health">
  <button className="zsh-toggle" type="button" onClick={()=>setOpen(v=>!v)} aria-expanded={open} aria-controls={panelId}>
   <span className="zsh-title"><span className="zsh-server-icon"><Server size={19} aria-hidden="true"/></span><span><strong>Zabbix Server Health</strong><small>สถานะเซิร์ฟเวอร์แยกจากสถานะกล้อง</small></span></span>
   <span className="zsh-summary">
    {loaded&&rows.length>0?<><span className="zsh-summary-item online"><i/>{online}/{rows.length} Online</span>{unreachable>0&&<span className="zsh-summary-item unreachable"><i/>{unreachable} ไม่ตอบ</span>}{unknown>0&&<span className="zsh-summary-item stale"><i/>{unknown} รอตรวจสอบ</span>}</>:<span>{busy?'กำลังโหลด…':'ยังไม่มีข้อมูล'}</span>}
    {error&&<span className="zsh-summary-item stale">โหลดไม่สำเร็จ</span>}
    <ChevronDown size={18} aria-hidden="true" className={open?'zsh-chevron open':'zsh-chevron'}/>
   </span>
  </button>
  <div id={panelId} hidden={!open} className="zsh-panel">
   <div className="zsh-panel-toolbar"><span>ตรวจ API อัตโนมัติ · รีเฟรชหน้าเว็บทุก 60 วินาทีหลังจบรอบ</span><button type="button" onClick={refresh} disabled={busy}><RefreshCw size={14} aria-hidden="true"/>{busy?'กำลังรีเฟรช…':'รีเฟรชข้อมูล'}</button></div>
   {error&&<p className="zsh-alert" role="alert">{error}{loaded?' · แสดงผลล่าสุดที่เคยได้รับ':''}</p>}
   {linkError&&<p className="zsh-alert" role="alert">โหลดลิงก์ Zabbix ไม่สำเร็จ</p>}
   {!rows.length&&!busy&&<p className="zsh-empty">ไม่มีข้อมูล Server Health สำหรับบัญชีนี้</p>}
   {rows.length>0&&<div className="zsh-grid">{rows.map(row=><HealthCard key={row.center_id} row={row} name={centerName(row.center_id)} link={linkMap.get(String(row.center_id))} now={now}/>)}</div>}
   <p className="zsh-foot">API Online ไม่ได้ยืนยันว่าการเก็บข้อมูลกล้องหรือทรัพยากรภายในทำงานปกติ · หากไม่มีผลตรวจใหม่เกิน 3 นาที จะขึ้นข้อมูลเก่า</p>
  </div>
 </section>
}

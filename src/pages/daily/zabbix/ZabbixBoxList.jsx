import { useMemo, useState } from 'react'
import { Building, ChevronDown, ChevronRight } from 'lucide-react'
import { cameraState } from './status'
import {metricFreshness} from './freshness'
import { buildBoxSections, filterBoxSections, boxLevel } from './boxGroups'

const stateLabel = {online:'ONLINE',offline:'OFFLINE',unknown:'UNKNOWN'}
const netLabel = {general:'กล้องทั่วไป',checkpoint:'กล้องด่าน'}
const fmt = n => n.toLocaleString('th-TH')
const time = v => v ? new Date(v).toLocaleString('th-TH',{timeZone:'Asia/Bangkok'}) : '—'

/* ICMP values are already converted to milliseconds by the collector. */
function icmpNumber(metric,min,max=Infinity){
 if(!metric||metric.error||metric.value_number==null||metric.value_number==='')return null
 const n=Number(metric.value_number)
 return Number.isFinite(n)&&n>=min&&n<=max?n:null
}
function IcmpObserved({metric,now}){
 if(!metric)return <small className="zbx-icmp-muted">ยังไม่มีข้อมูล</small>
 const freshness=metricFreshness(metric,now)
 return <small className={'zbx-icmp-observed '+(freshness!=='fresh'?'is-warn':'')}>
  {freshness==='invalid'?'ข้อมูลไม่สมบูรณ์':time(metric.observed_at)}
  {freshness==='stale'?' · ข้อมูลเก่า':''}
 </small>
}
function IcmpCameraDetail({camera,now}){
 const m=camera.metrics||{}
 const ping=m['icmp:availability'], rtt=m['icmp:rtt_ms'], loss=m['icmp:loss_pct']
 const pingFresh=metricFreshness(ping,now)==='fresh'
 const pingValue=icmpNumber(ping,0,1)
 const isOnline=pingFresh&&pingValue===1
 const isOffline=pingFresh&&pingValue===0
 const state=camera.displayState||'unknown'
 const rttValue=isOnline&&metricFreshness(rtt,now)!=='invalid'?icmpNumber(rtt,0):null
 const lossValue=metricFreshness(loss,now)!=='invalid'?icmpNumber(loss,0,100):null
 const lossClass=lossValue===null?'':metricFreshness(loss,now)==='stale'?'is-warn':lossValue===100?'is-bad':lossValue>0?'is-warn':'is-good'
 return <tr>
  <td><b>{camera.name||'—'}</b><small>IP: {camera.ip}</small></td>
  <td><span className={'zbx-state '+state}>{stateLabel[state]}</span><IcmpObserved metric={ping} now={now}/></td>
  <td className="zbx-icmp-number"><strong>{rttValue===null?'—':rttValue.toFixed(3)+' ms'}</strong>{!isOnline?<small className="zbx-icmp-muted">{isOffline?'ไม่ตอบ ICMP':'ยังไม่ยืนยันการตอบสนอง'}</small>:<IcmpObserved metric={rtt} now={now}/>}</td>
  <td className="zbx-icmp-number"><strong className={lossClass}>{lossValue===null?'—':lossValue.toFixed(lossValue%1===0?0:2)+'%'}</strong><IcmpObserved metric={loss} now={now}/></td>
 </tr>
}

function CameraDetail({camera,module,now}){
 if(module==='icmp')return <IcmpCameraDetail camera={camera} now={now}/>
 const metrics = Object.values(camera.metrics||{}).filter(v=>v.method===module)
 return <tr>
  <td><b>{camera.name||'—'}</b><small>IP: {camera.ip}</small></td>
  <td><span className={'zbx-state '+camera.displayState}>{stateLabel[camera.displayState]}</span></td>
  <td>{metrics.length?metrics.map(v=><div className="zbx-box-metric" key={v.metric_key}><span>{v.metric_key}: <b>{v.value_number??v.value_text??'—'}</b></span><small>{time(v.observed_at)}{v.error?' · ตรวจไม่สำเร็จ':''}</small>{metricFreshness(v,now)==='stale'&&<span className="zbx-freshness-badge warn">ข้อมูลเก่า &gt; 10 นาที</span>}{metricFreshness(v,now)==='invalid'&&!v.error&&<span className="zbx-freshness-badge warn">เวลาไม่สมบูรณ์</span>}</div>):<span className="zbx-box-muted">ยังไม่มีข้อมูล</span>}</td>
 </tr>
}

function BoxCard({group,module,isOpen,onToggle,now}){
 const [level,label]=boxLevel(group)
 return <article className={'zbx-box-card level-'+level+(isOpen?' is-expanded':'')}>
  <button type="button" className="zbx-box-head" aria-expanded={isOpen} onClick={onToggle}>
   <span className="zbx-box-topline">
    <span className="zbx-box-icon"><Building size={18} aria-hidden="true"/></span>
    <span className="zbx-box-title"><strong>{group.label}</strong><small>{group.name}</small></span>
    <span className="zbx-box-total">{fmt(group.cameras.length)} กล้อง</span>
    {isOpen?<ChevronDown size={18} aria-hidden="true"/>:<ChevronRight size={18} aria-hidden="true"/>}
   </span>
   <span className="zbx-box-bottomline">
    <span className="zbx-box-counts">
     <span className="zbx-state online"><i/> ตอบ {fmt(group.online)}</span>
     <span className="zbx-state offline"><i/> ไม่ตอบ {fmt(group.offline)}</span>
     <span className="zbx-state unknown"><i/> ไม่ทราบ {fmt(group.unknown)}</span>
    </span>
    <span className={'zbx-box-badge level-'+level}>{label}</span>
   </span>
  </button>
  {isOpen&&<div className="zbx-table zbx-box-table"><table><thead><tr><th>ชื่อกล้อง / IP</th><th>สถานะ {module.toUpperCase()}</th>{module==='icmp'?<><th>Response Time (RTT)</th><th>Packet Loss</th></>:<th>ข้อมูลและเวลาอัปเดตล่าสุด</th>}</tr></thead><tbody>{group.cameras.map(r=><CameraDetail key={r.id??r.ip} camera={r} module={module} now={now}/>)}</tbody></table></div>}
 </article>
}

export default function ZabbixBoxList({rows, module, centerName, showCenter, now}){
 const [search,setSearch]=useState('')
 const [expanded,setExpanded]=useState({})
 const [network,setNetwork]=useState('all')
 const [outageFilter,setOutageFilter]=useState('all')
 const [listOpen,setListOpen]=useState(true)
 const sections=useMemo(()=>buildBoxSections(rows,r=>cameraState(r.metrics,module),centerName),[rows,module,centerName])
 const visible=useMemo(()=>filterBoxSections(sections,search)
 .filter(s=>network==='all'||s.network===network)
 .map(s=>({...s,groups:s.groups.filter(g=>outageFilter==='all'||(outageFilter==='down'&&g.offline>0)||(outageFilter==='full'&&g.offline===g.cameras.length)||(outageFilter==='partial'&&g.offline>0&&g.offline<g.cameras.length)||(outageFilter==='unknown'&&g.unknown>0))}))
 .filter(s=>s.groups.length),[sections,search,network,outageFilter])
 const groups=visible.flatMap(s=>s.groups)
 const networks=['all','general','checkpoint',...(sections.some(s=>!netLabel[s.network])?['other']:[])]
 function changeSearch(value){setSearch(value);setExpanded({})}
 return <section className="zbx-box-view">
  <div className="zbx-box-heading">
   <div><h3>รายการกล้องแยกตามตู้ / ด่าน</h3>{module==='icmp'&&<small className="zbx-icmp-note">RTT คือเวลาตอบสนองไป-กลับ · ข้อมูลเก่ากว่า 10 นาทีจะมีคำเตือน</small>}<small>{fmt(groups.length)} ตู้/ด่านที่แสดง · {fmt(groups.reduce((n,g)=>n+g.cameras.length,0))} จาก {fmt(rows.length)} กล้อง</small></div>
   <div className="zbx-box-actions">
    <button type="button" aria-expanded={listOpen} onClick={()=>setListOpen(v=>!v)}>{listOpen?'พับรายการกล้อง':'เปิดรายการกล้อง'} {listOpen?<ChevronDown size={14}/>:<ChevronRight size={14}/>}</button>
    {listOpen&&<>
    <button type="button" onClick={()=>setExpanded(Object.fromEntries(groups.map(g=>[g.key,true])))} disabled={!groups.length}>ขยายทั้งหมด</button>
    <button type="button" onClick={()=>setExpanded(Object.fromEntries(sections.flatMap(s=>s.groups).map(g=>[g.key,false])))} disabled={!sections.length}>ยุบทั้งหมด</button></>}
   </div>
  </div>
  {listOpen&&<>
  <div className="zbx-top zbx-box-tools">
   <div className="zbx-tabs" aria-label="สถานะตู้หรือด่าน">{[['all','ทุกสถานะ'],['down','มีตัวดับ'],['full','ดับทั้งตู้/ด่าน'],['partial','ดับบางตัว'],['unknown','ไม่ทราบสถานะ']].map(([v,label])=><button key={v} type="button" aria-pressed={outageFilter===v} onClick={()=>setOutageFilter(v)}>{label}</button>)}</div>
   <div className="zbx-tabs" aria-label="ประเภทเครือข่าย">{networks.map(n=><button key={n} type="button" aria-pressed={network===n} onClick={()=>setNetwork(n)}>{n==='all'?'ทั้งหมด':netLabel[n]||'อื่น ๆ'}</button>)}</div>
   <input aria-label="ค้นหาตู้หรือกล้อง" placeholder="ค้นหา IP / กล้อง / ตู้ / ด่าน" value={search} onChange={e=>changeSearch(e.target.value)}/>
  </div>
  {visible.map(s=><section key={s.key} className="zbx-box-section">
   <div className="zbx-box-section-title"><h4>{netLabel[s.network]||'เครือข่ายอื่น'}{showCenter?' · '+s.title:''}</h4><span>{fmt(s.groups.length)} {s.network==='checkpoint'?'ด่าน':'ตู้'} · {fmt(s.groups.reduce((n,g)=>n+g.cameras.length,0))} กล้อง</span></div>
   <div className="zbx-box-grid">{s.groups.map(g=><BoxCard key={g.key} group={g} module={module} now={now} isOpen={expanded[g.key]??Boolean(search.trim())} onToggle={()=>setExpanded(prev=>({...prev,[g.key]:!(prev[g.key]??Boolean(search.trim()))}))}/>)}</div>
  </section>)}
  {!visible.length&&<p className="zbx-box-empty">ไม่พบกล้องหรือตู้ที่ตรงกับเงื่อนไข</p>}
  </>}
 </section>
}

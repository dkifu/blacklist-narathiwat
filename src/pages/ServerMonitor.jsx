import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import './ServerMonitor.css'

const TABLE = 'vss_server_monitor_samples'
const fmt = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'medium' })
const number = (v) => typeof v === 'number' && Number.isFinite(v) ? v : null
const pct = (v) => number(v) === null ? '—' : `${v.toFixed(2)}%`
const bytes = (v) => {
  if (number(v) === null || v < 0) return '—'
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(i ? 2 : 0)} ${units[i]}`
}
const date = (v) => v && Number.isFinite(Date.parse(v)) ? fmt.format(new Date(v)) : '—'
const temp = (v) => number(v) === null ? '—' : `${v} °C`
const uptime = (v) => number(v) === null ? '—' : `${Math.floor(v / 86400)} วัน ${Math.floor(v % 86400 / 3600)} ชม. ${Math.floor(v % 3600 / 60)} นาที`
const health = (s) => ({ healthy: 'ปกติ', warning: 'เฝ้าระวัง', failed: 'ผิดปกติ', unknown: 'ไม่ทราบ' })[s] || 'ไม่ทราบ'

const TILE_TONES = {
  'CPU': 'cpu',
  'RAM': 'ram',
  'Swap': 'swap',
  'Uptime': 'uptime',
  'SSD · Production': 'ssd',
  'HDD · Backup': 'hdd',
  'PostgreSQL Data': 'db',
  'Supabase Storage': 'storage',
  'Supabase ทั้งโฟลเดอร์': 'total',
  'Docker': 'docker',
}

function Tile({ title, value, detail, percent }) {
  return <article className="vsm-tile" data-tone={TILE_TONES[title] || 'default'}><span>{title}</span><strong>{value}</strong>{number(percent) !== null && <div className="vsm-track"><i style={{ width: `${Math.max(0, Math.min(100, percent))}%`, background: percent >= 95 ? '#dc2626' : percent >= 85 ? '#ea580c' : percent >= 70 ? '#ca8a04' : 'var(--vsm-accent, #2dd4bf)' }} /></div>}<small>{detail}</small></article>
}
function Disk({ title, data, smart }) {
  return <Tile title={title} value={pct(data?.used_percent)} percent={data?.used_percent} detail={`${bytes(data?.used_bytes)} ใช้แล้ว · ว่าง ${bytes(data?.available_bytes)} / ${bytes(data?.total_bytes)} · SMART ${health(smart?.status)} · ${temp(smart?.temperature_c)}`} />
}
function Graph({ title, rows, series, days, end, fixedMax, unit }) {
  const width = 720, height = 210, left = 48, right = 16, top = 15, bottom = 30
  const w = width - left - right, h = height - top - bottom
  const start = end - days * 86400000
  const vals = rows.flatMap(r => series.map(s => number(r[s.key]))).filter(v => v !== null)
  const max = fixedMax || Math.max(1, ...vals) * 1.1
  const x = t => left + (t - start) / (end - start) * w
  const y = v => top + h - v / max * h
  const step = ({1:300000,7:3600000,30:21600000,365:86400000})[days]
  const label = t => new Date(t).toLocaleString('th-TH', {timeZone:'Asia/Bangkok', ...(days === 1 ? {hour:'2-digit', minute:'2-digit'} : {day:'numeric',month:'short'})})
  return <section className="vsm-panel vsm-chart-panel" style={{'--vsm-accent': series[0]?.color}}><h3>{title}</h3><div className="vsm-legend">{series.map(s => <span key={s.key}><i style={{background:s.color}} />{s.label}</span>)}</div>{!vals.length ? <p>ยังไม่มีข้อมูลในช่วงเวลานี้</p> : <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title} className="vsm-graph">
    {[0,.25,.5,.75,1].map(f => <g key={f}><line x1={left} x2={width-right} y1={y(max*f)} y2={y(max*f)} stroke="#94a3b8" strokeOpacity=".25"/><text x={left-7} y={y(max*f)+4} textAnchor="end">{Number((max*f).toFixed(1))}{unit}</text></g>)}
    {[0,.25,.5,.75,1].map(f => <text key={f} x={left+w*f} y={height-5} textAnchor={f===0?'start':f===1?'end':'middle'}>{label(start+(end-start)*f)}</text>)}
    {series.map(s => { let previous = null; let path = ''; const points = []; for(const r of rows){ const v=number(r[s.key]); const t=Date.parse(r.bucket); if(v===null || !Number.isFinite(t)){previous=null;continue} const px=x(Math.max(start,Math.min(end,t))), py=y(v); path += `${previous !== null && t-previous <= step*1.5 ? 'L':'M'}${px},${py} `; points.push({px,py,t,v}); previous=t } return <g key={s.key}><path d={path} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>{points.map(p=><circle key={p.t} cx={p.px} cy={p.py} r="2.2" fill={s.color}><title>{`${label(p.t)}: ${p.v.toFixed(2)}${unit}`}</title></circle>)}</g>})}
  </svg>}</section>
}

export default function ServerMonitor({ profile }) {
  const allowed = profile?.role === 'admin' && profile?.active === true
  const [latest, setLatest] = useState(null)
  const [history, setHistory] = useState({rows:[], end:Date.now(), days:1})
  const [days, setDays] = useState(1)
  const [now, setNow] = useState(Date.now())
  const [latestError, setLatestError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [loading, setLoading] = useState(true)
  const [historyLoading, setHistoryLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!allowed) return
    let cancelled = false, running = false
    const load = async () => {
      if (running) return
      running = true
      try {
        const { data, error } = await supabase.from(TABLE).select('recorded_at,payload').order('recorded_at',{ascending:false}).limit(1).maybeSingle()
        if (error) throw error
        if (!cancelled) {setLatest(data);setLatestError('')}
      } catch (e) { if (!cancelled) setLatestError(e.message || 'อ่านข้อมูลล่าสุดไม่สำเร็จ') }
      finally { running=false; if(!cancelled){setLoading(false);setNow(Date.now())} }
    }
    load()
    const timer = setInterval(load, 60000)
    const clock = setInterval(() => setNow(Date.now()), 15000)
    return () => {cancelled=true;clearInterval(timer);clearInterval(clock)}
  }, [allowed, revision])
  useEffect(() => {
    if (!allowed) return
    let cancelled=false, running=false
    const load=async()=>{
      if(running)return
      running=true
      const end=Date.now()
      try {
        const {data,error}=await supabase.rpc('vss_monitor_history',{p_days:days,p_end:new Date(end).toISOString()})
        if(error)throw error
        if(!cancelled){setHistory({rows:data||[],end,days});setHistoryError('')}
      }catch(e){if(!cancelled)setHistoryError(e.message||'อ่านกราฟไม่สำเร็จ')}
      finally{running=false;if(!cancelled)setHistoryLoading(false)}
    }
    load();const timer=setInterval(load,days===1?60000:300000)
    return()=>{cancelled=true;clearInterval(timer)}
  },[allowed,days,revision])
  if (!allowed) return <p>เฉพาะผู้ดูแลระบบที่มีบัญชี Active เท่านั้น</p>
  const p=latest?.payload, age=latest? (now-Date.parse(latest.recorded_at))/1000 : Infinity
  const stale=age>180||age< -60
  const alerts=[]
  for(const [label,d] of [['SSD',p?.ssd],['HDD',p?.hdd]]) if(number(d?.used_percent)!==null&&d.used_percent>=70) alerts.push(`${label} ใช้พื้นที่ ${pct(d.used_percent)}`)
  if(p?.hdd_mounted===false)alerts.push('HDD สำรองข้อมูลไม่ได้ Mount')
  for(const [label,d] of [['SSD',p?.smart?.ssd],['HDD',p?.smart?.hdd]]) if(d && d.status!=='healthy')alerts.push(`${label} SMART: ${health(d.status)}`)
  const smartAge=(now-Date.parse(p?.smart?.recorded_at))/1000
  if(p && (!Number.isFinite(smartAge)||smartAge>1200||smartAge< -60))alerts.push('ข้อมูล SMART ไม่เป็นปัจจุบัน')
  if(p?.backup?.service?.Result && p.backup.service.Result!=='success')alerts.push('Backup service รายงานข้อผิดพลาด')
  if(p?.backup?.timer?.ActiveState && p.backup.timer.ActiveState!=='active')alerts.push('Backup timer ไม่ Active')
  if(p?.errors?.length)alerts.push(`Monitoring พบข้อผิดพลาด ${p.errors.length} รายการ`)
  const b=p?.backup?.files
  return <div className="vsm">
    <header className="vsm-head"><div><h2>สถานะเซิร์ฟเวอร์</h2><p>{p?.hostname||'Server'} · ข้อมูลล่าสุด {date(latest?.recorded_at)}</p></div><div className="vsm-actions"><span className={`vsm-pill ${!p||stale||latestError?'vsm-warn':'vsm-ok'}`}>{!p?'ยังไม่มีข้อมูล':stale?'ข้อมูลขาดการอัปเดต':latestError?'อ่านข้อมูลไม่สำเร็จ':'ข้อมูลเป็นปัจจุบัน'}</span><button onClick={()=>{setRevision(v=>v+1)}}>รีเฟรช</button></div></header>
    {latestError&&<p role="alert" className="vsm-message">{latestError}</p>}{loading&&!p&&<p>กำลังโหลดข้อมูล...</p>}
    {p&&<><div className="vsm-grid"><Tile title="CPU" value={pct(p.cpu?.used_percent)} percent={p.cpu?.used_percent} detail={`${p.cpu?.logical_cores??'—'} Logical cores · ${temp(p.cpu?.temperature_c)}`}/><Tile title="RAM" value={pct(p.memory?.used_percent)} percent={p.memory?.used_percent} detail={`${bytes(p.memory?.used_bytes)} / ${bytes(p.memory?.total_bytes)}`}/><Tile title="Swap" value={bytes(p.memory?.swap_used_bytes)} detail={`จาก ${bytes(p.memory?.swap_total_bytes)}`}/><Tile title="Uptime" value={uptime(p.uptime_seconds)} detail="เวลาทำงานสะสม"/><Disk title="SSD · Production" data={p.ssd} smart={p.smart?.ssd}/><Disk title="HDD · Backup" data={p.hdd_mounted?p.hdd:null} smart={p.smart?.hdd}/><Tile title="PostgreSQL Data" value={bytes(p.supabase?.database_bytes)} detail="รวม WAL และไฟล์ประกอบ"/><Tile title="Supabase Storage" value={bytes(p.supabase?.storage_bytes)} detail="รูปภาพและไฟล์แนบ"/><Tile title="Supabase ทั้งโฟลเดอร์" value={bytes(p.supabase?.total_bytes)} detail="ไม่รวม Docker images"/><Tile title="Docker" value={`${p.docker?.running??'—'} / ${p.docker?.total??'—'}`} detail="จำนวน Container ที่ทำงาน / ทั้งหมด"/></div>
    <div className="vsm-split"><section className="vsm-panel vsm-backup-panel"><h3>ระบบสำรองข้อมูล</h3><dl><dt>ผล Service ล่าสุด</dt><dd>{p.backup?.service?.Result||'—'}</dd><dt>Daily ล่าสุด</dt><dd>{b?.latest_daily||'—'}</dd><dt>รอบถัดไป (เวลาเซิร์ฟเวอร์)</dt><dd>{p.backup?.timer?.NextElapseUSecRealtime||'—'}</dd><dt>Timer</dt><dd>{p.backup?.timer?.ActiveState||'—'}</dd></dl><div className="vsm-counts">{[['Daily',b?.daily_count,30],['Weekly',b?.weekly_count,12],['Monthly',b?.monthly_count,12],['Manual',b?.manual_count,null]].map(([label,count,max])=><div key={label}><small>{label}</small><strong>{count??'—'}{max?` / ${max}`:''}</strong></div>)}</div></section>
    <section className="vsm-panel vsm-health-panel"><h3>สุขภาพดิสก์และการแจ้งเตือนบนหน้าเว็บ</h3><dl><dt>SSD อายุการเขียนคงเหลือโดยประมาณ</dt><dd>{p.smart?.ssd?.life_remaining_percent??'—'}{number(p.smart?.ssd?.life_remaining_percent)!==null?'%':''}</dd><dt>HDD Reallocated / Pending / Uncorrectable</dt><dd>{[p.smart?.hdd?.reallocated_sectors,p.smart?.hdd?.pending_sectors,p.smart?.hdd?.uncorrectable_sectors].map(v=>v??'—').join(' / ')}</dd><dt>SMART ตรวจล่าสุด</dt><dd>{date(p.smart?.recorded_at)}</dd></dl>{alerts.length?<ul className="vsm-message">{alerts.map(a=><li key={a}>{a}</li>)}</ul>:<p className={stale || latestError ? 'vsm-message' : 'vsm-clear'}>ไม่พบคำเตือนตามเงื่อนไขที่ตรวจวัดได้</p>}{stale&&<p className="vsm-message">ข้อมูลเก่า: ไม่ควรใช้ยืนยันสถานะปัจจุบัน</p>}</section></div></>}
    <div className="vsm-head"><h3>สถิติย้อนหลัง</h3><div className="vsm-actions">{[[1,'24 ชม.'],[7,'7 วัน'],[30,'30 วัน'],[365,'365 วัน']].map(([value,label])=><button key={value} className={days===value?'selected':''} aria-pressed={days===value} onClick={()=>{if(days!==value){setHistoryLoading(true);setDays(value)}}}>{label}</button>)}</div></div>
    {historyError&&<p role="alert" className="vsm-message">{historyError}</p>}{historyLoading&&<p>กำลังโหลดกราฟ...</p>}{history.days===days&&!historyLoading&&<div className="vsm-split"><Graph title="CPU และ RAM · ค่าเฉลี่ย" rows={history.rows} days={days} end={history.end} fixedMax={100} unit="%" series={[{key:'cpu',label:'CPU',color:'#60a5fa'},{key:'ram',label:'RAM',color:'#c084fc'}]}/><Graph title="การใช้พื้นที่ดิสก์ · ค่าเฉลี่ย" rows={history.rows} days={days} end={history.end} fixedMax={100} unit="%" series={[{key:'ssd',label:'SSD',color:'#2dd4bf'},{key:'hdd',label:'HDD',color:'#fbbf24'}]}/><Graph title="การเติบโตของข้อมูล · ค่าเฉลี่ย" rows={history.rows} days={days} end={history.end} unit=" GiB" series={[{key:'database_gib',label:'Database',color:'#818cf8'},{key:'storage_gib',label:'Storage',color:'#f472b6'}]}/><Graph title="อุณหภูมิ · ค่าเฉลี่ย" rows={history.rows} days={days} end={history.end} unit="°" series={[{key:'cpu_temp',label:'CPU',color:'#fb7185'},{key:'ssd_temp',label:'SSD',color:'#2dd4bf'},{key:'hdd_temp',label:'HDD',color:'#fbbf24'}]}/></div>}
    <p className="vsm-note">ข้อมูลย้อนหลังเป็นค่าเฉลี่ยเฉพาะช่วงที่มีข้อมูล ไม่เติมค่าที่ขาดหาย · แจ้งเตือนบนหน้านี้เท่านั้น ยังไม่ส่งข้อความออกภายนอก</p>
  </div>
}

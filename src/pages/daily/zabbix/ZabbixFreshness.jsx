import {useMemo} from 'react'
import {summarizeFreshness,formatDate} from './freshness'
const fmt=n=>n.toLocaleString('th-TH')
const label={fresh:'พบข้อมูล Sync ล่าสุด',stale:'ไม่มีข้อมูล Sync ใหม่ > 5 นาที',missing:'ยังไม่มีข้อมูล Sync',clock:'เวลา Sync ผิดปกติ'}
export default function ZabbixFreshness({rows,permitted,centerName,now,loadedAt,busy}){
 const data=useMemo(()=>summarizeFreshness(rows,permitted,now),[rows,permitted,now])
 const flagged=data.centers.filter(c=>c.status!=='fresh')
 const level=flagged.length||!data.centers.length?'warn':'ok'
 return <div className="zbx-freshness">
  <div className="zbx-freshness-grid">
   <div className="zbx-freshness-cell"><small>Sync เข้าฐานข้อมูลล่าสุด</small><strong>{formatDate(data.syncAt)}</strong><span className={'zbx-freshness-badge '+level}>{data.centers.length===1?label[data.centers[0].status]:data.centers.length?flagged.length?fmt(flagged.length)+' ศูนย์ต้องตรวจสอบ':'พบข้อมูล Sync ทุกศูนย์':'ไม่มีศูนย์ให้ตรวจสอบ'}</span></div>
   <div className="zbx-freshness-cell"><small>เวลาตรวจจริงล่าสุดจาก Zabbix</small><strong>{formatDate(data.observedAt)}</strong><span className="zbx-freshness-muted">เวลาจากต้นทาง ไม่ใช่เวลา Sync</span></div>
   <div className="zbx-freshness-cell"><small>ความสดของ Metric</small><strong className={data.stale||data.invalid?'zbx-freshness-warn':'zbx-freshness-ok'}>{fmt(data.fresh)} / {fmt(data.total)} รายการ</strong><span className="zbx-freshness-muted">เกิน 10 นาที {fmt(data.stale)} · ไม่สมบูรณ์ {fmt(data.invalid)}</span></div>
   <div className="zbx-freshness-cell"><small>หน้าเว็บอัปเดตล่าสุด</small><strong>{formatDate(loadedAt)}</strong><span className="zbx-freshness-muted">{busy?'กำลังดึงข้อมูล…':'รีเฟรชอัตโนมัติทุก 60 วินาทีหลังจบรอบ'}</span></div>
  </div>
  {(flagged.length>0||data.stale>0||data.invalid>0)&&<div className="zbx-freshness-warning" role="status">
   {flagged.length>0&&<span>{flagged.map(c=>centerName(c.id)+': '+label[c.status]).join(' · ')}. ไม่ยืนยันว่า Collector หยุดทำงาน</span>}
   {(data.stale>0||data.invalid>0)&&<span>มีข้อมูลตรวจวัดเก่าหรือไม่สมบูรณ์ ยังคงแสดงสถานะล่าสุดที่มีอยู่ ไม่ใช่การยืนยันสถานะปัจจุบัน</span>}
  </div>}
  {data.centers.length>1&&<div className="zbx-freshness-centers">{data.centers.map(c=><div key={c.id}><strong>{centerName(c.id)}</strong><span className={'zbx-freshness-badge '+(c.status==='fresh'?'ok':'warn')}>{label[c.status]}</span><small>{formatDate(c.syncAt)} · เก่า {fmt(c.stale)} Metric</small></div>)}</div>}
 </div>
}

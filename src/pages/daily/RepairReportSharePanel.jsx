import {useEffect,useRef,useState} from 'react'
import liff from '@line/liff'
import {Share2,Copy,ExternalLink,Trash2,RefreshCw,X} from 'lucide-react'
import {buildRepairFlex,createRepairSnapshot,fmtShareDate,listRepairShares,openExistingShare,revokeShare} from './repairReportShare'
import './RepairReportShare.css'

export default function RepairReportSharePanel({order,kinds,getPapers,render,onBusy,onClose,disabled}){
  const [rows,setRows]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [notice,setNotice]=useState(''),[progress,setProgress]=useState(''),[current,setCurrent]=useState(null)
  const [loading,setLoading]=useState(true)
  const lock=useRef(false),alive=useRef(true)
  async function refresh(){
    setLoading(true)
    try{const data=await listRepairShares(order.id);if(alive.current)setRows(data)}
    catch(e){if(alive.current)setError('โหลดรายการลิงก์ไม่สำเร็จ: '+e.message)}
    finally{if(alive.current)setLoading(false)}
  }
  useEffect(()=>{alive.current=true;refresh();return()=>{alive.current=false}},[order.id])
  const run=async(fn)=>{
    if(lock.current)return
    lock.current=true;setBusy(true);onBusy(true);setError('');setNotice('');setProgress('')
    try{await fn()}catch(e){setError(e?.message||String(e))}
    finally{lock.current=false;setBusy(false);onBusy(false);setProgress('')}
  }
  const prepare=()=>run(async()=>{
    if(disabled)return
    if(!window.confirm('รายงานจะเป็นสำเนาคงที่ เปิดได้โดยทุกคนที่มีลิงก์ อายุ 60 วัน ต้องการสร้างลิงก์ใช่หรือไม่?'))return
    const snapshot=await createRepairSnapshot({order,kinds,papers:getPapers(),render,onProgress:setProgress})
    setCurrent(snapshot);setNotice('สร้างลิงก์แล้ว กดแชร์ LINE หรือคัดลอกลิงก์ได้เลย')
    await refresh()
  })
  const send=()=>run(async()=>{
    if(!current)return
    if(Date.parse(current.manifest.expires_at)<=Date.now())throw new Error('ลิงก์หมดอายุแล้ว')
    const id=import.meta.env.VITE_LIFF_ID
    if(!id)throw new Error('ยังไม่ได้ตั้งค่า LIFF ให้ใช้คัดลอกลิงก์ส่ง LINE แทน')
    await liff.init({liffId:id})
    if(!liff.isLoggedIn()){
      setNotice('กรุณาเข้าสู่ระบบ LINE แล้วเปิดรายการแชร์นี้ใหม่ หรือคัดลอกลิงก์ส่งเอง')
      liff.login({redirectUri:window.location.href});return
    }
    if(!liff.isApiAvailable('shareTargetPicker'))throw new Error('LINE ยังไม่รองรับตัวเลือกผู้รับในเบราว์เซอร์นี้ ใช้คัดลอกลิงก์แทนได้')
    const result=await liff.shareTargetPicker([buildRepairFlex(current)],{isMultiple:true})
    setNotice(result?.status==='success'?'ส่ง Flex ให้ LINE แล้ว':'ยังไม่ได้ยืนยันส่ง สามารถกดแชร์อีกครั้งได้')
  })
  const copy=()=>run(async()=>{
    if(!navigator.clipboard?.writeText)throw new Error('เบราว์เซอร์ไม่รองรับการคัดลอกอัตโนมัติ กรุณาคัดลอกจากช่องลิงก์')
    await navigator.clipboard.writeText(current.link);setNotice('คัดลอกลิงก์แล้ว นำไปวางใน LINE ได้เลย')
  })
  const revoke=row=>run(async()=>{
    if(!window.confirm('ยกเลิกลิงก์นี้และลบไฟล์สำเนาทั้งหมด? ผู้รับจะเปิดลิงก์เดิมไม่ได้หลังลบสำเร็จ'))return
    if(current?.id===row.id)setCurrent(null)
    try{await revokeShare(row.id);setNotice('ยกเลิกลิงก์และลบไฟล์สำเนาแล้ว')}
    finally{await refresh()}
  })
  const open=row=>run(async()=>{setCurrent(await openExistingShare(row));setNotice('ลิงก์เดิมพร้อมเปิดดูหรือแชร์ซ้ำ โดยไม่ต่ออายุ')})
  return <section className="vss-share-panel" aria-label="แชร์รายงาน LINE Flex">
    <div className="vss-share-panel-head"><strong>แชร์ LINE Flex · {kinds.length} หน้า</strong><button type="button" disabled={busy} onClick={onClose}><X size={16}/> ปิด</button></div>
    <small>ผู้มีลิงก์เปิดดูได้ 60 วัน โดยไม่ต้องเข้าสู่ระบบ · เป็นสำเนา ณ เวลาที่สร้าง</small>
    <div className="vss-share-buttons">
      <button type="button" className="vss-share-primary" disabled={busy||disabled} onClick={prepare}>สร้างลิงก์{current?'ใหม่':''} (60 วัน)</button>
      {current&&<><button type="button" className="vss-share-line" disabled={busy} onClick={send}><Share2 size={16}/> แชร์ LINE</button>
      <button type="button" disabled={busy} onClick={copy}><Copy size={16}/> คัดลอกลิงก์</button>
      <a href={current.link} target="_blank" rel="noopener noreferrer"><ExternalLink size={16}/> เปิดรายงาน</a></>}
    </div>
    {current&&<input className="vss-share-link" readOnly value={current.link} aria-label="ลิงก์รายงาน" onFocus={e=>e.target.select()}/>}
    {progress&&<small role="status">{progress}</small>}{notice&&<small role="status">{notice}</small>}{error&&<small role="alert" className="vss-share-error">{error}</small>}
    <details className="vss-share-list"><summary>จัดการลิงก์ที่สร้างไว้ ({rows.length})</summary>
      <button type="button" disabled={busy||loading} onClick={refresh}><RefreshCw size={14}/> โหลดใหม่</button>
      {loading?<small>กำลังโหลด...</small>:!rows.length?<small>ยังไม่มีลิงก์</small>:rows.map(row=>{
        const expired=Date.parse(row.expires_at)<=Date.now()
        const status=row.status==='revoked'?'ยกเลิกแล้ว':row.status==='revoking'?'กำลังลบ':expired?'หมดอายุ':row.status==='ready'?'ใช้งานได้':'ยังสร้างไม่เสร็จ'
        return <div className="vss-share-row" key={row.id}><div><strong>{row.page_count} หน้า · {status}</strong><small>สร้าง {fmtShareDate(row.created_at)} · หมดอายุ {fmtShareDate(row.expires_at)}</small></div>
          {row.status==='ready'&&!expired&&<button type="button" disabled={busy} onClick={()=>open(row)}>ใช้ลิงก์เดิม</button>}
          {row.status!=='revoked'&&<button type="button" className="vss-share-danger" disabled={busy} onClick={()=>revoke(row)}><Trash2 size={14}/> ยกเลิก</button>}</div>
      })}
    </details>
  </section>
}

import { useEffect, useState } from 'react'
import liff from '@line/liff'
import App from '../../App'
import { buildRepairMobileLink, readRepairMobileIntent, repairMobileLiffId } from '../../lib/repairMobileLink'
// VSS_REPAIR_MOBILE_V14 — initialize at both LIFF redirect locations before opening VSS.
let initPromise
function initialize(){
 if(!initPromise)initPromise=(async()=>{
  const liffId=repairMobileLiffId()
  if(!liffId)throw new Error('ไม่พบ LIFF ID ของระบบ')
  // Do not call liff.login or enable automatic external browser login.
  await liff.init({liffId})
  if(!liff.isInClient())throw new Error('หน้านี้ยังไม่ได้เปิดใน LIFF Browser ของแอป LINE')
  if(!liff.isLoggedIn())throw new Error('LINE ยังไม่ยืนยันบัญชี กรุณาเปิดจากแอป LINE อีกครั้ง')
  return true
 })().catch(e=>{initPromise=null;throw e})
 return initPromise
}
export default function RepairMobileEntry(){
 const [entry,setEntry]=useState(null)
 const [error,setError]=useState('')
 useEffect(()=>{
  let live=true
  initialize().then(()=>{
   if(!live)return
   // Read parameters after the SDK finishes and preserve all LIFF-reserved parameters.
   const intent=readRepairMobileIntent(window.location.href)
   if(!intent)throw new Error('ไม่พบข้อมูลเปิดใบงาน กรุณากลับไปกดแชร์ใหม่')
   const url=new URL(window.location.href)
   if(url.searchParams.get('vss_repair_mobile')!=='1'){
    url.searchParams.set('vss_repair_mobile','1')
    if(intent.orderId)url.searchParams.set('vss_repair',intent.orderId)
    window.history.replaceState(window.history.state,'',url.href)
   }
   setEntry(intent)
  }).catch(e=>{if(live)setError(String(e?.message||e).replace(/https?:[^\s]+/g,'[URL]').slice(0,300))})
  return ()=>{live=false}
 },[])
 if(entry)return <App repairMobileMode mobileRepairLink={entry.orderId?entry:null}/>
 const retryUrl=buildRepairMobileLink(readRepairMobileIntent(window.location.href)?.orderId)
 return <div className="loading-page" style={{padding:24,textAlign:'center',gap:15}}>
  <strong>แชร์ใบแจ้งซ่อมผ่าน LINE มือถือ</strong>
  {error?<><p role="alert">{error}</p><p>ให้เปิดลิงก์ LIFF นี้ด้วยแอป LINE โดยตรง หากเบราว์เซอร์ไม่เปิดแอป ให้นำลิงก์ไปเปิดจากแชตของตัวเองใน LINE</p>
   {retryUrl&&<a href={retryUrl} style={{color:'#fff',background:'#168b55',padding:'12px 20px',borderRadius:8,textDecoration:'none'}}>เปิดใน LINE</a>}
  </>:<p>กำลังเชื่อมต่อ LINE...</p>}
 </div>
}

// VSS_REPAIR_SHARE_V10: dedicated LIFF handoff, no VSS or LINE browser login.
import {useEffect,useRef,useState} from 'react'
import {getRepairHandoff,initRepairLiff,isRepairLiffClient,readRepairHandoff,sendRepairFlexV10} from './repairReportShareV10'
import './RepairReportShare.css'

export default function RepairLineHandoff(){
 const [manifest,setManifest]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('')
 const lock=useRef(false)
 useEffect(()=>{
  let live=true
  const controller=new AbortController()
  const meta=document.querySelector('meta[name="referrer"]')||document.createElement('meta')
  meta.name='referrer';meta.content='no-referrer';if(!meta.parentNode)document.head.append(meta)
  ;(async()=>{
   try{
    // LIFF may redirect once with liff.state. Capture the scoped handoff before init.
    const handoff=getRepairHandoff()
    await initRepairLiff()
    if(!isRepairLiffClient())throw new Error('ยังไม่ได้เปิดในแอป LINE กรุณากลับไปเปิดผ่าน LINE มือถืออีกครั้ง')
    const data=await readRepairHandoff(getRepairHandoff()||handoff,controller.signal)
    if(live)setManifest(data)
   }catch(e){if(live)setError(String(e?.message||e).replace(/https?:[^\s]+/g,'[URL]'))}
  })()
  return()=>{live=false;controller.abort()}
 },[])
 const send=async()=>{
  if(lock.current||!manifest)return
  lock.current=true;setBusy(true);setError('');setNotice('')
  try{
   const result=await sendRepairFlexV10(manifest)
   setNotice(result==='accepted'?'LINE รับคำสั่งแชร์แล้ว กรุณาตรวจสอบในแชต':'ยังไม่มีการยืนยันส่ง')
  }catch(e){setError(String(e?.message||e).replace(/https?:[^\s]+/g,'[URL]'))}
  finally{lock.current=false;setBusy(false)}
 }
 return <main className="vss-share-viewer">
  <header className="vss-view-head"><div className="vss-view-brand">VISION</div><strong>แชร์ใบแจ้งซ่อม LINE</strong></header>
  <section className="vss-view-summary" style={{display:'block',maxWidth:520}}>
   {manifest?<><h1>{manifest.team}</h1><p>{manifest.ticket} · {manifest.pages.length} หน้า</p>
    <div className="vss-view-actions"><button type="button" disabled={busy} onClick={send} style={{background:'#168b55',color:'white',border:0,padding:'14px 20px',borderRadius:8,width:'100%',fontWeight:700,fontSize:16}}>{busy?'กำลังเปิด LINE...':'เลือกผู้รับ LINE'}</button></div></>:!error?<p>กำลังเปิด LINE...</p>:null}
   {error&&<p role="alert" style={{color:'#a30020'}}>{error}</p>}{notice&&<p role="status">{notice}</p>}
  </section>
 </main>
}

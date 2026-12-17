// CCTV_REQUESTS_LINE_LAYOUT_V1
// CCTV_REQUESTS_LINE_IMAGE_365_V1
// CCTV_REQUESTS_CASE_WORKFLOW_V1
import {useEffect,useRef,useState} from 'react'
import liff from '@line/liff'
import {Share2,FileImage} from 'lucide-react'
import {supabase} from '../../lib/supabase'
import { buildCctvCaseLink } from '../../lib/cctvCaseLink'
// CCTV_LINE_DEEP_LINK_V1
// CCTV_LINE_CARD_LAYOUT_V2
// CCTV_LINE_SIGNED_IMAGE_VIEW_V1
// CCTV_CASE_LAYOUT_LINE_FLAGS_V1
const SOURCE='cctv-request-assets'
const PREVIEW='cctv-request-line-previews'
const IMAGE_LINK_DAYS=365
const msg=e=>e?.message||String(e)
const dates=v=>{
  if(!v)return '-'
  const d=new Date(`${String(v).slice(0,10)}T12:00:00+07:00`)
  return Number.isNaN(d.getTime())?String(v):new Intl.DateTimeFormat('th-TH-u-ca-buddhist',{dateStyle:'medium',timeZone:'Asia/Bangkok'}).format(d)
}
const time=v=>v?`${String(v).slice(0,5).replace(':','.')} น.`:''
const text=(v,max=400)=>Array.from(String(v??'').trim()||'-').slice(0,max).join('')
// Only these two classification flags are shared with LINE recipients.
const LINE_CASE_FLAGS=[
 {key:'is_special',label:'คดีพิเศษ',color:'#D8B4FE',background:'#4C1D78',border:'#A855F7'},
 {key:'is_important',label:'คดีสำคัญ',color:'#FECACA',background:'#7F1D32',border:'#EF4444'},
]
const lineFlags=c=>LINE_CASE_FLAGS.filter(f=>c?.[f.key]===true)
const sameLineFlags=(a,b)=>LINE_CASE_FLAGS.every(f=>a?.[f.key]===b?.[f.key])
const validLineFlags=c=>LINE_CASE_FLAGS.every(f=>typeof c?.[f.key]==='boolean')
const headerRows=(c,names)=>[
 ['ใบคำร้อง',text(c.case_reference||c.case_number,200)],['ศูนย์',text(names[c.center_id]||c.center_id,200)],
]
const rows=(c,names)=>[
 ['วันเวลาเขียนคำร้อง',`${dates(c.record_date)} ${time(c.record_time)}`],
 ['วันเวลาเกิดเหตุ',`${dates(c.event_date)} ${time(c.event_time)}`],
 ['Operator',c.operator_name],['ประเภทเหตุ',({1:'เหตุการณ์ความไม่สงบ',2:'อุบัติเหตุ',3:'อาชญากรรม',4:'LPA/AI'})[c.event_type_code]],
 ['CCTV แห่งชาติ',c.national_cctv_unit],
 ['ที่มา',c.alarm_source],['IP กล้อง',c.camera_ip],['กล้อง',c.camera_name],
].map(([k,v])=>[k,k==='กล้อง'?(String(v??'').trim()||'-'):text(v,200)])

async function jpegPreview(blob,maxSide=1024){
  const source=URL.createObjectURL(blob)
  try{
    const img=new Image()
    img.src=source
    await img.decode()
    const longest=Math.max(img.naturalWidth,img.naturalHeight)
    const scale=Math.min(1,maxSide/longest)
    if(!Number.isFinite(scale)||!img.naturalWidth||!img.naturalHeight)throw new Error('ไม่สามารถอ่านภาพ')
    const canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale))
    const ctx=canvas.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(img,0,0,canvas.width,canvas.height)
    // Preserve the existing 2 MiB limit. Compress more only if necessary.
    let output=null
    for(const quality of [0.86,0.76,0.66,0.56,0.46]){
      output=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality))
      if(output&&output.size>0&&output.size<=2*1024*1024)break
    }
    if(!output||!output.size||output.size>2*1024*1024)throw new Error('สร้างภาพสำหรับ LINE ไม่สำเร็จ')
    return {blob:output,ratio:`${canvas.width}:${canvas.height}`,canEnlarge:longest>1024}
  }finally{URL.revokeObjectURL(source)}
}
function flex(c,names,images){
  const action={type:'uri',label:'เปิดเคส',uri:buildCctvCaseLink(c.id)}
  const tx=(value,extra={})=>({type:'text',text:String(value),wrap:true,...extra})
  const flags=lineFlags(c)
  const brand=flags.length?{type:'box',layout:'horizontal',spacing:'xs',alignItems:'center',contents:[
    tx('CCTV REQUESTS',{color:'#A5C9EE',size:'xxs',wrap:false,flex:0}),
    ...flags.map(f=>({type:'box',layout:'vertical',flex:0,backgroundColor:f.background,borderColor:f.border,borderWidth:'1px',cornerRadius:'3px',paddingAll:'2px',contents:[tx(f.label,{size:'xxs',color:f.color,weight:'bold',wrap:false,align:'center'})]})),
  ]}:tx('CCTV REQUESTS',{color:'#A5C9EE',size:'xs'})
  const body=rows(c,names).map(([k,v])=>({type:'box',layout:'horizontal',spacing:'sm',action,contents:[tx(k,{size:'xs',color:'#64748B',flex:4}),tx(k==='กล้อง'?v.replace(/\s+/g,' '):v,{size:'sm',color:'#172C45',flex:6,align:'end',...(k==='กล้อง'?{wrap:true,maxLines:2}:{})})]}))
  body.push({type:'separator',margin:'md'},tx('รายละเอียดเหตุการณ์',{size:'sm',weight:'bold',margin:'md',action}),tx(text(c.event_description,1500),{size:'sm',color:'#172C45',action}))
  if(images.length){
    body.push({type:'separator',margin:'md'},tx('ภาพประกอบเหตุการณ์',{size:'sm',weight:'bold',margin:'md',action}))
    for(let i=0;i<images.length;i+=2){
      body.push({type:'box',layout:'horizontal',spacing:'sm',margin:'sm',contents:images.slice(i,i+2).map(p=>({type:'image',url:p.url,size:'full',aspectRatio:'4:3',aspectMode:'cover',backgroundColor:'#E5E7EB',flex:1,action:{type:'uri',label:'ดูภาพใหญ่',uri:p.viewUrl}}))})
    }
    body.push(tx(`แตะภาพเพื่อดูภาพใหญ่ ไม่ต้องเข้าสู่ระบบ · ลิงก์ภาพมีอายุ ${IMAGE_LINK_DAYS} วัน`,{size:'xxs',color:'#64748B',margin:'md',action}))
  }
  return {type:'flex',altText:`ใบคำร้องขอดูภาพ ${text(c.case_reference||c.case_number,50)} · ${text(names[c.center_id],50)}`,contents:{type:'bubble',size:'mega',header:{type:'box',layout:'horizontal',backgroundColor:'#172C45',paddingAll:'16px',spacing:'md',action,contents:[
    {type:'box',layout:'vertical',flex:flags.length?7:6,spacing:'xs',contents:[brand,tx('ใบคำร้องขอดูภาพ',{color:'#FFFFFF',weight:'bold',size:'sm'})]},
    {type:'box',layout:'vertical',flex:flags.length?3:4,spacing:'xs',contents:headerRows(c,names).map(([k,v])=>tx(`${k} ${v}`,{size:'xs',color:'#FFFFFF',align:'end',weight:'bold'}))}
  ]},body:{type:'box',layout:'vertical',spacing:'sm',contents:body},footer:{type:'box',layout:'vertical',spacing:'sm',contents:[{type:'button',style:'primary',color:'#168B55',height:'sm',action:{...action,label:'เปิดเคสในระบบ'}},tx('เข้าสู่ระบบตามสิทธิ์ของบัญชี',{size:'xxs',color:'#64748B',align:'center',action})]}}}
}

export default function CctvRequestLineShare({caseId,centerNames,onClose}){
 const [record,setRecord]=useState(null),[files,setFiles]=useState([]),[selected,setSelected]=useState([])
 const [previews,setPreviews]=useState({}),[loading,setLoading]=useState(true),[sharing,setSharing]=useState(false)
 const [error,setError]=useState(''),[result,setResult]=useState('')
 const lock=useRef(false)
 useEffect(()=>{
   let cancelled=false;const urls=[]
   const load=async()=>{
    try{
     const {data:c,error:e}=await supabase.from('cr_cases_with_priority').select('*').eq('id',caseId).single()
     if(e)throw e
     if(!validLineFlags(c))throw new Error('อ่านสถานะคดีไม่สำเร็จ กรุณาตรวจสอบฐานข้อมูล')
     if(!['draft','submitted'].includes(c.status))throw new Error('เคสนี้ไม่สามารถแชร์ได้')
     const all=[];let offset=0
     while(!cancelled){
      const {data,error}=await supabase.from('cctv_request_files').select('id,case_id,file_name,file_type,storage_path,created_at').eq('case_id',caseId).in('file_type',['image','lpr_report']).order('created_at').order('id').range(offset,offset+99)
      if(error)throw error
      if(!data?.length)break
      all.push(...data);offset+=data.length
     }
     if(cancelled)return
     setRecord(c);setFiles(all);setSelected(all.length===1?[all[0].id]:[]);setLoading(false)
     let next=0
     await Promise.all(Array.from({length:Math.min(3,all.length)},async()=>{
       while(!cancelled&&next<all.length){
        const f=all[next++]
        try{
         const {data,error}=await supabase.storage.from(SOURCE).download(f.storage_path)
         if(error)throw error
         const p=await jpegPreview(data)
         if(cancelled)return
         const url=URL.createObjectURL(p.blob);urls.push(url)
         setPreviews(old=>({...old,[f.id]:{...p,url}}))
        }catch(e){if(!cancelled)setPreviews(old=>({...old,[f.id]:{error:msg(e)}}))}
       }
     }))
    }catch(e){if(!cancelled){setError(msg(e));setLoading(false)}}
   }
   load();return()=>{cancelled=true;urls.forEach(u=>URL.revokeObjectURL(u))}
 },[caseId])
 const choose=id=>{if(sharing)return;setSelected(old=>old.includes(id)?old.filter(x=>x!==id):old.length<4?[...old,id]:old)}
 const share=async()=>{
   if(lock.current||!record||selected.some(id=>!previews[id]?.blob))return
   lock.current=true;setSharing(true);setError('');setResult('')
   const paths=[];let pickerStarted=false
   try{
    const liffId=import.meta.env.VITE_LIFF_ID
    if(!liffId)throw new Error('ไม่พบ VITE_LIFF_ID')
    await liff.init({liffId})
    if(!liff.isLoggedIn()){liff.login({redirectUri:window.location.href});return}
    if(!liff.isApiAvailable('shareTargetPicker'))throw new Error('บัญชี LIFF ยังไม่รองรับ shareTargetPicker')
    const {data:fresh,error:ce}=await supabase.from('cr_cases_with_priority').select('*').eq('id',caseId).single()
    if(ce)throw ce
    if(!validLineFlags(fresh)||!sameLineFlags(fresh,record))throw new Error('สถานะคดีเปลี่ยนแล้ว กรุณาปิดและเปิดหน้าต่างแชร์ใหม่')
    if(fresh.status!==record.status||JSON.stringify(headerRows(fresh,centerNames))!==JSON.stringify(headerRows(record,centerNames))||JSON.stringify(rows(fresh,centerNames))!==JSON.stringify(rows(record,centerNames))||fresh.event_description!==record.event_description||fresh.cr_edit_revision!==record.cr_edit_revision)throw new Error('ข้อมูลเคสเปลี่ยนแล้ว กรุณาปิดและเปิดหน้าต่างแชร์ใหม่')
    buildCctvCaseLink(caseId)
    const images=[]
    if(selected.length){
      const {data:{user},error:ue}=await supabase.auth.getUser()
      if(ue||!user)throw ue||new Error('กรุณาเข้าสู่ระบบใหม่')
      const {data:current,error:fe}=await supabase.from('cctv_request_files').select('id,storage_path,file_type').eq('case_id',caseId).in('id',selected)
      if(fe)throw fe
      if(current.length!==selected.length||selected.some(id=>!current.some(f=>f.id===id&&f.storage_path===files.find(x=>x.id===id)?.storage_path)))throw new Error('หลักฐานเปลี่ยนแล้ว กรุณาเปิดหน้าต่างแชร์ใหม่')
      // Both URLs are signed copies in the existing private LINE preview bucket.
      // Never issue an anonymous link to the original evidence bucket.
      const publishSharedJpeg=async(id,blob)=>{
        const path=`${user.id}/${caseId}/${id}/${crypto.randomUUID()}.jpg`
        const {error:up}=await supabase.storage.from(PREVIEW).upload(path,blob,{contentType:'image/jpeg',cacheControl:'3600',upsert:false})
        if(up)throw up
        paths.push(path)
        const {data,error:se}=await supabase.storage.from(PREVIEW).createSignedUrl(path,IMAGE_LINK_DAYS*86400)
        if(se)throw se
        const url=data?.signedUrl
        if(!url||new URL(url).protocol!=='https:'||url.length>2000)throw new Error('LINE ต้องใช้ HTTPS URL ที่เข้าถึงได้จากภายนอก')
        return url
      }
      for(const id of selected){
        const preview=previews[id]
        const url=await publishSharedJpeg(id,preview.blob)
        let viewUrl=url
        if(preview.canEnlarge){
          const file=current.find(f=>f.id===id)
          const {data:original,error:readError}=await supabase.storage.from(SOURCE).download(file.storage_path)
          if(readError||!original)throw new Error('อ่านภาพสำหรับเปิดดูขนาดใหญ่ไม่สำเร็จ')
          // LINE Flex itself stays at 1024 px; the opened image is at most 2048 px.
          const large=await jpegPreview(original,2048)
          viewUrl=await publishSharedJpeg(id,large.blob)
        }
        images.push({url,viewUrl,id})
      }
    }
    // Recheck flags after image preparation, before opening LINE recipient picker.
    const {data:latestFlags,error:flagError}=await supabase.from('cr_cases_with_priority').select('id,status,is_special,is_important').eq('id',caseId).single()
    if(flagError)throw flagError
    if(!validLineFlags(latestFlags)||latestFlags.status!==fresh.status||!sameLineFlags(latestFlags,fresh))throw new Error('สถานะคดีเปลี่ยนระหว่างจัดเตรียม กรุณาเปิดหน้าต่างแชร์ใหม่')
    pickerStarted=true
    const outcome=await liff.shareTargetPicker([flex(fresh,centerNames,images)],{isMultiple:true})
    if(outcome?.status==='success')setResult('แชร์ LINE สำเร็จ')
    else setResult('ปิดหน้าต่างเลือกผู้รับแล้ว (LINE ไม่ได้ยืนยันการส่ง)')
   }catch(e){
    if(!pickerStarted&&paths.length){try{await supabase.storage.from(PREVIEW).remove(paths)}catch{}}
    setError(msg(e))
   }finally{lock.current=false;setSharing(false)}
 }
 return <div className="cr-evidence-overlay cr-line-overlay" onMouseDown={()=>{if(!lock.current)onClose()}}>
 <section className="cr-evidence-dialog cr-line-dialog" role="dialog" aria-modal="true" aria-label="แชร์ LINE รายเคส" onMouseDown={e=>e.stopPropagation()}>
  <div className="cr-evidence-head"><strong>แชร์ LINE รายเคส</strong><button type="button" className="cr-btn" disabled={sharing} onClick={onClose}>ปิด ✕</button></div>
  <div className="cr-line-scroll">
   {loading&&<p>กำลังอ่านข้อมูลและหลักฐาน...</p>}{error&&<div className="cr-error" role="alert">{error}</div>}
   {result&&<p className="cr-note">{result}</p>}
   {record&&<><h3>เลือกภาพประกอบ (สูงสุด 4 ภาพ)</h3>
    <p className="cr-muted">{selected.length}/4 ภาพ · เรียงตามลำดับที่เลือก · ไม่บังคับแนบภาพ</p>
    <div className="cr-line-choices">{files.map(f=>{const p=previews[f.id],i=selected.indexOf(f.id);return <button type="button" key={f.id} className={`cr-line-choice ${i>=0?'is-selected':''}`} disabled={sharing||(!p?.blob&&i<0)||(i<0&&selected.length>=4)} onClick={()=>choose(f.id)}>
      <span>{i>=0?`✓ ภาพที่ ${i+1}`:'□ เลือกภาพ'}</span>{p?.url?<img src={p.url} alt={f.file_name}/>:<div className="cr-line-placeholder"><FileImage size={24}/>{p?.error?'เปิดภาพไม่ได้':'กำลังโหลด'}</div>}<small>{f.file_name}</small></button>})}</div>
    {!files.length&&<p className="cr-muted">ไม่มีไฟล์รูปภาพในเคสนี้</p>}
    <div className="cr-actions"><button type="button" className="cr-btn" disabled={sharing||!selected.length} onClick={()=>setSelected([])}>ล้างการเลือก</button></div>
    <h3>พรีวิวข้อความ LINE</h3>
    <div className="cr-line-card"><header style={{display:'grid',gridTemplateColumns:lineFlags(record).length?'minmax(0,7fr) minmax(0,3fr)':'minmax(0,3fr) minmax(0,2fr)',alignItems:'start',gap:12}}>
      <div style={{display:'flex',flexDirection:'column',gap:6,minWidth:0}}><div style={{display:'flex',alignItems:'center',flexWrap:'wrap',gap:4,minWidth:0}}><small style={{fontSize:lineFlags(record).length?10:undefined,whiteSpace:'nowrap'}}>CCTV REQUESTS</small>{lineFlags(record).map(f=><span key={f.key} style={{fontSize:10,lineHeight:1.2,fontWeight:700,color:f.color,background:f.background,border:`1px solid ${f.border}`,borderRadius:3,padding:'2px 3px',whiteSpace:'nowrap'}}>{f.label}</span>)}</div><strong style={{fontSize:14}}>ใบคำร้องขอดูภาพ</strong></div>
      <div style={{display:'flex',flexDirection:'column',gap:6,textAlign:'right',minWidth:0,fontSize:12,overflowWrap:'anywhere'}}>{headerRows(record,centerNames).map(([k,v])=><strong key={k}>{k} {v}</strong>)}</div>
    </header><div className="cr-line-card-body">
    {rows(record,centerNames).map(([k,v])=><div className="cr-line-kv" key={k}><span>{k}</span><b title={k==='กล้อง'?v:undefined} style={k==='กล้อง'?{display:'-webkit-box',WebkitLineClamp:2,WebkitBoxOrient:'vertical',minWidth:0,whiteSpace:'normal',overflow:'hidden',overflowWrap:'anywhere',textOverflow:'ellipsis',cursor:'help'}:undefined}>{v}</b></div>)}<hr/><b>รายละเอียดเหตุการณ์</b><p>{text(record.event_description,1500)}</p>
    {selected.length>0&&<><b>ภาพประกอบเหตุการณ์</b><div className="cr-line-preview-images">{selected.map(id=>previews[id]?.url?<img key={id} src={previews[id].url} alt="ภาพที่เลือก"/>:<div key={id} className="cr-line-placeholder">กำลังโหลด / เปิดไม่ได้</div>)}</div><small>แตะภาพเพื่อดูภาพใหญ่ ไม่ต้องเข้าสู่ระบบ · ลิงก์ภาพมีอายุ {IMAGE_LINK_DAYS} วัน</small></>}
    <div style={{background:'#168b55',color:'#fff',textAlign:'center',padding:'10px',borderRadius:8,marginTop:12,fontWeight:700}}>เปิดเคสในระบบ</div>
    <small style={{display:'block',textAlign:'center',marginTop:5}}>เข้าสู่ระบบตามสิทธิ์ของบัญชี</small>
    </div></div>
    {!!selected.length&&<p className="cr-muted" style={{margin:'8px 0',fontSize:12}}>เมื่อแชร์ ผู้ที่มีลิงก์จะเปิดดูภาพที่เลือกได้โดยไม่ต้องเข้าสู่ระบบ {IMAGE_LINK_DAYS} วัน · ภาพเปิดดูสูงสุด 2,048 พิกเซล · โปรดตรวจภาพและแชร์เฉพาะกลุ่มที่ได้รับอนุญาต</p>}
   </>}
  </div>
  <div className="cr-evidence-footer"><button type="button" className="cr-btn cr-line-button" disabled={!record||loading||sharing||selected.some(id=>!previews[id]?.blob)} onClick={share}><Share2 size={16}/>{sharing?'กำลังจัดเตรียม LINE...':selected.length?`แชร์ LINE พร้อม ${selected.length} ภาพ`:'แชร์ LINE เฉพาะข้อความ'}</button></div>
 </section></div>
}

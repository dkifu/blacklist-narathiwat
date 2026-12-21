// VSS_REPAIR_CENTER_EVIDENCE_V5
import {useEffect,useRef,useState} from 'react'
import {Upload,Save,Trash2,RefreshCw,ArrowUp,ArrowDown,MonitorCheck} from 'lucide-react'
import {supabase} from '../../lib/supabase'
import visionLogo from '../../assets/vision-logo.png'
import './CenterRepairEvidence.css'

const BUCKET='cctv-repair-center-evidence'
const TABLE='cctv_repair_center_evidence'
const MAX=8, LIMIT=10*1024*1024
const errorText=e=>e?.message||String(e)
const rpc=async(name,args)=>{
  const {data,error}=await supabase.rpc('vss_center_evidence_'+name,args)
  if(error)throw error
  return data
}
async function listRows(orderId,onlyReady=false){
  let q=supabase.from(TABLE).select('*').eq('order_id',orderId).order('position')
  if(onlyReady)q=q.eq('state','ready')
  const {data,error}=await q
  if(error)throw error
  return data||[]
}
const toBlob=(canvas,type,quality)=>new Promise((resolve,reject)=>
  canvas.toBlob(b=>b?resolve(b):reject(new Error('แปลงภาพไม่สำเร็จ')),type,quality))
async function prepareImage(file){
  if(!file?.size||file.size>35*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))
    throw new Error('ใช้ภาพ PNG, JPG หรือ WebP ขนาดไม่เกิน 35 MB')
  const url=URL.createObjectURL(file)
  try{
    const img=new Image();img.src=url;await img.decode()
    if(!img.naturalWidth||!img.naturalHeight||img.naturalWidth*img.naturalHeight>60000000)throw new Error('ขนาดภาพไม่รองรับ')
    const k=Math.min(1,4096/Math.max(img.naturalWidth,img.naturalHeight))
    const c=document.createElement('canvas')
    c.width=Math.max(1,Math.round(img.naturalWidth*k));c.height=Math.max(1,Math.round(img.naturalHeight*k))
    const ctx=c.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height)
    ctx.drawImage(img,0,0,c.width,c.height)
    let blob=await toBlob(c,'image/png')
    for(const q of [.96,.9,.8]){
      if(blob.size<=LIMIT)break
      blob=await toBlob(c,'image/jpeg',q)
    }
    if(blob.size>LIMIT)throw new Error('ภาพหลังแปลงเกิน 10 MB')
    return {id:crypto.randomUUID(),blob,width:c.width,height:c.height,preview:URL.createObjectURL(blob)}
  }finally{URL.revokeObjectURL(url)}
}

export default function CenterRepairEvidence({order,editable=false,deletable=editable}){
  const [rows,setRows]=useState([]),[urls,setUrls]=useState({}),[staged,setStaged]=useState([])
  const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [dragging,setDragging]=useState(false)
  const input=useRef(null),drop=useRef(null),alive=useRef(false),lock=useRef(false),previews=useRef(new Set()),seq=useRef(0)
  const orderId=order.id
  const args=id=>({p_order_id:orderId,p_id:id})
  const free=url=>{URL.revokeObjectURL(url);previews.current.delete(url)}
  const reload=async()=>{
    const n=++seq.current
    if(alive.current)setLoading(true)
    try{
      const list=await listRows(orderId)
      const ready=list.filter(p=>p.state==='ready')
      const signed={}
      if(ready.length){
        const {data,error}=await supabase.storage.from(BUCKET).createSignedUrls(ready.map(p=>p.storage_path),900)
        if(error)throw error
        for(const x of data||[])if(x.signedUrl)signed[x.path]=x.signedUrl
      }
      if(alive.current&&n===seq.current){setRows(list);setUrls(signed)}
    }catch(e){if(alive.current&&n===seq.current)setError(errorText(e))}
    finally{if(alive.current&&n===seq.current)setLoading(false)}
  }
  useEffect(()=>{
    alive.current=true;reload()
    return ()=>{alive.current=false;seq.current++;for(const u of previews.current)URL.revokeObjectURL(u);previews.current.clear()}
  },[orderId])
  const run=async(fn)=>{
    if((!editable&&!deletable)||lock.current||loading)return
    lock.current=true;setBusy(true);setError('');setNotice('')
    try{await fn()}catch(e){if(alive.current)setError(errorText(e))}
    finally{lock.current=false;if(alive.current)setBusy(false)}
  }
  const occupied=new Set([...rows.map(p=>p.id),...staged.map(p=>p.id)]).size
  const addFiles=files=>run(async()=>{
    if(!files.length)return
    if(files.length>MAX-occupied)throw new Error('เพิ่มได้อีก '+(MAX-occupied)+' ภาพ (รวมภาพค้างและรอบันทึก)')
    const failures=[]
    for(const f of files){
      try{
        const p=await prepareImage(f)
        if(!alive.current){URL.revokeObjectURL(p.preview);return}
        previews.current.add(p.preview);setStaged(old=>[...old,p])
      }catch(e){failures.push(errorText(e))}
    }
    if(failures.length)throw new Error(failures.join(' / '))
  })
  const save=()=>run(async()=>{
    const failures=[]
    for(const p of staged){
      if(!alive.current)break
      try{
        const path=await rpc('begin',{...args(p.id),p_mime:p.blob.type,p_width:p.width,p_height:p.height,p_bytes:p.blob.size})
        let uploadError
        try{const {error}=await supabase.storage.from(BUCKET).upload(path,p.blob,{contentType:p.blob.type,upsert:false});uploadError=error}
        catch(e){uploadError=e}
        try{if(await rpc('finish',args(p.id))!==true)throw new Error('ไม่ได้ยืนยันไฟล์')}
        catch(e){throw uploadError||e}
        if(alive.current){free(p.preview);setStaged(old=>old.filter(x=>x.id!==p.id))}
      }catch(e){failures.push(errorText(e))}
    }
    await reload()
    if(failures.length)throw new Error('บางภาพยังไม่ได้บันทึก: '+failures.join(' / '))
    if(alive.current)setNotice('บันทึกหลักฐาน สภ. แล้ว')
  })
  const remove=p=>run(async()=>{
    if(p.state!=='removed'&&!window.confirm('ลบหลักฐานภาพนี้ถาวร?'))return
    try{
      const path=await rpc('remove',args(p.id))
      const local=staged.find(x=>x.id===p.id)
      if(local){free(local.preview);setStaged(old=>old.filter(x=>x.id!==p.id))}
      let storageError
      try{const {error}=await supabase.storage.from(BUCKET).remove([path]);storageError=error}catch(e){storageError=e}
      try{if(await rpc('purge',args(p.id))!==true)throw new Error('ไม่ยืนยันการลบ')}
      catch(e){throw new Error('ลบไม่ครบ กรุณาลบซ้ำ: '+errorText(storageError||e))}
      if(alive.current)setNotice('ลบหลักฐานถาวรแล้ว')
    }finally{await reload()}
  })
  const finish=p=>run(async()=>{await rpc('finish',args(p.id));await reload()})
  const ready=rows.filter(p=>p.state==='ready')
  const move=(index,by)=>run(async()=>{
    const ids=ready.map(x=>x.id),dst=index+by
    if(dst<0||dst>=ids.length)return
    ;[ids[index],ids[dst]]=[ids[dst],ids[index]]
    try{await rpc('reorder',{p_order_id:orderId,p_ids:ids})}finally{await reload()}
  })
  const handlePaste=e=>{
    if(!editable)return
    const fs=Array.from(e.clipboardData?.items||[]).filter(i=>i.kind==='file'&&i.type.startsWith('image/')).map(i=>i.getAsFile()).filter(Boolean)
    if(fs.length){e.preventDefault();addFiles(fs)}
  }
  return <section className="vss-ce-panel" onPaste={handlePaste}>
    <div className="vss-ce-header"><h4><MonitorCheck size={19}/> หลักฐานจาก สภ. ({ready.length}/8 ภาพ)</h4>
      <button type="button" disabled={busy||loading} onClick={()=>{setError('');reload()}}><RefreshCw size={15}/> โหลดใหม่</button></div>
    {error&&<div role="alert" className="vss-ce-error">{error}</div>}
    {notice&&<div role="status" className="vss-ce-notice">{notice}</div>}
    {editable&&<>
      <div ref={drop} tabIndex={0} className={'vss-ce-drop'+(dragging?' dragging':'')}
        onClick={()=>drop.current?.focus()} onDragOver={e=>{e.preventDefault();setDragging(true)}}
        onDragLeave={()=>setDragging(false)} onDrop={e=>{e.preventDefault();setDragging(false);addFiles(Array.from(e.dataTransfer.files||[]))}}>
        <Upload size={26}/><strong>ลากภาพจากกล้อง CCTV มาวาง</strong>
        <small>คลิกพื้นที่นี้แล้วกด Ctrl + V เพื่อวางภาพ หรือเลือกไฟล์ (PNG, JPG, WebP)</small>
        <button type="button" className="vss-ce-primary" disabled={busy||loading||occupied>=MAX} onClick={e=>{e.stopPropagation();input.current?.click()}}>เลือกไฟล์ภาพ</button>
        <small>เหลือ {MAX-occupied} ภาพ · สูงสุด 8 ภาพต่อใบงาน</small>
      </div>
      <input hidden ref={input} type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={e=>{const fs=Array.from(e.target.files||[]);e.target.value='';addFiles(fs)}}/>
      {!!staged.length&&<>
        <strong>ตรวจสอบภาพก่อนบันทึก ({staged.length})</strong>
        <div className="vss-ce-grid">{staged.map(p=><div className="vss-ce-card" key={p.id}>
          <img src={p.preview} alt="ภาพรอบันทึก"/>
          <button type="button" disabled={busy||rows.some(x=>x.id===p.id)} onClick={()=>{free(p.preview);setStaged(old=>old.filter(x=>x.id!==p.id))}}>นำออก</button>
        </div>)}</div>
        <button type="button" className="vss-ce-primary" disabled={busy||loading} onClick={save}><Save size={18}/> บันทึกภาพหลักฐาน ({staged.length})</button>
      </>}
      {busy&&<small role="status">กำลังประมวลผล กรุณารอ…</small>}
    </>}
    {loading?<small>กำลังโหลดหลักฐานจาก สภ.…</small>:<>
      {!ready.length&&<small>ยังไม่มีหลักฐานภาพจาก สภ.</small>}
      <div className="vss-ce-grid">
        {rows.map(p=>{
          const i=ready.findIndex(x=>x.id===p.id)
          return <div className="vss-ce-card" key={p.id}>
            {p.state==='ready'?<>{urls[p.storage_path]?<a href={urls[p.storage_path]} target="_blank" rel="noreferrer"><img src={urls[p.storage_path]} alt={'หลักฐาน CCTV '+(i+1)}/></a>:<small>เปิดภาพไม่สำเร็จ กรุณาโหลดใหม่</small>}<small>ภาพที่ {i+1}</small></>:<small>{p.state==='removed'?'ลบไฟล์ค้าง':'อัปโหลดค้าง'}</small>}
            {(editable||deletable)&&<div className="vss-ce-card-actions">
              {editable&&p.state==='ready'&&<><button type="button" disabled={busy||i===0} onClick={()=>move(i,-1)} title="เลื่อนขึ้น" aria-label="เลื่อนขึ้น"><ArrowUp size={16}/></button>
                <button type="button" disabled={busy||i===ready.length-1} onClick={()=>move(i,1)} title="เลื่อนลง" aria-label="เลื่อนลง"><ArrowDown size={16}/></button></>}
              {editable&&p.state==='pending'&&<button type="button" disabled={busy} onClick={()=>finish(p)}>ยืนยันไฟล์ค้าง</button>}
              {deletable&&<button type="button" className="vss-ce-delete" disabled={busy} onClick={()=>remove(p)}><Trash2 size={16}/> {p.state==='removed'?'ลองลบอีกครั้ง':'ลบ'}</button>}
            </div>}
          </div>
        })}
      </div>
    </>}
  </section>
}

export function useCenterEvidence(orderId,status){
  const [state,setState]=useState({id:null,loading:true,error:'',photos:[]})
  useEffect(()=>{
    let live=true;const urls=[]
    const cleanup=()=>urls.splice(0).forEach(u=>URL.revokeObjectURL(u))
    setState({id:orderId,loading:!!orderId&&status!=='draft',error:'',photos:[]})
    if(!orderId||status==='draft')return ()=>{live=false;cleanup()}
    ;(async()=>{
      try{
        const rows=await listRows(orderId,true)
        const photos=[]
        for(const p of rows){
          const {data,error}=await supabase.storage.from(BUCKET).download(p.storage_path)
          if(error||!data)throw error||new Error('โหลดภาพ สภ. ไม่สำเร็จ')
          if(!live)return
          const src=URL.createObjectURL(data);urls.push(src)
          const img=new Image();img.src=src;await img.decode()
          if(!live)return
          photos.push({...p,src,width:img.naturalWidth,height:img.naturalHeight})
        }
        if(live)setState({id:orderId,loading:false,error:'',photos})
      }catch(e){if(live){cleanup();setState({id:orderId,loading:false,error:errorText(e),photos:[]})}}
    })()
    return ()=>{live=false;cleanup()}
  },[orderId,status])
  return state.id===orderId?state:{loading:true,error:'',photos:[]}
}

export function centerEvidenceGrid(count){
  return {columns:count<=2?1:2,rows:count<=2?count:Math.ceil(count/2)}
}

export function CenterEvidenceReport({paperRef,order,submitted,photos,pageNumber}){
  const {columns,rows}=centerEvidenceGrid(photos.length)
  return <article ref={paperRef} className="rp-paper rp-repair-photo-report rp-center-evidence-report">
    <header className="rp-doc-header">
      <div className="rp-doc-brand">
        <img className="rp-doc-logo" src={visionLogo} alt="VISION AND SECURITY SYSTEM"/>
        <div className="rp-doc-title">
          <h1>ใบแจ้งซ่อมระบบกล้องโทรทัศน์วงจรปิด</h1>
          <p>โครงการติดตั้งระบบป้องกันความปลอดภัยในเขตเมือง ระยะที่ 2<br/> ด้วยระบบกล้องโทรทัศน์ วงจรปิด ( CCTV ) ในพื้นที่ 6 อำเภอ</p>
        </div>
      </div>
      <div className="rp-doc-meta">
        <div><b>เลขที่ใบงาน</b><span>{order.ticket_no||'-'}</span></div>
        <div><b>ศูนย์ผู้แจ้ง</b><span>{order.center_name_snapshot||'-'}</span></div>
        <div><b>วันที่รายงาน</b><span>{submitted.date||'-'}</span></div>
        <div><b>เวลาที่รายงาน</b><span>{submitted.time?submitted.time+' น.':'-'}</span></div>
      </div>
    </header>
    <h2 className="rp-section-title">{pageNumber===3?'6':'5'}. หลักฐานภาพจากกล้อง CCTV หลังการซ่อม (สภ.)</h2>
    <div className="rp-ce-grid" style={{gridTemplateColumns:'repeat('+columns+',minmax(0,1fr))',gridTemplateRows:'repeat('+rows+',minmax(0,1fr))'}}>
      {photos.map((p,i)=><div className="rp-photo-cell" key={p.id} style={columns===2&&photos.length%2===1&&i===photos.length-1?{gridColumn:'1 / -1'}:undefined}><img src={p.src} alt={'ภาพจาก สภ. '+(i+1)}/></div>)}
    </div>
    <div className="rp-photo-page-number">หน้า {pageNumber}</div>
  </article>
}

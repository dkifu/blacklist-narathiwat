// VSS_REPAIR_PHOTOS_V1
import { useEffect, useRef, useState } from 'react'
import { Camera, Upload, Save, RefreshCw, Check } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { PHOTO_BUCKET, decodeRepairFile, exifTime, drawScaled, currentRepairFix, formatRepairTime,
  reverseRepairLocation, stampRepairPhoto } from './vssRepairPhoto'
import './RepairPhotoPanel.css'

const rpc = async (name, params) => {
  const {data,error}=await supabase.rpc(name,params)
  if(error) throw error
  return data
}
const label = phase => phase==='before'?'ก่อนซ่อม':'หลังซ่อม'
const errText = e => e?.message || String(e)
async function readPhotos(id) {
  let results=[]
  for(let start=0;;start+=200) {
    const {data,error}=await supabase.from('cctv_repair_photos').select('*').eq('order_id',id)
      .order('created_at').order('id').range(start,start+199)
    if(error) throw error
    results=results.concat(data||[])
    if(!data || data.length<200) return results
  }
}
export default function RepairPhotoPanel({order,units=[],editable=false}) {
  const [photos,setPhotos]=useState([])
  const [urls,setUrls]=useState({})
  const [revision,setRevision]=useState(0)
  const [saved,setSaved]=useState({before:[],after:[]})
  const [picks,setPicks]=useState({before:[],after:[]})
  const [waiting,setWaiting]=useState(false) // VSS_REPAIR_PHOTOS_V3
  // VSS_REPAIR_PHOTOS_V4 — synchronous phase at shutter; React state for UI.
  const [phase,setPhaseState]=useState('before')
  const phaseRef=useRef('before')
  const [capturePhase,setCapturePhase]=useState(null)
  const setPhase=next=>{
    phaseRef.current=next
    setPhaseState(next)
  }
  const [unit,setUnit]=useState('')
  const [pending,setPending]=useState([])
  const [busy,setBusy]=useState(false)
  const [loading,setLoading]=useState(true)
  const [camera,setCamera]=useState(false)
  const [notice,setNotice]=useState('')
  const [error,setError]=useState('')
  const input=useRef(null),video=useRef(null),stream=useRef(null),alive=useRef(false),lock=useRef(false),previewUrls=useRef(new Set()),loadSeq=useRef(0)
  const orderId=order.id
  function stopCamera(){
    stream.current?.getTracks().forEach(t=>t.stop())
    stream.current=null
    if(alive.current)setCamera(false)
  }
  function freePreview(url){if(url){URL.revokeObjectURL(url);previewUrls.current.delete(url)}}
  const reload=async()=>{
    const seq=++loadSeq.current
    if(alive.current){setLoading(true);setError('')}
    try {
      const [list,res]=await Promise.all([
        readPhotos(orderId),
        supabase.from('cctv_repair_photo_reports').select('*').eq('order_id',orderId).maybeSingle()
      ])
      if(res.error) throw res.error
      const signed={}
      const ready=list.filter(p=>p.state==='ready')
      for(let i=0;i<ready.length;i+=40) {
        const paths=ready.slice(i,i+40).map(p=>p.storage_path)
        const {data,error}=await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(paths,900)
        if(error)throw error
        for(const v of data||[]) if(v.signedUrl) signed[v.path]=v.signedUrl
      }
      if(!alive.current||seq!==loadSeq.current)return
      const selection={before:res.data?.before_ids||[],after:res.data?.after_ids||[]}
      setPhotos(list);setUrls(signed);setRevision(res.data?.revision||0);setSaved(selection);setPicks(selection)
      setWaiting(res.data?.waiting_for_new_photo===true)
    }catch(e){if(alive.current&&seq===loadSeq.current)setError(errText(e))}
    finally {if(alive.current&&seq===loadSeq.current)setLoading(false)}
  }
  useEffect(()=>{
    alive.current=true;reload()
    const onHidden=()=>{if(document.hidden)stopCamera()}
    document.addEventListener('visibilitychange',onHidden)
    return ()=>{document.removeEventListener('visibilitychange',onHidden);alive.current=false;loadSeq.current++;stopCamera();for(const url of previewUrls.current) URL.revokeObjectURL(url);previewUrls.current.clear()}
    // parent uses key=order.id; this component's order cannot change during a task.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[orderId])
  useEffect(()=>{
    if(camera&&video.current&&stream.current){
      video.current.srcObject=stream.current
      video.current.play().catch(e=>alive.current&&setError('เปิดภาพกล้องไม่สำเร็จ: '+errText(e)))
    }
  },[camera])
  const run=async fn=>{
    if(lock.current || !editable)return
    lock.current=true;setBusy(true);setError('');setNotice('')
    try{await fn()}catch(e){if(alive.current)setError(errText(e))}
    finally{lock.current=false;if(alive.current)setBusy(false)}
  }
  const startCamera=()=>run(async()=>{
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('เว็บหรือเบราว์เซอร์นี้เปิดกล้องไม่ได้ กรุณาเปิด HTTPS ผ่าน Chrome หรือ Safari')
    stopCamera()
    const s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}}})
    if(!alive.current){s.getTracks().forEach(t=>t.stop());return}
    stream.current=s;setCamera(true)
  })
  const stage=async(canvas,meta)=>{
    let location=null
    try {location=await reverseRepairLocation(meta.latitude,meta.longitude)} catch { /* show unavailable, preserve coordinates */ }
    meta={...meta,locationName:location,locationSource:location?'reverse':'unavailable'}
    const stamped=await stampRepairPhoto(canvas,meta)
    if(!alive.current)return
    const preview=URL.createObjectURL(stamped.blob);previewUrls.current.add(preview)
    setPending(old=>[...old,{key:crypto.randomUUID(),canvas,meta,stamped,preview,manual:''}])
  }
  const capture=()=>run(async()=>{
    if(pending.length>=10)throw new Error('บันทึกภาพชุดนี้ก่อนถ่ายเพิ่ม')
    const v=video.current
    if(!v||!v.videoWidth)throw new Error('รอกล้องพร้อมก่อนถ่ายภาพ')
    // Freeze this image's category BEFORE awaiting GPS or reverse geocoding.
    const shotPhase=phaseRef.current
    const shotUnitId=unit||null
    const now=new Date().toISOString()
    const canvas=drawScaled(v,v.videoWidth,v.videoHeight)
    setCapturePhase(shotPhase)
    try{
      const fix=await currentRepairFix()
      if(!alive.current)return
      await stage(canvas,{...fix,phase:shotPhase,unitId:shotUnitId,source:'camera',capturedAt:now,timeLabel:formatRepairTime(now)})
    }finally{
      if(alive.current)setCapturePhase(null)
    }
  })
  const acceptFiles=event=>{
    const files=Array.from(event.target.files||[])
    const uploadPhase=phaseRef.current
    const uploadUnitId=unit||null
    event.target.value=''
    run(async()=>{
      if(files.length+pending.length>10)throw new Error('ตรวจสอบและบันทึกครั้งละไม่เกิน 10 ภาพ สามารถเพิ่มชุดถัดไปได้')
      const failed=[]
      for(const file of files){
        if(!alive.current)return
        try{
          const {canvas,meta}=await decodeRepairFile(file)
          await stage(canvas,{phase:uploadPhase,unitId:uploadUnitId,source:'upload',...exifTime(meta),
            latitude:meta.latitude??null,longitude:meta.longitude??null,accuracy:null})
        }catch(e){failed.push(file.name+': '+errText(e))}
      }
      if(failed.length)throw new Error(failed.join('\n'))
    })
  }
  const applyManual=item=>run(async()=>{
    const name=item.manual.trim()
    if(!name||name.length>300)throw new Error('ระบุชื่อสถานที่ไม่เกิน 300 ตัวอักษร')
    const meta={...item.meta,locationName:name,locationSource:'manual'}
    const stamped=await stampRepairPhoto(item.canvas,meta)
    if(!alive.current)return
    const preview=URL.createObjectURL(stamped.blob);previewUrls.current.add(preview);freePreview(item.preview)
    setPending(old=>old.map(x=>x.key===item.key?{...x,key:crypto.randomUUID(),meta,stamped,preview}:x))
  })
  const saveImages=()=>run(async()=>{
    if(!pending.length)return
    // Preserve staging of failed pictures. Successful rows appear after refresh.
    const failures=[]
    for(const item of pending){
      if(!alive.current)break
      const p=item.meta,s=item.stamped,id=item.key
      try{
        const path=await rpc('vss_repair_photo_begin',{
          p_order_id:orderId,p_id:id,p_phase:p.phase,p_source:p.source,p_unit_id:p.unitId,
          p_captured_at:p.capturedAt,p_capture_time_label:p.timeLabel,p_latitude:p.latitude,
          p_longitude:p.longitude,p_accuracy_m:p.accuracy,p_location_name:p.locationName,
          p_location_source:p.locationSource,p_width:s.width,p_height:s.height,p_file_size_bytes:s.blob.size
        })
        const {error:uploadError}=await supabase.storage.from(PHOTO_BUCKET).upload(path,s.blob,{contentType:'image/jpeg',upsert:false})
        // If the prior upload succeeded but the network response was lost,
        // the immutable path may already exist. Finish checks it in Storage.
        try{
          if(await rpc('vss_repair_photo_finish',{p_order_id:orderId,p_id:id})!==true)throw new Error('ไม่ยืนยันการบันทึกภาพ')
        }catch(finishError){throw uploadError||finishError}
        if(alive.current){freePreview(item.preview);setPending(old=>old.filter(x=>x.key!==item.key))}
      } catch(e) {failures.push(label(p.phase)+': '+errText(e)+' (ตรวจสอบรายการอัปโหลดค้างก่อนลองใหม่)')}
    }
    if(!alive.current)return
    await reload()
    if(failures.length)throw new Error(failures.join('\n'))
    setNotice('บันทึกภาพหลักฐานแล้ว')
  })
  const removePhoto=photo=>run(async()=>{
    if(photo.state!=='removed' && !window.confirm('ลบภาพนี้ถาวรทั้งไฟล์และฐานข้อมูล? หากเป็นภาพที่บันทึกแล้ว หน้า 2 จะหายจนกว่าจะมีภาพใหม่'))return
    try{
      const path=await rpc('vss_repair_photo_remove',{p_order_id:orderId,p_id:photo.id})
      if(!path)throw new Error('ไม่พบตำแหน่งไฟล์ที่จะลบ')
      // Prevent a staged retry from recreating a removed picture.
      const staged=pending.find(x=>x.key===photo.id)
      if(staged){freePreview(staged.preview);setPending(old=>old.filter(x=>x.key!==photo.id))}
      let storageError
      try{
        const {error}=await supabase.storage.from(PHOTO_BUCKET).remove([path])
        storageError=error
      }catch(e){storageError=e}
      // A missing object is allowed; RPC checks it before hard deleting the metadata.
      try{
        const ok=await rpc('vss_repair_photo_purge',{p_order_id:orderId,p_id:photo.id})
        if(ok!==true)throw new Error('ฐานข้อมูลไม่ยืนยันการลบ')
      }catch(e){throw new Error('ยังลบไม่ครบ กรุณากดลบอีกครั้ง: '+errText(storageError||e))}
      setNotice('ลบภาพถาวรแล้ว')
    }finally{await reload()}
  })
  const finishPhoto=photo=>run(async()=>{
    await rpc('vss_repair_photo_finish',{p_order_id:orderId,p_id:photo.id})
    await reload();setNotice('ยืนยันภาพแล้ว')
  })
  const ready=photos.filter(x=>x.state==='ready')
  const counts={before:ready.filter(x=>x.phase==='before').length,after:ready.filter(x=>x.phase==='after').length}
  const needsManual=counts.before>2||counts.after>2
  const reportReady=!waiting&&saved.before.length>0&&saved.after.length>0
  const validPicks=['before','after'].every(kind=>picks[kind].length>=1&&picks[kind].length<=2
    && (counts[kind]>2||picks[kind].length===counts[kind]))
  const changed=['before','after'].some(kind=>JSON.stringify(picks[kind])!==JSON.stringify(saved[kind]))
  const choose=photo=>{
    if(!editable||busy||loading||waiting||counts[photo.phase]<=2||photo.state!=='ready')return
    setPicks(old=>{
      const a=old[photo.phase]
      return {...old,[photo.phase]:a.includes(photo.id)?a.filter(id=>id!==photo.id):a.length<2?[...a,photo.id]:a}
    })
  }
  const saveSelection=()=>run(async()=>{
    if(waiting||!validPicks||!needsManual)throw new Error('เลือกภาพแต่ละส่วนให้ถูกต้อง')
    const rev=await rpc('vss_repair_photo_select',{p_order_id:orderId,p_before:picks.before,p_after:picks.after,p_expected_revision:revision})
    if(typeof rev!=='number')throw new Error('ฐานข้อมูลไม่ยืนยันการเลือกภาพ')
    await reload();setNotice('บันทึกภาพสำหรับรายงานหน้า 2 แล้ว')
  })
  const isSaved=id=>saved.before.includes(id)||saved.after.includes(id)
  const readyCount=ready.length
  const phaseButtons=<div className="vss-rp-phase" role="group" aria-label="ประเภทภาพ">
    <button type="button" className={'vss-rp-phase-before'+(phase==='before'?' is-active':'')}
      aria-pressed={phase==='before'} disabled={busy&&!camera} onClick={()=>setPhase('before')}>
      {phase==='before'&&<Check size={16}/>} ก่อนซ่อม
    </button>
    <button type="button" className={'vss-rp-phase-after'+(phase==='after'?' is-active':'')}
      aria-pressed={phase==='after'} disabled={busy&&!camera} onClick={()=>setPhase('after')}>
      {phase==='after'&&<Check size={16}/>} หลังซ่อม
    </button>
  </div>
  const siteControl=!!units.length&&<label className="vss-rp-site">จุดซ่อม
    <select value={unit} onChange={e=>setUnit(e.target.value)} disabled={busy}>
      <option value="">ทั้งใบงาน / ไม่ระบุ</option>
      {units.map(u=><option key={u.id} value={u.id}>{u.unit_label||u.id}</option>)}
    </select>
  </label>
  return (
    <section className="vss-rp-photos">
      <div className="vss-rp-head">
        <h4>ภาพประกอบการซ่อม ({readyCount} ภาพ)</h4>
        <button type="button" className="vss-rp-icon-button vss-rp-refresh" disabled={busy||loading||camera} onClick={reload}><RefreshCw size={15}/> โหลดใหม่</button>
      </div>
      {error&&<div role="alert" className="vss-rp-error">{error}</div>}
      {notice&&<div role="status" className="vss-rp-notice">{notice}</div>}
      {editable&&<>
        {/* VSS_REPAIR_PHOTOS_V4 — the phase controls stay beside the shutter. */}
        {!camera&&<div className="vss-rp-capture-box">
          {phaseButtons}
          {siteControl}
          <div className="vss-rp-capture-actions">
            <button className="vss-rp-camera-action" type="button" disabled={busy||loading||pending.length>=10} onClick={startCamera}>
              <Camera size={22}/> <span>ถ่ายภาพ</span>
            </button>
            <button className="vss-rp-upload-action" type="button" disabled={busy||loading||pending.length>=10} onClick={()=>input.current?.click()}>
              <Upload size={22}/> <span>อัปโหลดภาพ</span>
            </button>
          </div>
        </div>}
        <input ref={input} hidden type="file" accept="image/*" multiple onChange={acceptFiles}/>
        {camera&&<div className="vss-rp-camera vss-rp-live-camera">
          {siteControl}
          <video ref={video} autoPlay muted playsInline/>
          {phaseButtons}
          <div className="vss-rp-live-label" aria-live="polite">
            <strong className={'vss-rp-next-phase '+phase}>ภาพถัดไป: {label(phase)}</strong>
            <span>ก่อน {pending.filter(x=>x.meta.phase==='before').length} · หลัง {pending.filter(x=>x.meta.phase==='after').length} · รอบันทึก {pending.length}/10</span>
          </div>
          {capturePhase&&<div className="vss-rp-camera-status" role="status">กำลังรับ GPS / เตรียมภาพ{label(capturePhase)}… เปลี่ยนประเภทสำหรับภาพถัดไปได้</div>}
          {pending.length>=10&&<small className="vss-rp-warn">ครบ 10 ภาพแล้ว กดเสร็จเพื่อตรวจสอบและบันทึก</small>}
          <div className="vss-rp-shutter-row">
            <button type="button" className="vss-rp-shutter" onClick={capture} disabled={busy||pending.length>=10} aria-label={'ถ่ายภาพ'+label(phase)}><Camera size={30}/></button>
          </div>
          <button type="button" className="vss-rp-icon-button vss-rp-camera-done" onClick={stopCamera} disabled={busy}><Check size={20}/> เสร็จ{pending.length>0?' ('+pending.length+' ภาพ)':''}</button>
        </div>}
        {busy&&!capturePhase&&<p role="status">กำลังประมวลผล / บันทึกภาพ กรุณารอสักครู่…</p>}
        {!camera&&!!pending.length&&<>
          <h5>ตรวจสอบภาพก่อนบันทึก ({pending.length})</h5>
          <div className="vss-rp-grid">
            {pending.map(item=><div className="vss-rp-card" key={item.key}>
              <strong>{label(item.meta.phase)}</strong><img src={item.preview} alt="ตัวอย่างภาพพร้อมข้อมูลในภาพ"/>
              {item.meta.latitude==null&&<small className="vss-rp-warn">ไม่พบพิกัดขณะถ่ายจาก EXIF (ไม่ใช้ GPS ปัจจุบันแทน)</small>}
              {item.meta.locationSource==='unavailable'&&<><small className="vss-rp-warn">ไม่พบชื่อสถานที่อัตโนมัติ{!import.meta.env.VITE_VSS_REVERSE_GEOCODE_URL?' — ยังไม่ได้ตั้งค่าบริการแปลงพิกัด':''}</small>
                <input disabled={busy} placeholder="ระบุชื่อสถานที่ (ทางเลือก)" maxLength={300} value={item.manual} onChange={e=>setPending(old=>old.map(x=>x.key===item.key?{...x,manual:e.target.value}:x))}/>
                <button type="button" disabled={busy||!item.manual.trim()} onClick={()=>applyManual(item)}>ฝังชื่อที่ระบุเอง</button></>}
              <button type="button" disabled={busy} onClick={()=>{freePreview(item.preview);setPending(old=>old.filter(x=>x.key!==item.key))}}>นำออกจากชุด</button>
            </div>)}
          </div>
          <button className="vss-rp-primary vss-rp-save-photos vss-rp-icon-button" type="button" disabled={busy||loading} onClick={saveImages}><Save size={20}/> บันทึกภาพ ({pending.length})</button>
        </>}
        <div className="vss-rp-selection">
          <strong>ภาพสำหรับรายงาน A4 หน้า 2</strong>
          {waiting?<small className="vss-rp-warn">หน้า 2 ถูกยกเลิกแล้ว — บันทึกภาพใหม่ก่อนสร้างรายงาน</small>
            :reportReady?<small className="vss-rp-report-ready">รายงานพร้อม: ก่อน {saved.before.length} + หลัง {saved.after.length} ภาพ</small>
            :<small>{counts.before&&counts.after?'เลือกภาพในส่วนที่มีมากกว่า 2 ภาพ':'รอภาพก่อนซ่อมและหลังซ่อม'}</small>}
          {!waiting&&needsManual&&<>
            <small>เลือกเฉพาะส่วนที่มีมากกว่า 2 ภาพ (1–2 ภาพต่อส่วน) ส่วนที่ไม่เกิน 2 ภาพ ระบบเลือกให้แล้ว</small>
            <div className="vss-rp-selection-counts">
              {['before','after'].map(kind=><span key={kind}>{label(kind)} {picks[kind].length} / {Math.min(counts[kind],2)} {counts[kind]<=2?'(อัตโนมัติ)':'(เลือกเอง)'}</span>)}
            </div>
            <button type="button" className="vss-rp-report-save vss-rp-icon-button" disabled={loading||busy||!validPicks||!changed} onClick={saveSelection}><Check size={18}/> บันทึกภาพสำหรับรายงาน</button>
          </>}
          {!waiting&&!needsManual&&<small>ระบบเลือกภาพให้เอง ไม่ต้องกดบันทึกรายงาน</small>}
        </div>
      </>}
      {loading?<p>กำลังโหลดภาพหลักฐาน…</p>:['before','after'].map(kind=><div key={kind}>
        <h5>{label(kind)} ({counts[kind]}) {counts[kind]>2&&!waiting&&<small className="vss-rp-warn">· เลือก 1–2 ภาพ</small>}</h5>
        <div className="vss-rp-grid">
          {photos.filter(x=>x.phase===kind).map(photo=><div key={photo.id} className={'vss-rp-card'+(picks[kind].includes(photo.id)?' is-selected':'')}>
            {photo.state==='ready'?(urls[photo.storage_path]?<a href={urls[photo.storage_path]} target="_blank" rel="noreferrer"><img loading="lazy" src={urls[photo.storage_path]} alt={label(kind)}/></a>:<small>ไม่สามารถเปิดภาพ กรุณาโหลดใหม่</small>):<small className="vss-rp-warn">{photo.state==='removed'?'ลบไฟล์ค้าง — กรุณากดลบอีกครั้ง':'อัปโหลดค้าง / ยังไม่ได้ยืนยัน'}</small>}
            {photo.unit_label&&<small>{photo.unit_label}</small>}
            <small>{photo.source==='camera'?'ถ่ายจากเว็บ':'อัปโหลด'}{isSaved(photo.id)?' · ใช้ในรายงาน':''}</small>
            {photo.state==='ready'&&!waiting&&counts[kind]<=2&&isSaved(photo.id)&&<small className="vss-rp-auto-tag"><Check size={14}/> เลือกอัตโนมัติ</small>}
            {editable&&<>
              {photo.state==='ready'&&!waiting&&counts[kind]>2&&<button type="button" disabled={busy||(!picks[kind].includes(photo.id)&&picks[kind].length>=2)} aria-pressed={picks[kind].includes(photo.id)} onClick={()=>choose(photo)}>{picks[kind].includes(photo.id)?'✓ เลือกแล้ว':'เลือกลงรายงาน'}</button>}
              {photo.state==='pending'&&<button type="button" disabled={busy} onClick={()=>finishPhoto(photo)}>ลองยืนยันภาพค้าง</button>}
              <button type="button" className="vss-rp-delete-photo" disabled={busy} onClick={()=>removePhoto(photo)}>{photo.state==='removed'?'ลองลบอีกครั้ง':'ลบภาพ'}</button>
            </>}
          </div>)}
        </div>
        {!photos.some(x=>x.phase===kind)&&<small>ยังไม่มีภาพ{label(kind)}</small>}
      </div>)}
      {!editable&&!loading&&<small>{reportReady?`รายงานปัจจุบัน: ก่อน ${saved.before.length} + หลัง ${saved.after.length} ภาพ`:'รายงานปัจจุบัน: 1 หน้า'}</small>}
    </section>
  )
}

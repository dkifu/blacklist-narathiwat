// VSS_REPAIR_PHOTOS_V1
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { PHOTO_BUCKET, bestRepairLayout } from './vssRepairPhoto'
import visionLogo from '../../assets/vision-logo.png'

export function useSavedRepairPhotos(orderId, status) {
  const [state,setState]=useState({orderId:null,loading:true,error:'',before:[],after:[]})
  useEffect(()=>{
    let live=true
    const urls=[]
    const clean=()=>urls.splice(0).forEach(url=>URL.revokeObjectURL(url))
    setState({orderId,loading:!!orderId&&status!=='draft',error:'',before:[],after:[]})
    if(!orderId||status==='draft') return ()=>{live=false;clean()}
    async function load(){
      try{
        const {data:report,error}=await supabase.from('cctv_repair_photo_reports').select('before_ids,after_ids,waiting_for_new_photo').eq('order_id',orderId).maybeSingle()
        if(error)throw error
        if(!live)return
        if(!report){setState({orderId,loading:false,error:'',before:[],after:[]});return}
        const before=report.before_ids||[],after=report.after_ids||[]
        // VSS_REPAIR_PHOTOS_V3: partial or blocked selection is a normal one-page report.
        if(report.waiting_for_new_photo || !before.length || !after.length){
          setState({orderId,loading:false,error:'',before:[],after:[]});return
        }
        if(![1,2].includes(before.length)||![1,2].includes(after.length)||new Set([...before,...after]).size!==before.length+after.length)
          throw new Error('การเลือกภาพรายงานไม่ถูกต้อง')
        const {data:rows,error:rowsError}=await supabase.from('cctv_repair_photos').select('id,phase,storage_path,width,height').eq('order_id',orderId).eq('state','ready').in('id',[...before,...after])
        if(rowsError)throw rowsError
        const map=new Map((rows||[]).map(p=>[p.id,p]))
        const read=async(ids,phase)=>{
          const entries=[]
          for(const id of ids){
            const row=map.get(id)
            if(!row||row.phase!==phase)throw new Error('ไม่พบภาพที่เลือกในรายงาน')
            const {data,error}=await supabase.storage.from(PHOTO_BUCKET).download(row.storage_path)
            if(error||!data)throw error||new Error('ดาวน์โหลดภาพไม่สำเร็จ')
            if(!live)return []
            const src=URL.createObjectURL(data);urls.push(src)
            const img=new Image();img.src=src;await img.decode()
            if(!live)return []
            entries.push({...row,width:img.naturalWidth,height:img.naturalHeight,src})
          }
          return entries
        }
        const b=await read(before,'before'),a=await read(after,'after')
        if(live)setState({orderId,loading:false,error:'',before:b,after:a})
      }catch(e){if(live){clean();setState({orderId,loading:false,error:e.message||'โหลดภาพรายงานไม่สำเร็จ',before:[],after:[]})}}
    }
    load()
    return ()=>{live=false;clean()}
  },[orderId,status])
  if(state.orderId!==orderId)return {loading:true,error:'',before:[],after:[]}
  return state
}

export default function RepairPhotoReport({paperRef,order,submitted,before,after}) {
  const layout=useMemo(()=>bestRepairLayout(before,after),[before,after])
  const row=layout.direction==='row'
  const template='minmax(0,1fr) minmax(0,1fr)' // VSS_REPAIR_PHOTOS_V2
  const slots=Math.max(before.length,after.length)
  const group=(photos,kind,title)=>{
    const horizontal=layout[kind]==='row'
    const single=photos.length===1&&slots===2
    const cellStyle=single?(horizontal
      ? {gridColumn:'1 / -1',width:'calc((100% - 2mm) / 2)',justifySelf:'center'}
      : {gridRow:'1 / -1',height:'calc((100% - 2mm) / 2)',alignSelf:'center'}):undefined
    return <section className="rp-photo-group">
      <h3>{title}</h3>
      <div className="rp-photo-group-images" style={{gridTemplateColumns:horizontal?`repeat(${slots},minmax(0,1fr))`:'minmax(0,1fr)',gridTemplateRows:horizontal?'minmax(0,1fr)':`repeat(${slots},minmax(0,1fr))`}}>
        {photos.map(p=><div className="rp-photo-cell" style={cellStyle} key={p.id}><img src={p.src} alt={title}/></div>)}
      </div>
    </section>
  }
  return <article ref={paperRef} className="rp-paper rp-repair-photo-report">
    <header className="rp-doc-header">
      <div className="rp-doc-brand">
        <img className="rp-doc-logo" src={visionLogo} alt="VISION AND SECURITY SYSTEM"/>
        <div className="rp-doc-title">
          <h1>ใบแจ้งซ่อมระบบกล้องโทรทัศน์วงจรปิด</h1>
          <p>โครงการติดตั้งระบบป้องกันความปลอดภัยในเขตเมือง ระยะที่ 2<br/> ด้วยระบบกล้องโทรทัศน์ วงจรปิด ( CCTV ) ในพื้นที่ 6 อำเภอ</p>
        </div>
      </div>
      <div className="rp-doc-meta">
        <div><b>เลขที่ใบงาน</b><span>{order.ticket_no||`ฉบับร่าง #${order.id}`}</span></div>
        <div><b>ศูนย์ผู้แจ้ง</b><span>{order.center_name_snapshot||'-'}</span></div>
        <div><b>วันที่รายงาน</b><span>{submitted.date||'-'}</span></div>
        <div><b>เวลาที่รายงาน</b><span>{submitted.time?`${submitted.time} น.`:'-'}</span></div>
      </div>
    </header>
    <h2 className="rp-section-title">5. ภาพประกอบการดำเนินการซ่อม</h2>
    <div className="rp-photo-layout" style={{gridTemplateColumns:row?template:'minmax(0,1fr)',gridTemplateRows:row?'minmax(0,1fr)':template}}>
      {group(before,'before','ก่อนซ่อม')}
      {group(after,'after','หลังซ่อม')}
    </div>
    <div className="rp-photo-page-number">หน้า 2</div>
  </article>
}

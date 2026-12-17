// CCTV_REQUESTS_SECTION_EDIT_V1
// CCTV_LPR_TOOLBAR_ALIGN_V1
// CCTV_LPR_SAVE_COPY_IMAGE_V1
// CCTV_LPR_HEADER_DESIGN_V1
// CCTV_LPR_PREVIEW_POLISH_V1
// CCTV_LPR_INTERACTIVE_PREVIEW_V1
// CCTV_LPR_COMPACT_SIDE_CHECKS_V1
// CCTV_LPR_ACTION_MATRIX_V1
// CCTV_LPR_REPORT_BALANCE_V1
// CCTV_LPR_CATEGORY_ACTION_PLAN_V3
// CCTV_LPR_VEHICLE_AUTOCOMPLETE_V1
// CCTV_LPR_TARGET_FIELDS_V2
// CCTV_LPR_LANDSCAPE_REVIEW_V1
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FileImage, Copy, RefreshCw, Car, ClipboardCheck, Camera, Clock, CalendarDays, MapPin, ScanLine, Route, Database, Shield, Check, X, Minus, Pencil } from 'lucide-react'

const SLOT_FIELDS = [
  { key:'plate', label:'ภาพป้ายทะเบียน', pathKey:'plate_image_path', Icon:ScanLine },
  { key:'face', label:'ภาพกล้อง FACE', pathKey:'face_image_path', Icon:Camera },
  { key:'overview', label:'ภาพกล้อง Overview', pathKey:'overview_image_path', Icon:Route },
]
const VEHICLE_TYPES = [
  'รถจักรยานยนต์','รถจักรยานยนต์พ่วงข้าง','รถยนต์เก๋ง','รถกระบะ','รถตู้',
  'รถบรรทุก 6 ล้อ','รถบรรทุก 10 ล้อ','รถพ่วง / กึ่งพ่วง','รถโดยสาร / รถบัส',
  'รถแท็กซี่ / รถรับจ้าง','รถสามล้อ / ตุ๊กตุ๊ก','รถเกษตร / รถแทรกเตอร์','รถฉุกเฉิน / รถราชการ','อื่น ๆ',
]
const TARGET_FIELDS = [
  ['vehicle_type','ประเภท'],['warrant_category','หมวดหมายจับ'],['tracking_code','รหัสติดตาม'],
  ['brand','ยี่ห้อ'],['model','รุ่น'],['color','สี'],
]
// Old snapshots remain intact on save, but retired fields no longer appear in the UI.
const LEGACY_FIELDS = ['vehicle_description','target_name','watch_level','response_plan','blacklist_status','legacy_warrant_category','legacy_tracking_code']
const CHECKS = [
  ['plate','ทะเบียนรถ'],['type','ประเภทรถ'],['vehicle','รายละเอียดรถ'],
]
// Suggestions only: arbitrary manually typed values remain valid.
const LPR_COLORS = ['ขาว','ดำ','เทา','เงิน','แดง','น้ำเงิน','ฟ้า','เขียว','เหลือง','ส้ม','น้ำตาล','ทอง','ครีม','เบจ','ม่วง','ชมพู','ขาว-ดำ','แดง-ดำ','น้ำเงิน-ดำ','เทา-ดำ']
const lprCatalogKey = value => String(value ?? '').trim().toLowerCase()
const lprCatalogNames = rows => [...new Set(rows.map(row=>String(row.name??'').trim()).filter(Boolean))]
async function readLprCatalog(buildQuery, isCurrent) {
  const result=[]
  // Fetch page by page so the PostgREST default row cap does not hide options.
  for(let offset=0;isCurrent();offset+=500){
    const {data,error}=await buildQuery().range(offset,offset+499)
    if(error)throw error
    if(!isCurrent())return []
    result.push(...(data||[]))
    if(!data||data.length<500)break
  }
  return result
}

const trackingOptions = category => ['A','B'].includes(category)
  ? ['01','02','03'].map(v=>`${category}${v}`) : []
const ACTION_PLANS = {
  A: [
    ['a_contact','โทรประสานหรือรายงานเบื้องต้น จนท. ตามที่ระบุใน Action Plan','ประสาน / รายงานเบื้องต้น'],
    ['a_report','จัดทำรายงานหมายจับ A ตามแบบฟอร์มที่กำหนด','จัดทำรายงาน A'],
    ['a_send','ส่งรายงานตามที่ระบุใน Action Plan','ส่งรายงาน'],
    ['a_arrange','จัดเรียงข้อมูลให้ครบถ้วนเพื่อนำส่งกลุ่มไลน์','จัดเรียงข้อมูล'],
    ['a_follow','ติดตามผลการปฏิบัติงาน','ติดตามผล'],
  ],
  B: [
    ['b_report','จัดทำรายงานหมายจับ B ตามแบบฟอร์มที่กำหนด','จัดทำรายงาน B'],
    ['b_send','ส่งรายงานตามที่ระบุใน Action Plan','ส่งรายงาน'],
    ['b_arrange','จัดเรียงข้อมูลให้ครบถ้วนเพื่อนำส่งกลุ่มไลน์','จัดเรียงข้อมูล'],
  ],
}
const actionsFor = category => ACTION_PLANS[category] || []
const categoryTitle = category => category==='A'?'หมวดสกัดจับ':category==='B'?'หมวดเฝ้าระวัง':''
const planTitle = r => r.warrant_category ? `Action Plan ${r.tracking_code||r.warrant_category} · ${categoryTitle(r.warrant_category)}` : 'Action Plan · ยังไม่เลือกหมวด'
const LEGACY_ACTION_KEYS = ['report','send','arrange']
const PLAN_ACTION_KEYS = Object.values(ACTION_PLANS).flat().map(([key])=>key)
const ALL_ACTION_KEYS = [...LEGACY_ACTION_KEYS,...PLAN_ACTION_KEYS]
const resetPlanActions = actions => ({...Object.fromEntries(LEGACY_ACTION_KEYS.map(k=>[k,actions?.[k]||'pending'])),...Object.fromEntries(PLAN_ACTION_KEYS.map(k=>[k,'pending']))})
const CHECK_STATUS = [['pending','รอตรวจสอบ'],['confirmed','ถูกต้อง'],['mismatch','ไม่ตรง'],['na','ไม่เกี่ยวข้อง']]
const ACTION_STATUS = [['pending','รอดำเนินการ'],['done','เรียบร้อย'],['na','ไม่เกี่ยวข้อง']]
const LABELS = Object.fromEntries([...CHECK_STATUS,...ACTION_STATUS])
const statusLabel = (v,action=false) => v==='pending' ? (action?'รอดำเนินการ':'รอตรวจสอบ') : (LABELS[v]|| (action?'รอดำเนินการ':'รอตรวจสอบ'))
const str = v => String(v ?? '')
const formatDate = v => { if(!v)return '—'; const d=new Date(`${str(v).slice(0,10)}T12:00:00`);return Number.isNaN(d.getTime())?str(v):d.toLocaleDateString('th-TH-u-ca-buddhist',{day:'2-digit',month:'2-digit',year:'numeric'}) }
const formatTime = v => v ? `${str(v).slice(0,5).replace(':','.')} น.` : '—'
const monthName = v => /^\d{4}-\d{2}$/.test(v||'')?new Date(`${v}-01T12:00:00`).toLocaleDateString('th-TH-u-ca-buddhist',{month:'long',year:'numeric'}):'—'
const pad = i => String(i+1).padStart(2,'0')
export function normalizeLprReview(v={}) {
  v=v||{}
  const categoryRaw=str(v.warrant_category).trim(), codeRaw=str(v.tracking_code).trim()
  const category=['A','B'].includes(categoryRaw.toUpperCase())?categoryRaw.toUpperCase():''
  const code=trackingOptions(category).includes(codeRaw.toUpperCase())?codeRaw.toUpperCase():''
  const checks=Object.fromEntries([...CHECKS,['warrant','หมวดหมายจับ (เดิม)'],['tracking','รหัสติดตาม (เดิม)'],['target','ชื่อเป้าหมาย (เดิม)']].map(([k])=>[k,CHECK_STATUS.some(([id])=>id===v.checks?.[k])?v.checks[k]:'pending']))
  if(!str(v.vehicle_type).trim()&&checks.type==='confirmed')checks.type='pending'
  if(!category&&categoryRaw)checks.warrant='pending'
  if(!code&&codeRaw)checks.tracking='pending'
  if(![v.brand,v.model,v.color].some(x=>str(x).trim())&&str(v.vehicle_description).trim()&&checks.vehicle==='confirmed')checks.vehicle='pending'
  return {...Object.fromEntries([...TARGET_FIELDS.map(([k])=>k),...LEGACY_FIELDS].map(k=>[k,str(v[k]).slice(0,2000)])),
    warrant_category:category,tracking_code:code,
    legacy_warrant_category:str(v.legacy_warrant_category||(!category?categoryRaw:'')).slice(0,2000),
    legacy_tracking_code:str(v.legacy_tracking_code||(!code?codeRaw:'')).slice(0,2000),
    source_id:str(v.source_id).slice(0,100),checks,
    actions:Object.fromEntries(ALL_ACTION_KEYS.map(k=>[k,(LEGACY_ACTION_KEYS.includes(k)||actionsFor(category).some(([id])=>id===k))&&ACTION_STATUS.some(([id])=>id===v.actions?.[k])?v.actions[k]:'pending'])),note:str(v.note).slice(0,2000)}
}
const samePlate = (report,letters,number,province) => report && [report.plate_letters,report.plate_number,report.plate_province].map(x=>str(x).trim()).join('|')===[letters,number,province].map(x=>str(x).trim()).join('|')
// Fit metadata into at most two lines without changing stored evidence metadata.
function FitMetaText({value}) {
  const ref=useRef(null)
  const text=String(value||'—')
  useLayoutEffect(()=>{
    const el=ref.current;if(!el)return
    let stopped=false,lastWidth=-1
    const fitText=()=>{
      if(stopped||!el.clientWidth)return
      lastWidth=el.clientWidth
      el.textContent=text
      const fits=()=>el.scrollHeight<=Math.ceil(parseFloat(getComputedStyle(el).lineHeight)*2)+1
      for(let px=18;px>=12;px--){el.style.fontSize=`${px}px`;if(fits())return}
      // Exceptionally long names cannot fit legibly; retain the full value in the tooltip.
      const chars=typeof Intl.Segmenter==='function'?Array.from(new Intl.Segmenter('th',{granularity:'grapheme'}).segment(text),x=>x.segment):Array.from(text)
      let lo=0,hi=chars.length
      while(lo<hi){const mid=Math.ceil((lo+hi)/2);el.textContent=chars.slice(0,mid).join('')+'…';if(fits())lo=mid;else hi=mid-1}
      el.textContent=chars.slice(0,lo).join('')+'…'
    }
    fitText()
    const observer=new ResizeObserver(()=>{if(el.clientWidth!==lastWidth)fitText()})
    observer.observe(el)
    document.fonts?.ready.then(()=>{if(!stopped)fitText()})
    return()=>{stopped=true;observer.disconnect()}
  },[text])
  return <span ref={ref} className="cr-lpr2-fit-meta-text" title={text} aria-label={text}/>
}
const reportWidth = 1920
const SectionTitle = ({Icon,children}) => <div className="cr-lpr2-band"><Icon size={29}/><strong>{children}</strong></div>
// Use explicit SVG icons (also captured in the generated PNG), not emoji fonts.
const CheckMark = ({value}) => {
  const state=CHECK_STATUS.some(([id])=>id===value)?value:'pending'
  const Icon=state==='confirmed'?Check:state==='mismatch'?X:state==='na'?Minus:Clock
  const label=statusLabel(state)
  return <span className={`cr-lpr2-check-symbol cr-lpr2-check-${state}`} title={label} role="img" aria-label={label}><Icon size={25} strokeWidth={3} aria-hidden="true"/></span>
}
function Evidence({src,label,Icon,onOpen}) {
  // Explicit pixel dimensions, not object-fit alone: html2canvas can capture the
  // entire image with its original aspect ratio, including portrait photos.
  const [imageSize,setSize]=useState(null)
  const size=imageSize?.src===src?imageSize:null
  const ratio=size?Math.min(size.frameW/size.w,size.frameH/size.h):1
  return <div className="cr-lpr2-photo"><div className="cr-lpr2-photo-label"><Icon size={24}/>{label}</div>
    <div className="cr-lpr2-photo-frame">{src?<img src={src} alt={label} draggable={false} onLoad={e=>{const el=e.currentTarget;setSize({src,w:el.naturalWidth||1,h:el.naturalHeight||1,frameW:Math.max(1,el.parentElement.clientWidth-12),frameH:Math.max(1,el.parentElement.clientHeight-12)})}} onClick={()=>onOpen({src,label})} style={size?{width:Math.round(size.w*ratio),height:Math.round(size.h*ratio)}:{maxWidth:'100%',maxHeight:'100%'}}/>:<span>ไม่มีภาพ / เปิดภาพไม่ได้</span>}</div></div>
}
export default function CctvLprMonthlyReport({supabase,bucket,active,caseFiles,evidenceThumbs,selections,setSelections,reportRef,onGenerate,onCopy,canGenerate,canCopy,readOnly,busy,refreshKey,centerNames,review:rawReview,onReviewChange,plateLetters,plateNumber,plateProvince,sectionActions,sectionFooter,pendingReports=[],onRemovePendingReport}) {
  const [report,setReport]=useState(null),[imageUrls,setImageUrls]=useState({}),[reviews,setReviews]=useState({})
  const [loading,setLoading]=useState(false),[loadError,setLoadError]=useState(''),[manualRefresh,setManualRefresh]=useState(0)
  const [matches,setMatches]=useState([]),[lookupState,setLookupState]=useState('idle'),[lookupError,setLookupError]=useState(''),[matchId,setMatchId]=useState(''),[lookupRefresh,setLookupRefresh]=useState(0)
  const [importBusy,setImportBusy]=useState(false),[importNotice,setImportNotice]=useState('')
  const [fit,setFit]=useState(1),[sheetHeight,setSheetHeight]=useState(1080),[viewer,setViewer]=useState(null)
  const viewport=useRef(null),lookupKeyRef=useRef(''),mounted=useRef(false)
  const caseId=active?.id||null, review=normalizeLprReview(rawReview)
  const catalogListId=useId()
  const [catalogBrands,setCatalogBrands]=useState([])
  const [catalogModels,setCatalogModels]=useState({key:'',names:[]})
  const [catalogBrandError,setCatalogBrandError]=useState(false)
  const [catalogModelError,setCatalogModelError]=useState(false)
  const matchedBrand=catalogBrands.find(b=>lprCatalogKey(b.name)===lprCatalogKey(review.brand))
  const catalogBrandId=matchedBrand?.id??null
  const catalogGroup=!review.vehicle_type?'all':review.vehicle_type.startsWith('รถจักรยานยนต์')?'motorcycle':'other'
  const catalogModelKey=JSON.stringify([catalogBrandId,catalogGroup])
  useEffect(()=>{
    let current=true
    if(readOnly)return()=>{current=false}
    setCatalogBrandError(false)
    ;(async()=>{try{
      const rows=await readLprCatalog(()=>supabase.from('vehicle_brands').select('id,name').eq('active',true).order('name').order('id'),()=>current)
      if(current)setCatalogBrands(rows)
    }catch(e){if(current){setCatalogBrands([]);setCatalogBrandError(true)}}})()
    return()=>{current=false}
  },[supabase,readOnly])
  useEffect(()=>{
    let current=true
    setCatalogModels({key:catalogModelKey,names:[]});setCatalogModelError(false)
    if(readOnly||catalogBrandId===null)return()=>{current=false}
    ;(async()=>{try{
      const rows=await readLprCatalog(()=>{
        let q=supabase.from('vehicle_models').select('id,name').eq('brand_id',catalogBrandId).eq('active',true)
        if(catalogGroup==='motorcycle')q=q.eq('vehicle_group','motorcycle')
        else if(catalogGroup==='other')q=q.neq('vehicle_group','motorcycle')
        return q.order('sort_order').order('name').order('id')
      },()=>current)
      if(current)setCatalogModels({key:catalogModelKey,names:lprCatalogNames(rows)})
    }catch(e){if(current)setCatalogModelError(true)}})()
    return()=>{current=false}
  },[supabase,readOnly,catalogBrandId,catalogGroup,catalogModelKey])
  const catalogOptions={brand:lprCatalogNames(catalogBrands),model:catalogModels.key===catalogModelKey?catalogModels.names:[],color:LPR_COLORS}

  const plateKey=[plateLetters,plateNumber,plateProvince].map(x=>str(x).trim()).join('|')
  lookupKeyRef.current=`${caseId}|${plateKey}|${readOnly}`
  // Same per-center settings and private Storage as Hour 02. Never use viewer's center.
  const logoCenter=String(active?.center_id||report?.center_id||'')
  const [logoResult,setLogoResult]=useState({center:'',state:'idle',url:''})
  const centerLogo=logoResult.center===logoCenter?logoResult.url:''
  const logoPending=Boolean(logoCenter&&(logoResult.center!==logoCenter||logoResult.state==='loading'))
  const [noteEditor,setNoteEditor]=useState(null)
  useEffect(()=>{
    let cancelled=false
    setLogoResult({center:logoCenter,state:logoCenter?'loading':'idle',url:''})
    if(!logoCenter)return()=>{cancelled=true}
    ;(async()=>{try{
      const {data:setting,error}=await supabase.from('center_report_settings').select('logo_path').eq('center_id',logoCenter).maybeSingle()
      if(error)throw error
      if(cancelled)return
      if(!setting?.logo_path){setLogoResult({center:logoCenter,state:'missing',url:''});return}
      const {data:blob,error:downloadError}=await supabase.storage.from('center-report-assets').download(setting.logo_path)
      if(downloadError)throw downloadError
      if(!blob)throw new Error('Logo is empty')
      if(cancelled)return
      const url=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Logo read failed'));reader.readAsDataURL(blob)})
      // Decode before permitting the report export. Keep the camera fallback on failure.
      const img=new Image();img.src=url;await img.decode()
      if(!cancelled)setLogoResult({center:logoCenter,state:'ready',url})
    }catch(e){if(!cancelled)setLogoResult({center:logoCenter,state:'error',url:''})}})()
    return()=>{cancelled=true}
  },[supabase,logoCenter,manualRefresh])
  useEffect(()=>{setNoteEditor(null)},[caseId,readOnly,plateKey])

  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
  useEffect(()=>{
    let cancelled=false;const urls=[]
    setReport(null);setReviews({});setImageUrls({});setLoadError('');setViewer(null)
    if(!caseId){setLoading(false);return()=>{}}
    setLoading(true)
    ;(async()=>{try{
      const {data,error}=await supabase.rpc('cctv_request_lpr_monthly',{p_case_id:caseId})
      if(error)throw error;if(cancelled)return
      const ids=[...new Set((data?.events||[]).map(e=>e.case_id).filter(Boolean))], meta={}
      for(let i=0;i<ids.length;i+=100){
        const {data:rr,error:re}=await supabase.from('cctv_request_cases').select('id,cr_lpr_review').in('id',ids.slice(i,i+100))
        if(re)throw re;if(cancelled)return;for(const row of rr||[])meta[row.id]=normalizeLprReview(row.cr_lpr_review)
      }
      setReviews(meta);setReport(data)
      const paths=[...new Set((data?.events||[]).flatMap(e=>SLOT_FIELDS.map(s=>e[s.pathKey]).filter(Boolean))) ]
      for(let i=0;i<paths.length&&!cancelled;i+=4){await Promise.all(paths.slice(i,i+4).map(async path=>{try{
        const {data:blob,error:de}=await supabase.storage.from(bucket).download(path)
        if(de||!blob||cancelled)return;const url=URL.createObjectURL(blob);urls.push(url);setImageUrls(old=>({...old,[path]:url}))
      }catch{}}))}
    }catch(e){if(!cancelled)setLoadError(e?.message||String(e))}finally{if(!cancelled)setLoading(false)}})()
    return()=>{cancelled=true;urls.forEach(url=>URL.revokeObjectURL(url))}
  },[caseId,refreshKey,manualRefresh,supabase,bucket])
  useEffect(()=>{
    let cancelled=false
    setMatches([]);setMatchId('');setLookupError('');setImportNotice('');setLookupState('idle')
    if(readOnly||![plateLetters,plateNumber,plateProvince].every(v=>str(v).trim()))return()=>{}
    setLookupState('loading')
    const timer=setTimeout(async()=>{try{
      const {data,error}=await supabase.from('vehicles').select('id,plate_letters,plate_number,province,vehicle_type,brand,model,color,case_status').eq('plate_letters',str(plateLetters).trim()).eq('plate_number',str(plateNumber).trim()).eq('province',str(plateProvince).trim()).order('case_status',{ascending:false}).order('created_at',{ascending:false}).limit(51)
      if(error)throw error;if(cancelled)return
      setMatches(data||[]);setMatchId(data?.length===1?str(data[0].id):'');setLookupState(data?.length?'found':'none')
    }catch(e){if(!cancelled){setLookupState('error');setLookupError(e?.message||String(e))}}},350)
    return()=>{cancelled=true;clearTimeout(timer)}
  },[caseId,plateLetters,plateNumber,plateProvince,readOnly,lookupRefresh,supabase])
  useLayoutEffect(()=>{
    const vp=viewport.current,sheet=reportRef.current;if(!vp||!sheet)return
    const update=()=>{setFit(Math.min(1,Math.max(0,(vp.clientWidth-24)/reportWidth)));setSheetHeight(sheet.offsetHeight)}
    update();const observer=new ResizeObserver(update);observer.observe(vp);observer.observe(sheet);return()=>observer.disconnect()
  },[reportRef])
  useEffect(()=>{if(!viewer)return;const handle=e=>{if(e.key==='Escape')setViewer(null)};window.addEventListener('keydown',handle);return()=>window.removeEventListener('keydown',handle)},[viewer])
  const events=useMemo(()=>report?.events||[],[report])
  const photoFiles=caseFiles.filter(f=>f.file_type==='image')
  const selectedIds=SLOT_FIELDS.map(s=>selections[s.key]).filter(Boolean)
  const unique=new Set(selectedIds).size===selectedIds.length, allThree=selectedIds.length===3&&unique
  const updateReview=(k,v)=>{
    const map={vehicle_type:'type',warrant_category:'warrant',tracking_code:'tracking',brand:'vehicle',model:'vehicle',color:'vehicle'}
    if(k==='warrant_category'){
      if(v===review.warrant_category)return
      onReviewChange({...review,warrant_category:v,tracking_code:'',checks:{...review.checks,warrant:'pending',tracking:'pending'},actions:resetPlanActions(review.actions)});return
    }
    if(k==='tracking_code'){
      if(v===review.tracking_code|| (v&&!trackingOptions(review.warrant_category).includes(v)))return
      onReviewChange({...review,tracking_code:v,checks:{...review.checks,tracking:'pending'},actions:resetPlanActions(review.actions)});return
    }
    onReviewChange({...review,[k]:v,checks:map[k]?{...review.checks,[map[k]]:'pending'}:review.checks})
  }
  const updateStatus=(group,k,v)=>onReviewChange({...review,[group]:{...review[group],[k]:v}})
  const importVehicle=async()=>{
    const match=matches.find(v=>str(v.id)===matchId);if(!match||readOnly||importBusy)return
    if(!window.confirm(`ดึงข้อมูลจากรายการ Blacklist ที่เลือก (${match.case_status==='open'?'เปิด':match.case_status==='closed'?'ปิด':match.case_status||'ไม่ระบุสถานะ'})? ผลการตรวจสอบจะยังไม่ถูกยืนยันอัตโนมัติ`))return
    const requestKey=lookupKeyRef.current;setImportBusy(true);setLookupError('')
    try{
      if(!mounted.current||lookupKeyRef.current!==requestKey)return
      onReviewChange({...review,vehicle_type:str(match.vehicle_type).slice(0,2000),brand:str(match.brand).slice(0,2000),model:str(match.model).slice(0,2000),color:str(match.color).slice(0,2000),source_id:str(match.id),checks:{...review.checks,type:'pending',vehicle:'pending'}})
      setImportNotice('ดึงข้อมูลแล้ว · ตรวจสอบความถูกต้องและกดบันทึกเคสเพื่อเก็บข้อมูล')
    }catch(e){if(mounted.current&&lookupKeyRef.current===requestKey)setLookupError(e?.message||String(e))}finally{if(mounted.current)setImportBusy(false)}
  }
  const currentMatch=samePlate(report,plateLetters,plateNumber,plateProvince)
  const reportPlate=report?[report.plate_letters,report.plate_number,report.plate_province].filter(Boolean).join(' '):'รอบันทึกทะเบียน'
  const shownReview=currentMatch?review:normalizeLprReview(active?.cr_lpr_review)
  const getReview=e=>e.case_id===caseId&&currentMatch?shownReview:(reviews[e.case_id]||normalizeLprReview())
  const previewEditable=Boolean(caseId&&currentMatch&&!readOnly&&!busy&&!importBusy&&!loading&&!loadError&&events.some(e=>e.case_id===caseId))
  const canEditEvent=event=>previewEditable&&event.case_id===caseId
  const advanceStatus=(event,group,k)=>{
    if(!canEditEvent(event))return
    if(group==='checks'&&!CHECKS.some(([id])=>id===k))return
    if(group==='actions'&&!actionsFor(review.warrant_category).some(([id])=>id===k))return
    const options=group==='checks'?CHECK_STATUS:ACTION_STATUS
    const next=options[(options.findIndex(([id])=>id===review[group]?.[k])+1)%options.length][0]
    updateStatus(group,k,next)
  }
  const openNote=async event=>{
    if(!canEditEvent(event))return
    if(document.fullscreenElement){try{await document.exitFullscreen()}catch{}}
    setNoteEditor({caseId,plateKey,text:review.note||''})
  }
  const applyNote=()=>{
    if(previewEditable&&noteEditor?.caseId===caseId&&noteEditor?.plateKey===plateKey)updateReview('note',noteEditor.text.slice(0,2000))
    setNoteEditor(null)
  }

  const checksSummary=events.reduce((acc,e)=>{const r=getReview(e);return acc+CHECKS.filter(([k])=>r.checks[k]==='confirmed').length},0)
  const planGroups=['A','B'].map(category=>({category,entries:events.map((event,index)=>({event,index})).filter(({event})=>getReview(event).warrant_category===category)})).filter(g=>g.entries.length>0)
  const planBlocks=planGroups.flatMap(g=>Array.from({length:Math.ceil(g.entries.length/5)},(_,i)=>({category:g.category,entries:g.entries.slice(i*5,i*5+5)})))
  const planColumns=Math.max(1,...planBlocks.map(b=>b.entries.length))
  const targetPercent=Math.max(29,45-(planColumns-1)*4)
  const unassignedPlans=events.filter(e=>!getReview(e).warrant_category).length
  const scale=fit
  const canExport=Boolean(canGenerate&&allThree&&currentMatch&&report&&!loading&&!loadError&&events.length&&!logoPending&&!noteEditor)
  const canCopyExport=Boolean(canCopy&&allThree&&currentMatch&&report&&!loading&&!loadError&&events.length&&!logoPending&&!noteEditor)
  const [copyPages,setCopyPages]=useState([]),[copyPage,setCopyPage]=useState(0),[copyNotice,setCopyNotice]=useState('')
  useEffect(()=>{setCopyPages([]);setCopyPage(0);setCopyNotice('')},[caseId,refreshKey,manualRefresh,plateKey,rawReview,report,readOnly])
  const copyReport=async()=>{
    setCopyPages([]);setCopyPage(0);setCopyNotice('')
    const files=await onCopy()
    if(!files?.length)return
    if(files.length>1){setCopyPages(files);setCopyPage(1);setCopyNotice(`คัดลอกหน้า 1/${files.length} แล้ว · เลือกหน้าถัดไปด้านล่างเพื่อคัดลอกแยกทีละภาพ`)}
    else setCopyNotice('คัดลอกภาพแล้ว · วางด้วย Ctrl+V ได้เลย')
  }
  const copySelectedPage=async()=>{
    if(!copyPages[copyPage])return
    if(await onCopy(copyPages[copyPage]))setCopyNotice(`คัดลอกหน้า ${copyPage+1}/${copyPages.length} แล้ว · วางด้วย Ctrl+V ได้เลย`)
  }

  return <div className="cr-panel cr-lpr-monthly-panel cr-lpr2-panel">
    <div className="cr-section-head"><h3>4. รายงานภาพ LPR พิเศษ (สะสมรายเดือน)</h3><div className="cr-actions">
      <button type="button" className="cr-btn" disabled={!caseId||loading} onClick={()=>setManualRefresh(n=>n+1)}><RefreshCw size={15}/> รีเฟรชประวัติ</button>
      {sectionActions}
    </div></div>
    <p className="cr-muted">ประวัติสะสมรถทะเบียนเดียวกัน ศูนย์เดียวกัน และเดือนที่เกิดเหตุเดียวกัน · รายงานเพิ่มความสูงตามจำนวน Alert</p>
    <div className="cr-lpr2-editor"><h4><Database size={17}/> ข้อมูล Blacklist ของใบคำร้องนี้</h4>
      {!readOnly&&<div className={`cr-lpr2-lookup ${lookupState==='found'?'found':''}`} role="status">
        <span className="cr-lpr2-light"/><div><b>{lookupState==='found'?`พบทะเบียนตรงกันใน Blacklist (${matches.length>=51?'อย่างน้อย 51':matches.length} รายการ · ยังเปิด ${matches.filter(v=>v.case_status==='open').length} รายการ)`:lookupState==='loading'?'กำลังตรวจสอบ Blacklist...':lookupState==='none'?'ไม่พบรายการที่ตรงทะเบียนและอยู่ในสิทธิ์ของบัญชีนี้':lookupState==='error'?'ตรวจสอบ Blacklist ไม่สำเร็จ':'กรอกหมวดอักษร เลขทะเบียน และจังหวัดเพื่อค้นหา'}</b><small>เทียบทะเบียนทั้ง 3 ส่วนแบบตรงกัน · ไม่ยืนยันตัวบุคคลหรือสถานะหมายจับจากผลค้นหาเพียงอย่างเดียว</small></div>
        {matches.length>1&&<select aria-label="เลือกรายการ Blacklist" value={matchId} disabled={importBusy||Boolean(busy)} onChange={e=>setMatchId(e.target.value)}><option value="">เลือกรายการ</option>{matches.map(v=><option key={v.id} value={str(v.id)}>{[v.brand,v.model,v.color,v.vehicle_type].filter(Boolean).join(' ')||str(v.id)} · {v.case_status==='open'?'เปิด':v.case_status==='closed'?'ปิด':v.case_status||'ไม่ระบุสถานะ'} · {str(v.id).slice(0,8)}</option>)}</select>}
        {lookupState==='found'&&<button type="button" className="cr-btn cr-primary" disabled={!matchId||importBusy||Boolean(busy)} onClick={importVehicle}><Database size={16}/> ดึงข้อมูลจากฐานข้อมูล</button>}
        <button type="button" className="cr-btn" disabled={lookupState==='loading'||importBusy||Boolean(busy)} onClick={()=>setLookupRefresh(n=>n+1)} title="ตรวจสอบใหม่"><RefreshCw size={15}/></button>
      </div>}
      {lookupError&&<p className="cr-error">{lookupError}</p>}{importNotice&&<p className="cr-note">{importNotice}</p>}
      <div className="cr-lpr2-edit-grid">{TARGET_FIELDS.map(([k,label])=><label key={k}><span>{label}</span>
        {k==='vehicle_type'?<select disabled={readOnly||importBusy||Boolean(busy)} value={review[k]} onChange={e=>updateReview(k,e.target.value)}>
          <option value="">เลือกประเภทรถ</option>{review[k]&&!VEHICLE_TYPES.includes(review[k])&&<option value={review[k]}>{review[k]}</option>}{VEHICLE_TYPES.map(v=><option key={v} value={v}>{v}</option>)}
        </select>:k==='warrant_category'?<select disabled={readOnly||importBusy||Boolean(busy)} value={review[k]} onChange={e=>updateReview(k,e.target.value)}><option value="">เลือกหมวด</option><option value="A">A</option><option value="B">B</option></select>
        :k==='tracking_code'?<select disabled={readOnly||importBusy||Boolean(busy)||!review.warrant_category} value={review[k]} onChange={e=>updateReview(k,e.target.value)}><option value="">{review.warrant_category?'เลือกรหัสติดตาม':'เลือกหมวดหมายจับก่อน'}</option>{trackingOptions(review.warrant_category).map(v=><option key={v} value={v}>{v}</option>)}</select>
        :<><input maxLength={2000} disabled={readOnly||importBusy||Boolean(busy)} value={review[k]} onChange={e=>updateReview(k,e.target.value)}
          list={Object.hasOwn(catalogOptions,k)?`${catalogListId}-${k}`:undefined} autoComplete="off"
          placeholder={k==='brand'?'พิมพ์หรือเลือกยี่ห้อ':k==='model'?'พิมพ์หรือเลือกรุ่น':k==='color'?'พิมพ์หรือเลือกสี':undefined}/>
          {Object.hasOwn(catalogOptions,k)&&<datalist id={`${catalogListId}-${k}`}>{catalogOptions[k].map(name=><option key={name} value={name}/>)}</datalist>}</>}</label>)}</div>
      {(catalogBrandError||catalogModelError)&&!readOnly&&<p className="cr-muted">โหลดรายการแนะนำบางส่วนไม่ได้ · ยังพิมพ์ข้อมูลเองได้ตามปกติ</p>}
      {review.source_id&&<p className="cr-muted">อ้างอิง Blacklist ID: {review.source_id} · ข้อมูลเป็นสำเนาที่บันทึกในเคส ไม่แก้ไขฐาน Blacklist</p>}
      <p className="cr-muted">เลือกหมวดหมายจับและรหัสติดตามตามข้อมูลจริง · ดึงประเภทรถ ยี่ห้อ รุ่น สีจาก Blacklist ได้</p>
      {(review.legacy_warrant_category||review.legacy_tracking_code)&&<p className="cr-muted">ข้อมูลหมวด/รหัสเดิมที่ไม่ตรงรูปแบบ: {[review.legacy_warrant_category,review.legacy_tracking_code].filter(Boolean).join(' / ')} · กรุณาเลือกใหม่หากจำเป็น</p>}
      {review.vehicle_description&&![review.brand,review.model,review.color].some(Boolean)&&<p className="cr-muted">รายละเอียดรถเดิม (เก็บไว้เป็นข้อมูลย้อนหลัง): {review.vehicle_description}</p>}
    </div>
    <div className="cr-lpr-pickers">{SLOT_FIELDS.map(slot=><label key={slot.key} className="cr-lpr-picker"><strong>{slot.label}</strong><select disabled={readOnly||!caseId} value={selections[slot.key]||''} onChange={e=>setSelections(old=>({...old,[slot.key]:e.target.value}))}><option value="">เลือกภาพหลักฐาน</option>{photoFiles.map(f=><option key={f.id} value={f.id}>{f.file_name}</option>)}</select><div className="cr-lpr-picker-thumb">{evidenceThumbs?.[selections[slot.key]]?<img src={evidenceThumbs[selections[slot.key]]} alt={slot.label}/>:<span>ยังไม่ได้เลือกภาพ</span>}</div></label>)}</div>
    {!unique&&<p className="cr-error">กรุณาเลือกภาพคนละไฟล์ให้ครบทั้ง 3 ช่อง</p>}
    {!canExport&&caseId&&!readOnly&&<p className="cr-muted">บันทึกข้อมูลและภาพทั้ง 3 ช่องก่อนสร้างภาพรายงาน จากนั้นรอโหลดประวัติให้เสร็จ</p>}
    {loadError&&<p className="cr-error">โหลดประวัติ LPR ไม่สำเร็จ: {loadError}</p>}{loading&&<p className="cr-muted">กำลังโหลดประวัติและภาพหลักฐาน...</p>}
    {copyNotice&&<p className="cr-lpr2-copy-notice" role="status">{copyNotice}</p>}
    {copyPages.length>1&&canCopyExport&&<div className="cr-lpr2-copy-pages"><label>คัดลอกหน้ารายงาน <select value={copyPage} disabled={Boolean(busy)} onChange={e=>setCopyPage(Number(e.target.value))}>{copyPages.map((_,i)=><option key={i} value={i}>หน้า {i+1}/{copyPages.length}</option>)}</select></label><button type="button" className="cr-btn" disabled={Boolean(busy)} onClick={copySelectedPage}><Copy size={15}/> คัดลอกหน้านี้</button></div>}
    {!readOnly&&active?.status==='submitted'&&<p className="cr-muted">ภาพที่บันทึกระหว่างแก้ไขจะอยู่ในหลักฐานรอบันทึก · กดบันทึกการแก้ไขเพื่อยืนยัน</p>}
    {logoPending&&<p className="cr-muted">กำลังโหลดโลโก้ศูนย์...</p>}
    {!logoPending&&logoResult.center===logoCenter&&logoResult.state==='error'&&<p className="cr-muted">โหลดโลโก้ศูนย์ไม่ได้ · ใช้ไอคอนกล้องแทน โดยไม่เปลี่ยนสิทธิ์ Storage</p>}
    <div className="cr-lpr2-preview-tools cr-lpr2-image-toolbar">
      <div className="cr-lpr2-toolbar-info">
        <strong>พรีวิวรายงานแนวนอน</strong>
      {!readOnly&&<p className="cr-muted">{previewEditable?'คลิกผลตรวจสอบหรือสถานะ Action Plan ของใบคำร้องนี้เพื่อเปลี่ยนค่า · กดเพิ่ม/แก้ไขหมายเหตุในกล่องตรวจสอบ · บันทึกด้วยปุ่มเดิม':'บันทึกใบคำร้องและรอโหลดประวัติก่อนแก้ผลในพรีวิว'}</p>}
      </div>
      <div className="cr-actions">
        {!readOnly&&<button type="button" className="cr-btn cr-primary" disabled={!canExport||Boolean(busy)} onClick={()=>onGenerate()} title={canExport?'บันทึกภาพรายงานเป็นหลักฐานแนบของใบคำร้องนี้':'บันทึกข้อมูลและภาพหลักฐานก่อนสร้างรายงาน'}><FileImage size={17}/> {busy==='report'?'กำลังสร้างภาพ…':'บันทึกภาพลงในเคส'}</button>}
        <button type="button" className="cr-btn cr-lpr2-copy-button" disabled={!canCopyExport||Boolean(busy)} onClick={copyReport} title="คัดลอกภาพ PNG ไปยัง Clipboard"><Copy size={17}/> {busy==='report-copy'?'กำลังคัดลอก…':'คัดลอกภาพ'}</button>
      </div>
    </div>
    {pendingReports.length>0&&<div className="cr-section-pending-lpr"><b>ภาพรายงานรอบันทึก ({pendingReports.length})</b>{pendingReports.map(f=><div className="cr-file" key={f.id}><span>{f.file_name}</span><button type="button" className="cr-btn" disabled={Boolean(busy)} onClick={()=>onRemovePendingReport?.(f)}>นำออก</button></div>)}</div>}
    {sectionFooter}
    <div className="cr-lpr2-viewport" ref={viewport}><div className="cr-lpr2-fit" style={{width:reportWidth*scale,height:sheetHeight*scale}}><div className="cr-lpr2-sheet" ref={reportRef} style={{transform:`scale(${scale})`}}>
      <header className="cr-lpr2-head"><div className="cr-lpr2-head-icon">{centerLogo?<img src={centerLogo} alt="โลโก้ศูนย์" onError={()=>setLogoResult(old=>old.center===logoCenter?{center:logoCenter,state:'error',url:''}:old)}/>:<Camera size={70}/>}</div><div className="cr-lpr2-head-main"><small>CCTV · LPR MONTHLY REPORT</small><h2>รายงานเฝ้าระวังรถ LPR</h2><span>ศูนย์ {centerNames[report?.center_id]||centerNames[active?.center_id]||'—'} | ประจำเดือน {monthName(report?.month)}</span></div><div className="cr-lpr2-count"><div className="cr-lpr2-count-icon"><Car size={40} aria-hidden="true"/></div><div className="cr-lpr2-count-content"><span className="cr-lpr2-count-label">ตรวจพบทั้งหมด</span><strong><span className="cr-lpr2-count-number">{events.length}</span><span className="cr-lpr2-count-unit">ครั้ง</span></strong></div></div><div className="cr-lpr2-month"><CalendarDays size={42}/><div>เดือนรายงาน<b>{monthName(report?.month)}</b></div></div></header>
      <main className="cr-lpr2-content"><div className="cr-lpr2-summary" style={{'--lpr-target-width':`${targetPercent}%`}}><section className="cr-lpr2-section"><SectionTitle Icon={Car}>ข้อมูลรถเป้าหมาย</SectionTitle><div className="cr-lpr2-target"><div><b>ทะเบียนรถ</b><strong>{reportPlate}</strong></div>{TARGET_FIELDS.map(([k,label])=><div key={k}><b>{label}</b><span>{shownReview[k]||'—'}</span></div>)}</div><small className="cr-lpr2-source">ข้อมูลประกอบจากใบคำร้อง {active?.case_reference||'—'} · {shownReview.source_id?'มีการนำข้อมูลจาก Blacklist':'ข้อมูลที่เจ้าหน้าที่บันทึก'}</small></section>
      <section className="cr-lpr2-section"><SectionTitle Icon={ClipboardCheck}>การตรวจสอบและ Action Plan</SectionTitle><div className="cr-lpr2-summary-rows"><div><span>ตรวจสอบความถูกต้องของข้อมูล</span><b>{checksSummary}/{events.length*CHECKS.length} รายการถูกต้อง</b></div>{planBlocks.map((block,i)=><section key={`${block.category}-${i}`} className="cr-lpr2-matrix-block" data-lpr-plan-block="true">
        <h5>Action Plan {block.category} · {categoryTitle(block.category)}</h5>
        <table className="cr-lpr2-matrix" aria-label={`Action Plan ${block.category}`}><thead><tr><th scope="col">หัวข้อดำเนินการ</th>{block.entries.map(({event,index})=><th scope="col" key={event.case_id} data-lpr-plan-index={index}>ครั้งที่ {index+1}<small>{getReview(event).tracking_code||"\u00a0"}</small></th>)}</tr></thead>
        <tbody>{actionsFor(block.category).map(([k,label])=><tr key={k}><th scope="row">{label}</th>{block.entries.map(({event,index})=>{const v=getReview(event).actions[k]||'pending';return <td key={event.case_id} data-lpr-plan-index={index}>{canEditEvent(event)?<button type="button" className={`cr-lpr2-matrix-status cr-lpr2-${v} cr-lpr2-interactive`} title={`${label} · ${statusLabel(v,true)} · คลิกเปลี่ยนสถานะ`} aria-label={`${label}: ${statusLabel(v,true)} คลิกเปลี่ยนสถานะ`} onClick={()=>advanceStatus(event,'actions',k)}>{v==='done'?'เรียบร้อย':v==='na'?'ไม่เกี่ยวข้อง':'รอดำเนินการ'}</button>:<span className={`cr-lpr2-matrix-status cr-lpr2-${v}`}>{v==='done'?'เรียบร้อย':v==='na'?'ไม่เกี่ยวข้อง':'รอดำเนินการ'}</span>}</td>})}</tr>)}
        {Array.from({length:Math.max(0,5-actionsFor(block.category).length)},(_,j)=><tr key={`spacer-${j}`} className="cr-lpr2-matrix-spacer" aria-hidden="true"><td/>{block.entries.map(({event,index})=><td key={event.case_id} data-lpr-plan-index={index}/>)}</tr>)}
        </tbody></table>
      </section>)}{(unassignedPlans>0||!events.length)&&<div><span>ยังไม่ระบุหมวด Action Plan</span><b>{unassignedPlans} ครั้ง</b></div>}</div><small className="cr-lpr2-source">ผล Action Plan แยกตามครั้งที่ตรวจพบ · ผลตรวจสอบอยู่ข้างภาพแต่ละ Alert</small></section></div>
      <section className="cr-lpr2-section"><SectionTitle Icon={Clock}>ประวัติการตรวจพบ</SectionTitle>{!events.length&&<div className="cr-lpr2-empty">ยังไม่มีประวัติ LPR · กรุณาบันทึกข้อมูลเคสก่อน</div>}{events.map((event,i)=>{const r=getReview(event);return <article className="cr-lpr2-alert" key={event.case_id} data-lpr-alert-index={i}>
        <div className="cr-lpr2-alert-grid"><div className="cr-lpr2-meta"><div className="cr-lpr2-alert-head"><strong>ALERT {pad(i)}</strong><b>ใบคำร้อง {event.case_reference||'—'}</b></div><dl><dt>วันที่</dt><dd>{formatDate(event.event_date)}</dd><dt>เวลา</dt><dd>{formatTime(event.event_time)}</dd><dt>ศูนย์</dt><dd>{centerNames[event.center_id]||'—'}</dd><dt>เจ้าหน้าที่</dt><dd><FitMetaText value={event.operator_name||'—'}/></dd><dt>สถานที่</dt><dd><FitMetaText value={event.camera_name||event.camera_ip||'—'}/></dd></dl></div>
          <aside className={`cr-lpr2-side-checks${r.note?' cr-lpr2-has-note':''}`} aria-label="ผลตรวจสอบข้อมูล">
            <div className="cr-lpr2-side-checks-head"><ClipboardCheck size={22}/> ตรวจสอบ</div>
            <div className="cr-lpr2-side-checks-list">{CHECKS.map(([k,label])=>canEditEvent(event)?<button type="button" className="cr-lpr2-side-check-row cr-lpr2-interactive" key={k} title={`${label}: ${statusLabel(r.checks[k])} · คลิกเปลี่ยนสถานะ`} aria-label={`${label}: ${statusLabel(r.checks[k])} คลิกเปลี่ยนสถานะ`} onClick={()=>advanceStatus(event,'checks',k)}><span>{label}</span><CheckMark value={r.checks[k]}/></button>:<div className="cr-lpr2-side-check-row" key={k}><span>{label}</span><CheckMark value={r.checks[k]}/></div>)}</div>
            {r.note&&<div className="cr-lpr2-side-note"><b>หมายเหตุ</b><span>{r.note}</span></div>}
            {canEditEvent(event)&&<button type="button" className="cr-lpr2-note-add" data-lpr-preview-only="true" onClick={()=>openNote(event)} title={r.note?'แก้ไขหมายเหตุ':'เพิ่มหมายเหตุ'}><Pencil size={15}/>{r.note?'แก้ไขหมายเหตุ':'+ เพิ่มหมายเหตุ'}</button>}
          </aside>
          {SLOT_FIELDS.map(slot=><Evidence key={slot.key} src={imageUrls[event[slot.pathKey]]} label={slot.label} Icon={slot.Icon} onOpen={async image=>{if(document.fullscreenElement){try{await document.exitFullscreen()}catch{}}setViewer(image)}}/>)}</div>


      </article>})}</section>
      {events.length>0&&<div className="cr-lpr2-timeline"><div className="cr-lpr2-timeline-title"><Clock size={30}/><span><strong>Timeline</strong><span>การตรวจพบ</span></span></div><div className="cr-lpr2-timeline-track">{events.map((e,i)=><div className="cr-lpr2-timeline-node" key={e.case_id} data-lpr-timeline-index={i}><i/><div><strong>ALERT {pad(i)}</strong><span>{formatDate(e.event_date)} · {formatTime(e.event_time)}</span><span>{e.camera_name||e.camera_ip||'—'}</span></div></div>)}</div></div>}
      </main><footer className="cr-lpr2-footer"><Shield size={28}/> ระบบบริหารจัดการข้อมูล CCTV <span>ศูนย์ {centerNames[active?.center_id]||centerNames[report?.center_id]||'—'}</span><span data-lpr-export-page="true"/></footer>
    </div></div></div>
    {noteEditor&&<div className="cr-evidence-overlay" onMouseDown={()=>setNoteEditor(null)}><section className="cr-evidence-dialog cr-lpr2-note-dialog" role="dialog" aria-modal="true" aria-label="หมายเหตุการตรวจสอบ" onMouseDown={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setNoteEditor(null)}}}><div className="cr-evidence-head"><strong>หมายเหตุการตรวจสอบ · ใบคำร้อง {active?.case_reference||'—'}</strong><button type="button" className="cr-btn" onClick={()=>setNoteEditor(null)}>ปิด ✕</button></div><div className="cr-lpr2-note-body"><textarea autoFocus rows={5} maxLength={2000} value={noteEditor.text} disabled={!previewEditable} onChange={e=>setNoteEditor(old=>({...old,text:e.target.value}))} placeholder="ระบุหมายเหตุ หรือเว้นว่าง"/><div className="cr-actions"><button type="button" className="cr-btn" onClick={()=>setNoteEditor(null)}>ยกเลิก</button><button type="button" className="cr-btn cr-primary" disabled={!previewEditable} onClick={applyNote}>ใช้หมายเหตุ</button></div><p className="cr-muted">กดปุ่มบันทึกใบคำร้องเดิมอีกครั้งเพื่อบันทึกลงฐานข้อมูล</p></div></section></div>}
    {viewer&&<div className="cr-evidence-overlay" onMouseDown={()=>setViewer(null)}><section className="cr-evidence-dialog" role="dialog" aria-modal="true" aria-label={viewer.label} onMouseDown={e=>e.stopPropagation()}><div className="cr-evidence-head"><strong>{viewer.label}</strong><button type="button" className="cr-btn" onClick={()=>setViewer(null)}>ปิด ✕</button></div><div className="cr-evidence-stage"><img src={viewer.src} alt={viewer.label}/></div></section></div>}
  </div>
}

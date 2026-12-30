// CCTV_REQUEST_EXPORT_LOCATION_V1
// CCTV_REQUESTS_FILTER_CLASSIFICATION_V1
// CCTV_CASE_LAYOUT_LINE_FLAGS_V1
// CCTV_REQUESTS_CASE_DELETE_V3
// CCTV_REQUESTS_PDF_WARNING_V1
// CCTV_LPR_SAVE_COPY_IMAGE_V1
// CCTV_LPR_PREVIEW_POLISH_V1
// CCTV_LPR_INTERACTIVE_PREVIEW_V1
// CCTV_LPR_ACTION_MATRIX_V1
// CCTV_LPR_LANDSCAPE_REVIEW_V1
// CCTV_REQUESTS_CASE_WORKFLOW_V1
// CCTV_REQUESTS_ADMIN_ALL_V1
// CCTV_REQUESTS_CENTRAL_READ_V1
// CCTV_REQUESTS_RELIABILITY_V1
// CCTV_REQUESTS_HARD_DELETE_V2
// CCTV_REQUESTS_CASE_ACTIONS_V1
// CCTV_REQUESTS_LPR_FIELDS_BOTTOM_V2
// CCTV_REQUESTS_LPR_MONTHLY_V1
// CCTV_REQUESTS_MANUAL_CASE_V4
// CCTV_REQUESTS_FORM_V3_20261109
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, RefreshCw, UploadCloud, Download, Send, Save, Pencil, FileImage, FileText,
  Video, Trash2, Search, UserPlus, ArrowLeft, Camera, FileArchive, CheckCircle2 } from 'lucide-react'
import * as tus from 'tus-js-client'
import html2canvas from 'html2canvas'
import JSZip from 'jszip'
import * as XLSX from 'xlsx'
import { supabase } from '../../lib/supabase'
import './CctvRequests.css'
import pdfWorker09 from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import CctvLprMonthlyReport, { normalizeLprReview } from './CctvLprMonthlyReport'
import CctvRequestLineShare from './CctvRequestLineShare'
import { Share2, FileSpreadsheet } from 'lucide-react'
import { downloadCctvExcel, submittedForExcel } from './cctvRequestExcelExport'

const BUCKET = 'cctv-request-assets'
const LIMIT = 200 * 1024 * 1024
const CENTER_NAMES = { 1:'นราธิวาส',2:'ปัตตานี',4:'หาดใหญ่',7:'ตากใบ',8:'สุไหง-โกลก',9:'เบตง' }

// CCTV_REQUESTS_LPR_MONTHLY_V1: LPR/AI classification and Thai registration provinces.
const LPA_AI_SUBTYPES = ['LPR', 'FACE ID', 'IVA', 'อื่นๆ']
const LPR_PROVINCES = ['กรุงเทพมหานคร','กระบี่','กาญจนบุรี','กาฬสินธุ์','กำแพงเพชร','ขอนแก่น','จันทบุรี','ฉะเชิงเทรา','ชลบุรี','ชัยนาท','ชัยภูมิ','ชุมพร','เชียงราย','เชียงใหม่','ตรัง','ตราด','ตาก','นครนายก','นครปฐม','นครพนม','นครราชสีมา','นครศรีธรรมราช','นครสวรรค์','นนทบุรี','นราธิวาส','น่าน','บึงกาฬ','บุรีรัมย์','ปทุมธานี','ประจวบคีรีขันธ์','ปราจีนบุรี','ปัตตานี','พระนครศรีอยุธยา','พะเยา','พังงา','พัทลุง','พิจิตร','พิษณุโลก','เพชรบุรี','เพชรบูรณ์','แพร่','ภูเก็ต','มหาสารคาม','มุกดาหาร','แม่ฮ่องสอน','ยโสธร','ยะลา','ร้อยเอ็ด','ระนอง','ระยอง','ราชบุรี','ลพบุรี','ลำปาง','ลำพูน','เลย','ศรีสะเกษ','สกลนคร','สงขลา','สตูล','สมุทรปราการ','สมุทรสงคราม','สมุทรสาคร','สระแก้ว','สระบุรี','สิงห์บุรี','สุโขทัย','สุพรรณบุรี','สุราษฎร์ธานี','สุรินทร์','หนองคาย','หนองบัวลำภู','อ่างทอง','อำนาจเจริญ','อุดรธานี','อุตรดิตถ์','อุทัยธานี','อุบลราชธานี']
const newLprSelections = () => ({ plate:'', face:'', overview:'' })

const SHIFTS = { morning:'กะเช้า', afternoon:'กะบ่าย', night:'กะดึก' }
const EVENT_TYPES = [
  { value: 1, label: 'เหตุการณ์ความไม่สงบ' },
  { value: 2, label: 'อุบัติเหตุ' },
  { value: 3, label: 'อาชญากรรม' },
  { value: 4, label: 'LPR/AI' },
]
const REPORT_COLUMNS = [
  'เลขเคส','วันที่ข้อมูล','เวลา','เจ้าหน้าที่ Operator','ประเภทเหตุ','รหัสเหตุ',
  'วันที่เกิดเหตุ','เวลาเกิดเหตุ','ที่มา alarm','IP Address','Lat','Long','CCTV แห่งชาติ',
]
const todayTH = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Bangkok'})
const nowTH = () => new Date().toLocaleTimeString('en-GB',{timeZone:'Asia/Bangkok',hour:'2-digit',minute:'2-digit',hour12:false})
const shiftNow = () => { const h = Number(nowTH().slice(0,2)); return h < 8 ? 'night' : h < 16 ? 'morning' : 'afternoon' }
const monthAfter = month => { const [y,m] = month.split('-').map(Number); return `${y + (m === 12 ? 1 : 0)}-${String(m === 12 ? 1 : m+1).padStart(2,'0')}-01` }
const CASE_FLAGS = [
  {key:'is_special',revision:'special_revision',kind:'special',label:'คดีพิเศษ',description:'คดีใหญ่ เช่น ระเบิด ยิง หรือเคสที่ใช้ระบบของโครงการสืบสวน ขยายผล หรือจับกุมได้ สามารถนำเสนอเป็นผลงานของโครงการ'},
  {key:'is_important',revision:'priority_revision',kind:'important',label:'คดีสำคัญ',description:'คดีที่มีความรุนแรงหรือมีความสำคัญ เช่น ระเบิด ยิง คดีเกี่ยวกับอาวุธปืน ค้ามนุษย์ แรงงานต่างด้าว จับยาเสพติดล็อตใหญ่ รวมถึงเคส LPR และ Face ID'},
  {key:'is_monthly_pick',revision:'monthly_pick_revision',kind:'monthly',label:'คดีน่าสนใจประจำเดือน',description:'คดีรุนแรงหรือโดดเด่นประจำเดือนที่เจ้าหน้าที่เลือกเอง ศูนย์ละ 1 เคสต่อเดือน อิงวันที่เขียนคำร้อง'},
]
const CASE_FLAG_COLUMNS='id,center_id,record_date,status,is_important,priority_revision,is_special,special_revision,is_monthly_pick,monthly_pick_revision,monthly_pick_case_id'
const defaultCaseFilters = center => {const day=todayTH();return {center,mode:'month',day,month:day.slice(0,7),year:String(Number(day.slice(0,4))+543),from:day.slice(0,7)+'-01',to:day,search:'',source:'all',event:'all',national:'all',status:'all',is_important:'all',is_special:'all',is_monthly_pick:'all',linkId:null}}
const caseDateBounds = f => {
  if(f.linkId)return {linkId:f.linkId}
  const validDay = s => /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s) && Number(s.slice(0,4))>=1900 && Number(s.slice(0,4))<=9998 && !Number.isNaN(Date.parse(s)) && new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s
  if(f.mode==='day' && validDay(f.day))return {start:f.day,end:f.day}
  if(f.mode==='month' && /^\d{4}-(0[1-9]|1[0-2])$/.test(f.month) && Number(f.month.slice(0,4))>=1900 && Number(f.month.slice(0,4))<=9998)return {start:f.month+'-01',end:monthAfter(f.month),exclusive:true}
  if(f.mode==='year' && /^\d{4}$/.test(f.year)){const y=Number(f.year)-543;if(y>=1900&&y<=9456)return {start:`${y}-01-01`,end:`${y+1}-01-01`,exclusive:true}}
  if(f.mode==='range' && validDay(f.from) && validDay(f.to) && f.from<=f.to)return {start:f.from,end:f.to}
  return null
}
const casePeriodLabel = f => f.linkId?'เฉพาะใบคำร้องจาก LINE':f.mode==='day'?f.day:f.mode==='month'?f.month:f.mode==='year'?`พ.ศ. ${f.year}`:`${f.from} ถึง ${f.to}`
const caseArchivePeriod = f => f.linkId?'LINE':f.mode==='day'?f.day:f.mode==='month'?f.month:f.mode==='year'?f.year:`${f.from}_${f.to}`
const readableSize = n => n < 1048576 ? `${(n/1024).toFixed(0)} KB` : `${(n/1048576).toFixed(1)} MB`
const caseLabel = c => {
  if (c?.case_reference) return c.case_reference
  return c?.case_number != null
    ? `CR-${String(c.case_number).padStart(6,'0')}` // legacy fallback only
    : 'ยังไม่มีเลขเคส'
}
// CCTV_REQUESTS_SECTION_EDIT_V1: sort numeric case references, not creation time.
const caseReferenceParts = c => {
  const match=String(c.case_reference||'').match(/^(\d{1,9})\/(\d{1,15})$/)
  const number = (v, fallback) => {
    if(v===null||v===undefined||v==='')return fallback
    const n=Number(v)
    return Number.isSafeInteger(n)&&n>0?n:fallback
  }
  return {monthly:number(c.case_monthly_no,number(match?.[1],0)),
    project:number(c.case_project_no,number(match?.[2],0)),
    month:String(c.case_reference_month||c.record_date||c.report_date||'').slice(0,7)}
}
const compareCaseReferences = (a,b,allCenters) => {
  const x=caseReferenceParts(a), y=caseReferenceParts(b)
  if(Boolean(x.monthly)!==Boolean(y.monthly))return y.monthly?1:-1
  return (allCenters ? (y.project-x.project || y.month.localeCompare(x.month) || y.monthly-x.monthly)
    : (y.month.localeCompare(x.month) || y.monthly-x.monthly || y.project-x.project))
    || String(b.created_at||'').localeCompare(String(a.created_at||''))
    || String(a.id||'').localeCompare(String(b.id||''))
}
const SECTION_LABELS={incident:'ข้อมูลเหตุการณ์',officers:'เจ้าหน้าที่ผู้ขอ',evidence:'หลักฐานแนบเคส',lpr:'รายงาน LPR'}
// CCTV_REQUESTS_MONTHLY_FILE_UI_V1
const errMessage = e => {
  const raw=String(e?.message||e||'')
  console.warn('CCTV Requests diagnostic:',e)
  const rules=[
    [/duplicate case number|cr_case_month_no_uq|cr_case_project_no_uq/i,'เลขเคสรายเดือนหรือเลขสะสมซ้ำในศูนย์นี้ กรุณาตรวจสอบเลขเคส'],
    [/case changed|stale revision/i,'ข้อมูลเคสถูกแก้ไขแล้ว กรุณาเปิดเคสใหม่ก่อนบันทึก'],
    [/authentication required|jwt expired|invalid jwt/i,'กรุณาเข้าสู่ระบบใหม่'],
    [/permission denied|not authorized|row.level security|42501/i,'ไม่มีสิทธิ์ดำเนินการกับข้อมูลนี้ กรุณาตรวจสอบสิทธิ์บัญชี'],
    [/required case fields/i,'ข้อมูลเหตุการณ์ไม่ครบ กรุณาตรวจสอบช่องที่จำเป็น'],
    [/at least one requesting officer|select exactly one officer/i,'กรุณาเลือกเจ้าหน้าที่ผู้ขอ 1 คน'],
    [/pdf request is required/i,'ไม่พบไฟล์ PDF ใบคำร้อง กรุณาแนบ PDF ในหลักฐานแนบเคส'],
    [/lpr report image required/i,'ยังไม่มีภาพรายงาน LPR กรุณาสร้างและบันทึกภาพรายงาน'],
    [/invalid officer full name/i,'ชื่อ-สกุลเจ้าหน้าที่ไม่ถูกต้องหรือยาวเกิน 200 ตัวอักษร'],
    [/officer field exceeds/i,'ข้อมูลทะเบียนเจ้าหน้าที่ยาวเกินที่กำหนด'],
    [/officer not found/i,'ไม่พบเจ้าหน้าที่ในทะเบียน'],
    [/invalid evidence|invalid upload reservation/i,'หลักฐานหรือสิทธิ์อัปโหลดไม่ถูกต้อง กรุณาเปิดเคสใหม่'],
    [/invalid.*(ip|inet)|invalid input syntax for type inet/i,'IP Address กล้องไม่ถูกต้อง กรุณาตรวจสอบรูปแบบ IP'],
    [/failed to fetch|networkerror|network request|timeout|timed out/i,'ติดต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาตรวจสอบเครือข่ายและเปิดเคสใหม่เพื่อตรวจสอบผลก่อนลองอีกครั้ง'],
    [/password.*pdf|password required|password exception/i,'PDF มีรหัสผ่าน กรุณาแนบ PDF ที่เปิดอ่านได้'],
    [/invalid pdf|invalidpdf|missing pdf/i,'ไม่สามารถเปิดเอกสาร PDF ได้ กรุณาตรวจสอบไฟล์ต้นฉบับ'],
    [/object not found|not found/i,'ไม่พบข้อมูลหรือไฟล์ที่ร้องขอ กรุณาเปิดรายการใหม่'],
    [/payload too large|file.*too large|size limit/i,'ไฟล์มีขนาดเกินที่ระบบกำหนด กรุณาตรวจสอบขนาดหลักฐาน'],
  ]
  for(const [pattern,msg] of rules)if(pattern.test(raw))return msg
  if(/[\u0e00-\u0e7f]/.test(raw))return raw
  return 'ดำเนินการไม่สำเร็จ กรุณาตรวจสอบข้อมูลและลองใหม่ หากยังพบปัญหาให้แจ้งผู้ดูแลระบบ'
}
const MONTHLY_EMPTY={pdf_file_id:null,image1_file_id:null,image2_file_id:null,revision:0}
const monthlyWarning = s => {
  if(!s)return 'ยังตรวจสอบไฟล์รายงานประจำเดือนไม่ได้'
  const missing=[]
  if(!s.pdf_file_id)missing.push(Number(s.pdf_count)===0?'ไม่พบ PDF ใบคำร้อง':'กรุณาเลือก PDF ใบคำร้อง 1 ไฟล์')
  const n=Number(Boolean(s.image1_file_id))+Number(Boolean(s.image2_file_id))
  if(n<2)missing.push(`กรุณาเลือกภาพประกอบอีก ${2-n} ภาพ (${n}/2 ภาพ)`)
  return missing.join(' · ')
}
const FIELD_NAMES={
  case_reference:'เลขเคส (รายเดือน / สะสม)',report_date:'วันที่รายงาน (ชั่วโมงที่ 8)',shift:'กะรายงาน (ชั่วโมงที่ 8)',operator_name:'Operator',alarm_source:'ที่มา Alarm',record_date:'วันที่เขียนคำร้อง',record_time:'เวลาเขียนคำร้อง',event_type_code:'ประเภทเหตุ',event_date:'วันที่เกิดเหตุ',event_time:'เวลาเกิดเหตุ',national_cctv_unit:'CCTV แห่งชาติ',camera_ip:'IP Address กล้อง',lpaSubtype:'หัวข้อย่อย LPR/AI',plateLetters:'หมวดอักษรทะเบียน',plateNumber:'เลขทะเบียนรถ',plateProvince:'จังหวัดทะเบียน',officers:'เจ้าหน้าที่ผู้ขอ',evidence:'หลักฐานแนบเคส',lpr:'รายงาน LPR'
}
const issueKeys = msg => {
  const keys=[]
  if(/เลขเคส/.test(msg))keys.push('case_reference')
  if(/วันที่รายงาน/.test(msg))keys.push('report_date')
  if(/และกะ|กะรายงาน/.test(msg))keys.push('shift')
  if(/IP |IP นี้|ทะเบียนกล้อง/.test(msg))keys.push('camera_ip')
  if(/หัวข้อย่อย/.test(msg))keys.push('lpaSubtype')
  if(/หมวดอักษร/.test(msg))keys.push('plateLetters','plateNumber','plateProvince')
  if(/เจ้าหน้าที่ผู้ขอ/.test(msg))keys.push('officers')
  if(/PDF ใบคำร้อง|หลักฐาน|อัปโหลด/.test(msg))keys.push('evidence')
  if(/ภาพรายงาน LPR|ภาพทะเบียน|ภาพคนละไฟล์/.test(msg))keys.push('lpr')
  return keys
}
const blankForm = (centerId) => ({
  center_id: centerId, report_date: todayTH(), shift:shiftNow(), network_type:'general', camera_ip:'',
  record_date:todayTH(),record_time:nowTH(),operator_name:'',event_type_code:'',alarm_source:'ใบคำร้อง',
  event_date:todayTH(),event_time:nowTH(),event_description:'',event_location:null,national_cctv_unit:'',case_reference:'',cr_lpr_review:{},
})

const fileType = file => {
  if (file.type === 'application/pdf') return 'pdf'

  if (['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    return 'image'

  if (
    [
      'video/mp4',
      'video/quicktime',
      'video/webm',
      'video/x-matroska',
      'video/x-msvideo',
      'video/avi',
      'video/msvideo'
    ].includes(file.type) ||
    /\.avi$/i.test(file.name)
  ) return 'video'

  return null
}

const exportRow = c => [caseLabel(c),c.record_date||'',c.record_time||'',c.operator_name||'',
  EVENT_TYPES.find(t => t.value === Number(c.event_type_code))?.label || '',c.event_type_code||'',
  c.event_date||'',c.event_time||'',c.alarm_source||'',c.camera_ip||'',
  c.latitude ?? '',c.longitude ?? '',c.national_cctv_unit||'']
const safeName = name => String(name).replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,120)

// CCTV_REQUESTS_AVI_SPACING_V1
// Validate the AVI container header before normalizing browser MIME metadata.
// The original file bytes are uploaded unchanged.
const evidenceContentType = async file => {
  const mime = String(file.type || '').toLowerCase()
  const avi = /\.avi$/i.test(file.name) ||
    ['video/x-msvideo', 'video/avi', 'video/msvideo'].includes(mime)
  if (!avi) return file.type

  const h = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const fourCC = offset => String.fromCharCode(...h.slice(offset, offset + 4))
  if (h.length !== 12 || fourCC(0) !== 'RIFF' || fourCC(8) !== 'AVI ') {
    throw new Error('ไฟล์ AVI ไม่ถูกต้อง: ไม่พบ RIFF/AVI header')
  }
  return 'video/x-msvideo'
}

async function uploadObject(file, path, onProgress) {
  const contentType = await evidenceContentType(file)
  const { data:{session}, error:sessionError } = await supabase.auth.getSession()
  if (sessionError || !session?.access_token) throw new Error('กรุณาเข้าสู่ระบบใหม่')
  const url = String(import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/,'')
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) throw new Error('ไม่พบการตั้งค่า Supabase')
  return new Promise((resolve,reject) => {
    const task = new tus.Upload(file, {
      endpoint: `${url}/storage/v1/upload/resumable`,
      uploadDataDuringCreation: true,
      retryDelays: [0,3000,5000,10000,20000],
      chunkSize: 6 * 1024 * 1024,
      headers: { authorization:`Bearer ${session.access_token}`, apikey:key },
      metadata: { bucketName:BUCKET, objectName:path, contentType, cacheControl:'3600' },
      removeFingerprintOnSuccess:true,
      onProgress: (uploaded,total) => onProgress(Math.round((uploaded / total)*100)),
      onError: reject,
      onSuccess: resolve,
    })
    task.start()
  })
}

async function lookupActiveCameraByIP(centerId, rawIP) {
  const ip = String(rawIP || '').trim()
  if (!ip) return null
  const { data, error } = await supabase.from('camera_inventory')
    .select('id,name,ip,service_box,latitude,longitude,network_type')
    .eq('center_id',Number(centerId)).eq('ip',ip).eq('is_active',true).limit(3)
  if (error) throw error
  if (!data?.length) throw new Error('ไม่พบ IP ในทะเบียนกล้องที่เปิดใช้งานของศูนย์นี้')
  if (data.length > 1) throw new Error('IP ซ้ำระหว่างประเภทเครือข่ายของศูนย์นี้ กรุณาตรวจสอบทะเบียนกล้องก่อนบันทึก')
  return data[0]
}

function Field({label,required=false,children,issue}) {
  return <label className={`cr-field ${issue?'cr-field-invalid':''}`} data-cr-invalid={issue?'true':undefined}><span>{label}{required && ' *'}</span>{children}{issue&&<small className="cr-field-error" role="alert">{issue}</small>}</label>
}

// Read all matching rows, including when PostgREST caps a page below 200.
async function readAllPages(makeQuery, isCurrent = () => true) {
  const rows = []
  let offset = 0
  while (isCurrent()) {
    const {data, error} = await makeQuery().range(offset, offset + 199)
    if (error) throw error
    if (!isCurrent()) return null
    const page = data || []
    if (!page.length) return rows
    rows.push(...page)
    offset += page.length
  }
  return null
}

export default function CctvRequests({profile,caseLink,onCaseLinkConsumed}) {
  // CCTV_LINE_DEEP_LINK_V1
  const role = profile?.role
  const manager = role === 'admin' || role === 'supervisor'
  const central = role === 'center' && Number(profile?.center_id) === 10
  const canEdit = manager || (['center','operator'].includes(role) && [1,2,4,7,8,9].includes(Number(profile?.center_id)))
  const canBrowse = canEdit || central
  const canDeleteAny = profile?.active!==false && (role==='admin'||(['center','operator'].includes(role)&&[1,2,4,7,8,9].includes(Number(profile?.center_id))))
  const canChooseCenter = manager || central
  const [filters,setFilters] = useState(()=>defaultCaseFilters(central ? 0 : manager ? 1 : Number(profile?.center_id)))
  const [applied,setApplied] = useState(()=>defaultCaseFilters(central ? 0 : manager ? 1 : Number(profile?.center_id)))
  const center=applied.center
  const [flagState,setFlagState]=useState(null)
  const [flagReadError,setFlagReadError]=useState('')
  const [flagRefresh,setFlagRefresh]=useState(0)
  const [flagHelp,setFlagHelp]=useState(null)
  const [monthlyListError,setMonthlyListError]=useState('')
  const setFilter=(key,value)=>setFilters(old=>({...old,[key]:value,linkId:null}))
  const [cases,setCases] = useState([])
  const [cleanupPending,setCleanupPending] = useState([])
  const [cleanupReadError,setCleanupReadError] = useState('')
  const [pdfCheck,setPdfCheck] = useState({ids:null,error:''})
  const [officers,setOfficers] = useState([])
  const [operatorMembers,setOperatorMembers] = useState([])
  const [active,setActive] = useState(null)
  const [linkTarget,setLinkTarget] = useState(null)
  const [linkError,setLinkError] = useState('')
  const [linkLoading,setLinkLoading] = useState(Boolean(caseLink))
  const [editingSubmitted,setEditingSubmitted] = useState(false)
  const [pendingAdds,setPendingAdds] = useState([])
  const [pendingDeletes,setPendingDeletes] = useState([])
  const [pendingThumbs,setPendingThumbs] = useState({})
  const [downloadIds,setDownloadIds] = useState([])
  const [fileMode,setFileMode]=useState('')
  const [monthlyRows,setMonthlyRows]=useState({})
  const [monthlyState,setMonthlyState]=useState({caseId:null,row:null,error:''})
  const [monthlyDraft,setMonthlyDraft]=useState(MONTHLY_EMPTY)
  const [monthlyRefresh,setMonthlyRefresh]=useState(0)
  const [pdfInfo,setPdfInfo]=useState({id:null,pages:null,error:''})
  const [fieldIssues,setFieldIssues]=useState({})
  const formWrapRef=useRef(null)
  const [lineCaseId,setLineCaseId] = useState(null)
  const [form,setForm] = useState(() => blankForm(manager ? 1 : Number(profile?.center_id)))
  const [caseFiles,setCaseFiles] = useState([])
  const [lpaSubtype,setLpaSubtype] = useState('')
  const [plateLetters,setPlateLetters] = useState('')
  const [plateNumber,setPlateNumber] = useState('')
  const [plateProvince,setPlateProvince] = useState('')
  const [lprSelections,setLprSelections] = useState(newLprSelections)
  const [lprSavedSelections,setLprSavedSelections] = useState(newLprSelections)
  const [lprRefresh,setLprRefresh] = useState(0)
  // CCTV_LPR_OPTIONAL_NATIONAL_UNIT_V1
  const [lprOptionalOpen,setLprOptionalOpen] = useState(false)
  const lprOptional = Number(form.event_type_code)===4 && lpaSubtype==='LPR' &&
    Boolean(form.national_cctv_unit) && form.national_cctv_unit!=='ป้องกันปราบปราม'
  useEffect(()=>{setLprOptionalOpen(false)},[form.event_type_code,lpaSubtype,form.national_cctv_unit])
  // CCTV_REQUESTS_IMAGE_PREVIEW_V1: private image thumbnails and viewer
  const [evidenceThumbs, setEvidenceThumbs] = useState({})
  const [evidenceViewerId, setEvidenceViewerId] = useState(null)
  const [evidenceZoom, setEvidenceZoom] = useState(false)
  const [officerIds,setOfficerIds] = useState([])
  const [newOfficer,setNewOfficer] = useState(false)
  const [officerEdit,setOfficerEdit] = useState(null)
  const [officerEditError,setOfficerEditError] = useState('')
  const [officerForm,setOfficerForm] = useState({rank_name:'',full_name:'',position_name:'',affiliation:'',phone_number:''})
  const [camera,setCamera] = useState(null)
  const [busy,setBusy] = useState('')
  const [progress,setProgress] = useState(0)
  const [isDragging, setIsDragging] = useState(false)
  const [message,setMessage] = useState('')
  const [error,setError] = useState('')
  const filtersPending = JSON.stringify(filters)!==JSON.stringify(applied)
  const filterBounds=caseDateBounds(filters)
  const applyFilters=()=>{
    if(busy||listLoading||!filterBounds)return
    setLoadedScope(null);setListLoading(true);setMessage('');setError('')
    setApplied({...filters,search:filters.search.trim()})
    setFilters(old=>({...old,search:old.search.trim()}))
  }
  const [listLoading,setListLoading] = useState(true)
  const [loadedScope,setLoadedScope] = useState(null)
  const listSeq = useRef(0)
  const caseSeq = useRef(0)
  const cameraSeq = useRef(0)
  const listScope = JSON.stringify([applied,profile?.id||'',role||'',profile?.center_id||'',profile?.active])
  const scopeRef = useRef(listScope)
  scopeRef.current = listScope
  const listReady = loadedScope === listScope && !listLoading
  const [selectedImage,setSelectedImage] = useState(null)
  const [previewUrl,setPreviewUrl] = useState('')
  const lprReportRef = useRef(null)
  const saved = Boolean(active?.id)
  const flagKey=JSON.stringify([active?.id,active?.record_date,active?.updated_at,active?.status,profile?.id,role,profile?.center_id,profile?.active])
  const flagRecord=flagState?.key===flagKey?flagState.row:null
  const canSetFlags=profile?.active===true && saved && ['draft','submitted'].includes(active?.status) && (manager||central|| (canEdit && Number(active?.center_id)===Number(profile?.center_id)))
  useEffect(()=>{
    let live=true
    setFlagState(null);setFlagReadError('');setFlagHelp(null)
    if(!active?.id)return
    const read=async()=>{
      try{
        const {data,error}=await supabase.from('cr_cases_with_priority').select(CASE_FLAG_COLUMNS).eq('id',active.id).single()
        if(error)throw error
        if(!data||data.id!==active.id)throw new Error('ไม่พบสถานะใบคำร้อง')
        if(live)setFlagState({key:flagKey,row:data})
      }catch(e){if(live)setFlagReadError(errMessage(e))}
    }
    void read()
    return ()=>{live=false}
  },[flagKey,flagRefresh])
  const readOnly = (Boolean(active) && active.status !== 'draft' && !(editingSubmitted && active.status==='submitted')) || !canEdit
  const isRevision = Boolean(editingSubmitted && active?.status==='submitted' && canEdit)
  const sectionReadOnly = section => readOnly || (isRevision && editingSubmitted!==section)
  const incidentReadOnly = sectionReadOnly('incident')
  const officerReadOnly = sectionReadOnly('officers')
  const evidenceReadOnly = sectionReadOnly('evidence')
  const lprReadOnly = sectionReadOnly('lpr')
  const revisionFiles = isRevision ? [...caseFiles.filter(f=>!pendingDeletes.includes(f.id)),...pendingAdds] : caseFiles
  const persistedVisibleFiles = caseFiles.filter(f=>!isRevision||!pendingDeletes.includes(f.id))
  const pickedDownloads = persistedVisibleFiles.filter(f=>downloadIds.includes(f.id))
  const pickedBytes = pickedDownloads.reduce((n,f)=>n+Number(f.file_size_bytes||0),0)
  const resetRevision = () => {setLprOptionalOpen(false);setFileMode('');setFieldIssues({});setMonthlyState({caseId:null,row:null,error:''});setMonthlyRefresh(n=>n+1);setEditingSubmitted(false);setPendingAdds([]);setPendingDeletes([]);setDownloadIds([]);setNewOfficer(false);setOfficerEdit(null);setOfficerEditError('')}
  useEffect(()=>{
    const entries=pendingAdds.filter(f=>f.file_type==='image'||f.file_type==='lpr_report').map(f=>[f.id,URL.createObjectURL(f.file)])
    setPendingThumbs(Object.fromEntries(entries))
    return ()=>entries.forEach(([,url])=>URL.revokeObjectURL(url))
  },[pendingAdds])
  const lprReviewDirty = JSON.stringify(normalizeLprReview(form.cr_lpr_review)) !== JSON.stringify(normalizeLprReview(active?.cr_lpr_review))
  const automaticLocation = camera?.name ?? (String(form.camera_ip||'').trim()===String(active?.camera_ip||'').trim() ? active?.camera_name : '') ?? ''
  const eventLocation = form.event_location ?? automaticLocation
  const canRenderLpr = saved && !lprReviewDirty && (pendingAdds.every(f=>f.file_type==='lpr_report') && pendingDeletes.length===0 && ['case_reference','report_date','shift','record_date','record_time','operator_name','event_type_code','alarm_source','event_date','event_time','event_description','national_cctv_unit','camera_ip'].every(k=>String(form[k]??'')===String(active?.[k]??''))) && Number(form.event_type_code) === 4 && lpaSubtype === 'LPR' && ['plate','face','overview'].every(k=>Boolean(lprSelections[k])) && new Set(Object.values(lprSelections)).size === 3 && ['plate','face','overview'].every(k=>lprSelections[k]===lprSavedSelections[k])
  const canGenerateLpr = !lprReadOnly && canRenderLpr && pendingAdds.length===0
  const clearIssue = k => setFieldIssues(old=>{if(!old[k])return old;const next={...old};delete next[k];return next})
  const failFields = issues => {setFieldIssues(issues);setError(Object.values(issues).join(' · '))}
  const setField = (k,v) => {clearIssue(k);setForm(f=>({...f,...(k==='event_type_code'&&String(f[k])!==String(v)?{cr_lpr_review:{}}:{}),[k]:v}))}
  useEffect(()=>{
    if(!active||!error){setFieldIssues(old=>Object.keys(old).length?{}:old);return}
    const keys=issueKeys(error)
    if(keys.length)setFieldIssues(old=>Object.keys(old).length?old:Object.fromEntries(keys.map(k=>[k,error])))
  },[error,active?.id])
  useEffect(()=>{
    if(busy||!error||!Object.keys(fieldIssues).length)return
    const el=formWrapRef.current?.querySelector('[data-cr-invalid="true"]')
    if(el)el.scrollIntoView({block:'center',behavior:'smooth'})
  },[fieldIssues,busy,error])
  const monthlyEnabled=Boolean(saved && String(active?.report_date||'')>='2026-12-01' && ['draft','submitted'].includes(active?.status))
  const monthlyRow=monthlyState.caseId===active?.id?monthlyState.row:null
  const monthlyError=monthlyState.caseId===active?.id?monthlyState.error:''
  const monthlyPicks=fileMode==='monthly'?monthlyDraft:monthlyRow
  const monthlyPDF=caseFiles.find(f=>f.id===monthlyPicks?.pdf_file_id&&f.file_type==='pdf')
  useEffect(()=>{
    let cancelled=false
    setFileMode('');setDownloadIds([])
    if(!monthlyEnabled){setMonthlyState({caseId:null,row:null,error:''});return}
    const id=active.id
    setMonthlyState({caseId:id,row:null,error:''})
    ;(async()=>{
      try{
        const {data,error}=await supabase.from('cr_monthly_file_status').select('*').eq('case_id',id).maybeSingle()
        if(error)throw error
        if(!data)throw new Error('ไม่พบสถานะไฟล์รายงานประจำเดือนของเคสนี้')
        if(!cancelled){setMonthlyState({caseId:id,row:data,error:''});setMonthlyRows(old=>({...old,[id]:data}))}
      }catch(e){if(!cancelled)setMonthlyState({caseId:id,row:null,error:errMessage(e)})}
    })()
    return ()=>{cancelled=true}
  },[monthlyEnabled,active?.id,active?.report_date,caseFiles,monthlyRefresh])
  useEffect(()=>{
    let cancelled=false,task
    setPdfInfo({id:null,pages:null,error:''})
    if(!monthlyPDF||!monthlyEnabled)return
    const f=monthlyPDF
    ;(async()=>{
      try{
        if(Number(f.file_size_bytes)>25*1024*1024)throw new Error('PDF มีขนาดเกิน 25 MB ที่รายงานประจำเดือนรองรับ')
        const {data,error}=await supabase.storage.from(BUCKET).download(f.storage_path)
        if(error)throw error
        if(cancelled)return
        const pdfjs=await import('pdfjs-dist')
        if(cancelled)return
        pdfjs.GlobalWorkerOptions.workerSrc=pdfWorker09
        task=pdfjs.getDocument({data:new Uint8Array(await data.arrayBuffer())})
        const pdf=await task.promise
        if(!cancelled)setPdfInfo({id:f.id,pages:pdf.numPages,error:''})
      }catch(e){if(!cancelled)setPdfInfo({id:f.id,pages:null,error:errMessage(e)})}
      finally{if(task)try{await task.destroy()}catch{}}
    })()
    return ()=>{cancelled=true;if(task)task.destroy().catch(()=>{})}
  },[monthlyEnabled,monthlyPDF?.id,monthlyPDF?.storage_path])
  const startMonthly = () => {
    if(!monthlyRow||!canEdit||isRevision||busy)return
    setMonthlyDraft({...monthlyRow});setFileMode('monthly');setDownloadIds([]);setError('');setFieldIssues({})
  }
  const toggleMonthlyImage = f => setMonthlyDraft(old=>{
    if(old.image1_file_id===f.id)return {...old,image1_file_id:old.image2_file_id||null,image2_file_id:null}
    if(old.image2_file_id===f.id)return {...old,image2_file_id:null}
    if(!old.image1_file_id)return {...old,image1_file_id:f.id}
    if(!old.image2_file_id)return {...old,image2_file_id:f.id}
    return old
  })
  const saveMonthlySelection = async () => {
    if(!monthlyRow||fileMode!=='monthly'||!canEdit||isRevision||busy)return
    setBusy('monthly');setError('');setMessage('');setFieldIssues({})
    try{
      const {data,error}=await supabase.rpc('cr_save_monthly_file_selection',{
        p_case_id:active.id,p_expected_revision:monthlyDraft.revision,
        p_pdf_file_id:monthlyDraft.pdf_file_id||null,p_image1_file_id:monthlyDraft.image1_file_id||null,p_image2_file_id:monthlyDraft.image2_file_id||null,
      })
      if(error)throw error
      if(data?.case_id!==active.id)throw new Error('ยังยืนยันผลการบันทึกไม่ได้ กรุณาเปิดเคสใหม่')
      setFileMode('');setMonthlyRefresh(n=>n+1);setMessage('บันทึกการเลือกไฟล์รายงานประจำเดือนแล้ว')
    }catch(e){failFields({evidence:errMessage(e)})}
    finally{setBusy('')}
  }
  const fileReportLabel = f => monthlyPicks?.pdf_file_id===f.id?'รายงานประจำเดือน ใบคำร้อง':monthlyPicks?.image1_file_id===f.id?'รายงานประจำเดือน ภาพที่ 1':monthlyPicks?.image2_file_id===f.id?'รายงานประจำเดือน ภาพที่ 2':''


  const reload = useCallback(async () => {
    const seq = ++listSeq.current
    const current = () => seq === listSeq.current && scopeRef.current === listScope
    const bounds=caseDateBounds(applied)
    if (!canBrowse || !bounds || !current()) return
    setListLoading(true); setLoadedScope(null); setError('')
    setCases([]); setOfficers([]); setOperatorMembers([]);setMonthlyRows({});setMonthlyListError('')
    setCleanupPending([]);setCleanupReadError('')
    setPdfCheck({ids:null,error:''})
    try {
      const [caseRows,officerRows,memberRows] = await Promise.all([
        readAllPages(() => {
          let q=supabase.from('cr_cases_with_priority').select('*')
          q=canChooseCenter&&center===0?q.in('center_id',[1,2,4,7,8,9]):q.eq('center_id',center)
          if(bounds.linkId)q=q.eq('id',bounds.linkId)
          else{
            q=q.gte('record_date',bounds.start)
            q=bounds.exclusive?q.lt('record_date',bounds.end):q.lte('record_date',bounds.end)
          }
          if(applied.source!=='all')q=q.eq('alarm_source',applied.source)
          if(applied.event!=='all')q=q.eq('event_type_code',Number(applied.event))
          if(applied.national!=='all')q=q.eq('national_cctv_unit',applied.national)
          if(applied.status!=='all')q=q.eq('status',applied.status)
          for(const f of CASE_FLAGS)if(applied[f.key]!=='all')q=q.eq(f.key,applied[f.key]==='yes')
          return q.order('created_at',{ascending:false}).order('id',{ascending:false})
        },current),
        readAllPages(() => {
          let q = supabase.from('cctv_request_officers').select('*')
          q = canChooseCenter && center === 0 ? q.in('center_id',[1,2,4,7,8,9]) : q.eq('center_id',center)
          if (!central) q = q.eq('is_active',true)
          return q.order('full_name').order('id')
        }, current),
        central ? Promise.resolve([]) : readAllPages(() => {
          let q = supabase.from('center_members').select('id,name,rank,center_id,active')
          q = canChooseCenter && center === 0 ? q.in('center_id',[1,2,4,7,8,9]) : q.eq('center_id',center)
          return q.eq('active',true).order('name').order('id')
        }, current),
      ])
      if (!current()) return
      // Query only registered PDF metadata in the current authorized case list.
      // A failed read is unknown, never a false missing-PDF warning.
      try {
        const ids = new Set()
        const caseIds = (caseRows || []).map(c=>c.id).filter(Boolean)
        for (let i=0; i<caseIds.length; i+=100) {
          const batch = caseIds.slice(i,i+100)
          const rows = await readAllPages(() => supabase.from('cctv_request_files')
            .select('id,case_id').in('case_id',batch).eq('file_type','pdf')
            .order('id',{ascending:true}), current)
          if (!current() || rows===null) return
          for (const row of rows) ids.add(row.case_id)
        }
        if (!current()) return
        setPdfCheck({ids,error:''})
      } catch (e) {
        if (!current()) return
        setPdfCheck({ids:null,error:errMessage(e)})
      }
      if(canDeleteAny){
        try{
          const {data,error}=await supabase.rpc('cr_deleted_case_pending',{p_case_id:null})
          if(error)throw error
          if(!current())return
          setCleanupPending(Array.isArray(data)?data:[])
        }catch(e){if(!current())return;setCleanupReadError(errMessage(e))}
      }
      try{
        const rows=[]
        const ids=(caseRows||[]).map(c=>c.id)
        for(let i=0;i<ids.length;i+=100){
          const page=await readAllPages(()=>supabase.from('cr_monthly_file_status').select('*').in('case_id',ids.slice(i,i+100)).order('case_id'),current)
          if(!current()||page===null)return
          rows.push(...page)
        }
        if(!current())return
        setMonthlyRows(Object.fromEntries(rows.map(r=>[r.case_id,r])))
      }catch(e){if(!current())return;setMonthlyListError(errMessage(e));console.warn('Monthly file status read:',e)}
      setCases(caseRows || [])
      setOfficers(officerRows || [])
      setOperatorMembers(memberRows || [])
      setLoadedScope(listScope)
    } catch(e) { if(current()) setError(errMessage(e)) }
    finally { if(current()) setListLoading(false) }
  },[canBrowse,canChooseCenter,central,canDeleteAny,center,applied,listScope])
  useEffect(()=>{ reload(); return ()=>{ ++listSeq.current } },[reload])
  useEffect(()=>()=>{ ++caseSeq.current },[])
  useEffect(()=>{ if(!active) setForm(blankForm(center)) },[center,active])
  useEffect(()=>{ if (!selectedImage) {setPreviewUrl('');return}
    let url = ''; let cancelled=false
    supabase.storage.from(BUCKET).download(selectedImage.storage_path).then(({data,error:downloadError})=>{
      if(cancelled||downloadError||!data)return
      url=URL.createObjectURL(data); setPreviewUrl(url)
    })
    return ()=>{cancelled=true; if(url)URL.revokeObjectURL(url)}
  },[selectedImage])

  // Download images using the signed-in user's Storage permissions (no public bucket).
  useEffect(() => {
    let cancelled = false
    const objectUrls = []
    setEvidenceThumbs({})
    for (const file of caseFiles) {
      if (file.file_type !== 'image' && file.file_type !== 'lpr_report') continue
      supabase.storage.from(BUCKET).download(file.storage_path)
        .then(({ data, error: downloadError }) => {
          if (downloadError || !data || cancelled) return
          const url = URL.createObjectURL(data)
          if (cancelled) { URL.revokeObjectURL(url); return }
          objectUrls.push(url)
          setEvidenceThumbs(prev => ({ ...prev, [file.id]: url }))
        })
        .catch(() => {}) // Keep the existing icon if a preview is unavailable.
    }
    return () => {
      cancelled = true
      objectUrls.forEach(url => URL.revokeObjectURL(url))
    }
  }, [caseFiles])

  // Keyboard: Esc closes, left/right moves between attached photos.
  useEffect(() => {
    if (!evidenceViewerId) return
    const onPreviewKey = e => {
      if (e.key === 'Escape') {
        setEvidenceViewerId(null)
        setEvidenceZoom(false)
      }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      const images = caseFiles.filter(f => f.file_type === 'image' || f.file_type === 'lpr_report')
      if (images.length < 2) return
      const i = images.findIndex(f => f.id === evidenceViewerId)
      if (i < 0) return
      const step = e.key === 'ArrowRight' ? 1 : -1
      setEvidenceViewerId(images[(i + step + images.length) % images.length].id)
      setEvidenceZoom(false)
    }
    window.addEventListener('keydown', onPreviewKey)
    return () => window.removeEventListener('keydown', onPreviewKey)
  }, [caseFiles, evidenceViewerId])

  const openCase = async (c,startEditing=false,requestedImageId=null) => {
    if (busy || (!listReady && c.id!==active?.id)) return
    resetRevision()
    const seq = ++caseSeq.current
    setBusy('open')
    setError('');setMessage('');setActive(c);setCamera(null)
    setForm({...blankForm(c.center_id),...c,event_type_code:c.event_type_code||''})
    setCaseFiles([]);setOfficerIds([]);setSelectedImage(null);setEvidenceViewerId(null);setEvidenceZoom(false)
    setLpaSubtype('');setPlateLetters('');setPlateNumber('');setPlateProvince('')
    setLprSelections(newLprSelections());setLprSavedSelections(newLprSelections())

    try {
      const {data:fresh,error:freshError}=await supabase.from('cctv_request_cases').select('*').eq('id',c.id).single()
      if(seq !== caseSeq.current)return
      if(freshError)throw freshError
      c=fresh
      setActive(c);setForm({...blankForm(c.center_id),...c,event_type_code:c.event_type_code||''})
      if(startEditing && c.status==='submitted' && typeof c.cr_edit_revision!=='number')throw new Error('ยังไม่ได้ติดตั้ง SQL สำหรับแก้ไขเคสหลังส่ง')
      const [files,related,lpaDetails] = await Promise.all([
        supabase.from('cctv_request_files').select('*').eq('case_id',c.id).order('created_at'),
        supabase.from('cctv_request_case_officers').select('officer_id').eq('case_id',c.id),
        supabase.from('cctv_request_lpa_ai_details').select('*').eq('case_id',c.id).maybeSingle(),
      ])
      if(seq !== caseSeq.current) return
      if(files.error) throw files.error
      if(related.error) throw related.error
      if(lpaDetails.error) throw lpaDetails.error
      const d = lpaDetails.data
      setLpaSubtype(d?.subtype || '')
      setPlateLetters(d?.plate_letters || '')
      setPlateNumber(d?.plate_number || '')
      setPlateProvince(d?.plate_province || '')
      const picks = {
        plate:d?.plate_image_id || '',
        face:d?.face_image_id || '',
        overview:d?.overview_image_id || '',
      }
      setLprSelections(picks)
      setLprSavedSelections({...picks})

      setCaseFiles(files.data||[])
      setOfficerIds(
        (related.data || [])
          .slice(0, 1)
          .map(x => x.officer_id)
      )
      if(central && c.camera_name){
        setCamera({name:c.camera_name,latitude:c.latitude,longitude:c.longitude,network_type:c.network_type})
      }
      if(!central && c.camera_inventory_id){
        const {data:cam,error:camError} = await supabase.from('camera_inventory')
          .select('id,name,ip,service_box,latitude,longitude,network_type')
          .eq('id',c.camera_inventory_id).maybeSingle()
        if(seq !== caseSeq.current) return
        if(camError) throw camError
        if(cam){setCamera(cam);setForm(f=>({...f,network_type:cam.network_type}))}
      }
      if(seq===caseSeq.current && Object.hasOwn(SECTION_LABELS,startEditing) && canEdit && c.status==='submitted')setEditingSubmitted(startEditing)
      if(seq===caseSeq.current && requestedImageId){
        const image=(files.data||[]).find(f=>f.id===requestedImageId && ['image','lpr_report'].includes(f.file_type))
        if(image){setEvidenceViewerId(image.id);setEvidenceZoom(false)}
        else setLinkError('ไม่พบภาพที่กดจาก LINE ในเคสนี้ อาจถูกลบหรือเปลี่ยนแปลงแล้ว สามารถดูหลักฐานปัจจุบันได้ด้านล่าง')
      }
    } catch(e){
      if(seq === caseSeq.current){setActive(null);setCaseFiles([]);setError(errMessage(e))}
    } finally {if(seq === caseSeq.current)setBusy('')}
  }
  // Resolve the case through existing RLS before selecting its actual center/month.
  // No center, date, file path or role is trusted from the URL.
  useEffect(()=>{
    if(!caseLink){setLinkLoading(false);return}
    let live=true
    setLinkLoading(true);setLinkError('');setLinkTarget(null)
    const load=async()=>{
      try{
        if(!caseLink.caseId)throw new Error('ลิงก์ใบคำร้องจาก LINE ไม่ถูกต้อง')
        if(!canBrowse||profile?.active!==true)throw new Error('บัญชีนี้ไม่มีสิทธิ์เปิดใบคำร้องจาก LINE')
        const {data:c,error:e}=await supabase.from('cctv_request_cases').select('id,center_id,record_date,status').eq('id',caseLink.caseId).maybeSingle()
        if(!live)return
        if(e){console.warn('CCTV deep link lookup',e);throw new Error('ไม่สามารถตรวจสอบใบคำร้องจาก LINE ได้ กรุณาตรวจสอบสิทธิ์หรือการเชื่อมต่อ')}
        if(!c||!Object.hasOwn(CENTER_NAMES,Number(c.center_id))||!['draft','submitted'].includes(c.status)||(!canChooseCenter&&Number(c.center_id)!==Number(profile?.center_id)))throw new Error('ไม่พบใบคำร้อง หรือบัญชีนี้ไม่มีสิทธิ์เข้าถึงเคสที่ได้รับจาก LINE')
        const targetMonth=String(c.record_date||'').slice(0,7)
        const next={...defaultCaseFilters(Number(c.center_id)),month:targetMonth}
        if(!caseDateBounds(next)){next.month=todayTH().slice(0,7);next.linkId=c.id}
        setLoadedScope(null);setListLoading(true);setFilters(next);setApplied(next)
        setLinkTarget({id:c.id,filters:next,imageId:caseLink.imageId})
      }catch(e){if(live){setLinkError(e.message||'เปิดใบคำร้องจาก LINE ไม่สำเร็จ');onCaseLinkConsumed?.()}}
      finally{if(live)setLinkLoading(false)}
    }
    load()
    return ()=>{live=false}
  },[caseLink,canBrowse,canChooseCenter,profile?.active,profile?.center_id,onCaseLinkConsumed])
  useEffect(()=>{
    if(!linkTarget||!listReady||busy||active||applied!==linkTarget.filters)return
    const c=cases.find(row=>row.id===linkTarget.id)
    setLinkTarget(null)
    onCaseLinkConsumed?.()
    if(!c){setLinkError('ไม่พบใบคำร้องในรายการที่มีสิทธิ์เข้าถึง กรุณาตรวจสอบว่าเคสยังอยู่ในระบบ');return}
    void openCase(c,false,linkTarget.imageId)
  },[linkTarget,listReady,busy,active,applied,cases,onCaseLinkConsumed])
  useEffect(()=>{
    if(linkTarget&&applied===linkTarget.filters&&!listLoading&&!listReady&&error){
      setLinkTarget(null);setLinkError('โหลดรายการใบคำร้องจาก LINE ไม่สำเร็จ กรุณากดโหลดเคสอีกครั้ง');onCaseLinkConsumed?.()
    }
  },[linkTarget,applied,listLoading,listReady,error,onCaseLinkConsumed])
  // CCTV_REQUESTS_CASE_DELETE_V3: delete DB first, then clean exact authorized paths.
  const cleanupDeletedCase = async caseId => {
    const {data:paths,error:listError}=await supabase.rpc('cr_deleted_case_pending',{p_case_id:caseId})
    if(listError)throw listError
    const errors=[]
    for(const bucket of ['cctv-request-assets','cctv-request-line-previews']){
      const names=(paths||[]).filter(p=>p.bucket===bucket).map(p=>p.path)
      for(let i=0;i<names.length;i+=100){
        try{
          const {error}=await supabase.storage.from(bucket).remove(names.slice(i,i+100))
          if(error)errors.push(errMessage(error))
        }catch(e){errors.push(errMessage(e))}
      }
    }
    const {data:remaining,error:verifyError}=await supabase.rpc('cr_deleted_case_cleanup_confirm',{p_case_id:caseId})
    if(verifyError)throw verifyError
    if(Number(remaining)!==0)throw new Error(`ยังมีไฟล์ค้าง ${remaining} ไฟล์${errors.length?' · '+errors[0]:''}`)
  }
  const removeCase = async c => {
    if(!canDeleteAny||!c?.id||busy||(!manager&&Number(c.center_id)!==Number(profile?.center_id)))return
    if(!window.confirm(`ยืนยันลบใบคำร้อง ${caseLabel(c)} (${CENTER_NAMES[c.center_id]||c.center_id}) พร้อมหลักฐานและภาพแชร์ LINE?\nการลบย้อนกลับไม่ได้ · เก็บประวัติการลบไว้ในระบบ`))return
    setBusy('case-remove');setError('');setMessage('')
    let deleted=false
    try{
      const {data,error}=await supabase.rpc('cr_delete_case',{p_case_id:c.id,p_expected_revision:c.cr_edit_revision??0,p_expected_status:c.status})
      if(error)throw error
      if(data!==c.id)throw new Error('ไม่สามารถยืนยันผลการลบจากฐานข้อมูล')
      deleted=true
      setCases(old=>old.filter(x=>x.id!==c.id))
      await cleanupDeletedCase(c.id)
      await reload()
      setMessage(`ลบใบคำร้อง ${caseLabel(c)} และหลักฐานเรียบร้อยแล้ว`)
    }catch(e){
      if(deleted){
        await reload()
        setError(`ลบใบคำร้องแล้ว แต่ยังล้างไฟล์ไม่ครบ: ${errMessage(e)} · ใช้ปุ่มล้างไฟล์ค้างเพื่อลองใหม่`)
      }else{
        await reload()
        setError(`ไม่สามารถยืนยันการลบใบคำร้อง: ${errMessage(e)} · ตรวจสอบรายการก่อนลองใหม่`)
      }
    }finally{setBusy('')}
  }
  const retryDeletedCleanup = async () => {
    if(!canDeleteAny||busy||!cleanupPending.length)return
    if(!window.confirm(`ลองล้างไฟล์ค้างของใบคำร้องที่ลบแล้ว ${cleanupPending.length} รายการ?`))return
    setBusy('case-cleanup');setError('');setMessage('')
    const failures=[]
    try{
      for(const id of cleanupPending){try{await cleanupDeletedCase(id)}catch(e){failures.push(errMessage(e))}}
      await reload()
      if(failures.length)setError(`ยังล้างไฟล์ไม่ครบ ${failures.length} ใบคำร้อง: ${failures[0]}`)
      else setMessage('ล้างไฟล์ค้างเรียบร้อยแล้ว')
    }finally{setBusy('')}
  }

  const newCase = () => {if(!canEdit || busy || !listReady)return; resetRevision(); if(!Object.prototype.hasOwnProperty.call(CENTER_NAMES,center)){setError('กรุณาเลือกศูนย์ก่อนสร้างเคสใหม่');return} ++caseSeq.current; setActive({status:'draft'});setForm(blankForm(center));setCaseFiles([]);setOfficerIds([]);setCamera(null);setError('');setMessage('');setSelectedImage(null);setLpaSubtype('');setPlateLetters('');setPlateNumber('');setPlateProvince('');setLprSelections(newLprSelections());setLprSavedSelections(newLprSelections())}
  const findCamera = async () => {
    if(busy || incidentReadOnly)return
    const seq = ++cameraSeq.current
    const caseVersion = caseSeq.current
    const current = () => seq === cameraSeq.current && caseVersion === caseSeq.current
    setCamera(null);setError('')
    if(!form.camera_ip?.trim())return
    try {
      const found = await lookupActiveCameraByIP(form.center_id, form.camera_ip)
      if(!current())return
      setCamera(found)
      setField('network_type',found.network_type)
      setMessage(found.latitude==null||found.longitude==null
        ? 'พบกล้อง แต่ข้อมูลพิกัดยังไม่ครบ'
        : 'พบกล้องและพิกัดในทะเบียนแล้ว')
    }catch(e){if(current())setError(errMessage(e))}
  }
  const saveCase = async (options = {}) => {
    const keepBusy = options.keepBusy === true
    if(readOnly || (busy && !keepBusy)||fileMode==='monthly')return null
    setFieldIssues({})
    // Non-incident edits must never resolve cameras or write event fields.
    if(isRevision && editingSubmitted!=='incident') {
      if(editingSubmitted==='officers' && officerIds.length!==1){setError('กรุณาเลือกเจ้าหน้าที่ผู้ขอ 1 คน');return null}
      if(editingSubmitted==='lpr'){
        const chosen=Object.values(lprSelections).filter(Boolean)
        if(new Set(chosen).size!==chosen.length){setError('กรุณาเลือกภาพคนละไฟล์');return null}
      }
      setBusy('save');setError('');setMessage('')
      try{return await saveSubmittedRevision({})}
      catch(e){setError(errMessage(e));return null}
      finally{setBusy('')}
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.report_date || '') || !Object.hasOwn(SHIFTS,form.shift)) {
      failFields({...(!/^\d{4}-\d{2}-\d{2}$/.test(form.report_date||'')?{report_date:'กรุณาระบุวันที่รายงานให้ถูกต้อง'}:{}),...(!Object.hasOwn(SHIFTS,form.shift)?{shift:'กรุณาเลือกกะรายงาน'}:{})}); return null
    }
    const manualNumber = String(form.case_reference || '').trim()
    if (!/^[0-9]{1,9}\/[0-9]{1,15}$/.test(manualNumber) ||
        manualNumber.split('/').some(part => !Number(part))) {
      failFields({case_reference:'กรุณากรอกเลขเคสเป็น เลขรายเดือน/เลขสะสม เช่น 01/00125 (ทั้งสองส่วนต้องมากกว่า 0)'})
      return null
    }
    if (Number(form.event_type_code) === 4 && !lpaSubtype) {
      failFields({lpaSubtype:'กรุณาเลือกหัวข้อย่อย LPR/AI ก่อนบันทึก'}); return null
    }
    if (Number(form.event_type_code) === 4 && lpaSubtype === 'LPR') {
      if (!plateLetters.trim() || !/^[0-9]{1,7}$/.test(plateNumber.trim()) || !plateProvince) {
        failFields({...(!plateLetters.trim()?{plateLetters:'กรุณากรอกหมวดอักษรทะเบียน'}:{}),...(!/^[0-9]{1,7}$/.test(plateNumber.trim())?{plateNumber:'กรุณากรอกเลขทะเบียนเป็นตัวเลข 1–7 หลัก'}:{}),...(!plateProvince?{plateProvince:'กรุณาเลือกจังหวัดทะเบียน'}:{})}); return null
      }
      const chosen = Object.values(lprSelections).filter(Boolean)
      if (new Set(chosen).size !== chosen.length) {
        setError('ภาพทะเบียน / FACE / Overview ต้องไม่เป็นไฟล์เดียวกัน'); return null
      }
    }
    ++cameraSeq.current
    if(!keepBusy)setBusy('save');setError('');setMessage('')
    try {
      // Resolve network on every save as well; don't depend on an input blur event.
      const cameraIP = String(form.camera_ip || '').trim()
      const matchedCamera = cameraIP
        ? await lookupActiveCameraByIP(form.center_id, cameraIP)
        : null
      if (matchedCamera) {
        setCamera(matchedCamera)
        setField('network_type', matchedCamera.network_type)
      }
      const payload={
        p_case_reference:manualNumber,
        p_case_id:active?.id||null,p_center_id:Number(form.center_id),p_report_date:form.report_date,
        p_shift:form.shift||shiftNow(),p_network_type:matchedCamera?.network_type||null,
        p_camera_ip:cameraIP||null,
        p_record_date:form.record_date||form.report_date||todayTH(),p_record_time:form.record_time||null,
        p_operator_name:form.operator_name||null,
        p_event_type_code:form.event_type_code?Number(form.event_type_code):null,
        p_alarm_source:(Number(form.event_type_code) === 4 && lpaSubtype === 'LPR') ? 'LPR' : (form.alarm_source||null),p_event_date:form.event_date||null,
        p_event_time:form.event_time||null,p_event_description:form.event_description||null,
        p_national_cctv_unit:form.national_cctv_unit||null,
      }
      if(isRevision){
        const updated = await saveSubmittedRevision(payload)
        return updated
      }
      // Save location and the existing draft/LPR/officer data in one transaction.
      const pLpa={p_case_id:active?.id||null,p_subtype:Number(form.event_type_code)===4?lpaSubtype:null,
        p_plate_letters:lpaSubtype==='LPR'?plateLetters:null,p_plate_number:lpaSubtype==='LPR'?plateNumber:null,p_plate_province:lpaSubtype==='LPR'?plateProvince:null,
        p_plate_image_id:lpaSubtype==='LPR'?(lprSelections.plate||null):null,p_face_image_id:lpaSubtype==='LPR'?(lprSelections.face||null):null,p_overview_image_id:lpaSubtype==='LPR'?(lprSelections.overview||null):null}
      const response=await supabase.rpc('cr_save_draft_with_location',{p_payload:payload,p_lpa:pLpa,p_officer_ids:officerIds.slice(0,1),p_review:normalizeLprReview(form.cr_lpr_review),p_event_location:form.event_location??null})
      if(response.error)throw response.error
      const id=response.data
      if(!id)throw new Error('ไม่ได้รับ ID เคส กรุณารีเฟรชรายการก่อนบันทึกซ้ำ')
      setActive(prev=>({...prev,id,status:'draft',case_reference:manualNumber}))
      const {data:updated,error:loadError}=await supabase.from('cctv_request_cases')
        .select('*').eq('id',id).single()
      if(loadError)throw loadError
      setLprSavedSelections({...lprSelections})
      setLprRefresh(n=>n+1)
      setActive(updated)
      setForm(f=>({...f,...updated,network_type:f.network_type,event_type_code:updated.event_type_code||''}))
      setMessage(`บันทึกแบบร่าง ${caseLabel(updated)} สำเร็จ`)
      await reload()
      return updated
    } catch(e){setError(errMessage(e));return null}
    finally{if(!keepBusy)setBusy('')}
  }
  // Evidence changes for submitted cases are staged locally until Save.
  const stageRevisionFiles = (files,forcedType=null) => {
    if(!isRevision||!files.length||(editingSubmitted!=='evidence'&&!(editingSubmitted==='lpr'&&forcedType==='lpr_report')))return
    const added=files.map(file=>({id:crypto.randomUUID(),file,file_name:file.name,file_type:forcedType||fileType(file),file_size_bytes:file.size}))
    if(added.some(f=>!f.file_type||!f.file_size_bytes)){failFields({evidence:'ไฟล์ชนิดไม่รองรับหรือไม่มีข้อมูล: '+added.filter(f=>!f.file_type||!f.file_size_bytes).map(f=>f.file_name).join(', ')});return}
    const bytes=[...revisionFiles,...added].reduce((n,f)=>n+Number(f.file_size_bytes||0),0)
    if(bytes>LIMIT){setError('ขนาดหลักฐานรวมหลังแก้ไขเกิน 200 MB');return}
    if(pendingAdds.length+added.length>200){setError('แนบเพิ่มได้ไม่เกิน 200 ไฟล์ต่อการบันทึก');return}
    setPendingAdds(old=>[...old,...added]);setError('');setMessage('เพิ่มไฟล์ในรายการรอบันทึกแล้ว')
  }
  const stageRevisionDelete = f => {
    if(!isRevision||(editingSubmitted!=='evidence'&&!(editingSubmitted==='lpr'&&pendingAdds.some(x=>x.id===f.id)))||!window.confirm(`นำ ${f.file_name} ออกจากเคสเมื่อบันทึกการแก้ไข?`))return
    if(pendingAdds.some(x=>x.id===f.id))setPendingAdds(old=>old.filter(x=>x.id!==f.id))
    else setPendingDeletes(old=>old.includes(f.id)?old:[...old,f.id])
    setDownloadIds(old=>old.filter(id=>id!==f.id))
    setLprSelections(old=>Object.fromEntries(Object.entries(old).map(([k,v])=>[k,v===f.id?'':v])))
    if(selectedImage?.id===f.id)setSelectedImage(null)
    if(evidenceViewerId===f.id)setEvidenceViewerId(null)
  }
  const saveSubmittedRevision = async payload => {
    if(!isRevision||!active?.id||typeof active.cr_edit_revision!=='number')throw new Error('กรุณาเปิดเคสใหม่และตรวจสอบ SQL')
    const entries=pendingAdds.map(f=>({temp_id:f.id,path:`${active.id}/${crypto.randomUUID()}${(f.file.name.match(/\.[a-z0-9]{1,8}$/i)?.[0]||'').toLowerCase()}`,type:f.file_type,name:f.file_name,file:f.file}))
    const uploaded=[]
    const pLpa={
      p_case_id:active.id,p_subtype:Number(form.event_type_code)===4?lpaSubtype:null,
      p_plate_letters:lpaSubtype==='LPR'?plateLetters:null,p_plate_number:lpaSubtype==='LPR'?plateNumber:null,p_plate_province:lpaSubtype==='LPR'?plateProvince:null,
      p_plate_image_id:lpaSubtype==='LPR'?(lprSelections.plate||null):null,p_face_image_id:lpaSubtype==='LPR'?(lprSelections.face||null):null,p_overview_image_id:lpaSubtype==='LPR'?(lprSelections.overview||null):null,
    }
    let data, rpcStarted=false, rollbackConfirmed=false
    try{
      if(entries.length){
        const {error:re}=await supabase.rpc('cr_reserve_revision_uploads',{p_case_id:active.id,p_expected_revision:active.cr_edit_revision,p_paths:entries.map(f=>f.path)})
        if(re)throw re
        for(const f of entries){uploaded.push(f.path);await uploadObject(f.file,f.path,setProgress)}
      }
      rpcStarted=true
      const response=await supabase.rpc(editingSubmitted==='incident'?'cr_save_incident_with_location':'cr_save_submitted_section',{
        ...(editingSubmitted==='incident'?{p_event_location:form.event_location??null}:{}),
        p_case_id:active.id,p_expected_revision:active.cr_edit_revision,p_section:editingSubmitted,
        p_payload:editingSubmitted==='incident'?payload:{},
        p_lpa:['incident','lpr'].includes(editingSubmitted)?pLpa:{},
        p_officer_ids:editingSubmitted==='officers'?officerIds.slice(0,1):[],
        p_uploads:entries.map(({file,...meta})=>meta),p_remove_ids:pendingDeletes,
        p_review:editingSubmitted==='lpr'?normalizeLprReview(form.cr_lpr_review):{},
      })
      if(response.error){rollbackConfirmed=/^[0-9A-Z]{5}$/.test(String(response.error.code||''));throw response.error}
      data=response.data
      if(data?.case?.id!==active.id||data.case.status!=='submitted'||data.section!==editingSubmitted||!Array.isArray(data.officers)||!Array.isArray(data.files))throw new Error('ไม่ได้รับผลยืนยันการบันทึก กรุณาเปิดเคสใหม่')
    }catch(e){
      // A timeout may mean the transaction actually succeeded. Never delete a registered file.
      if(uploaded.length&&(!rpcStarted||rollbackConfirmed)){
        try{
          const {data:registered,error:check}=await supabase.from('cctv_request_files').select('storage_path').eq('case_id',active.id).in('storage_path',uploaded)
          if(!check){const unused=uploaded.filter(p=>!(registered||[]).some(f=>f.storage_path===p));if(unused.length)await supabase.storage.from(BUCKET).remove(unused)}
        }catch{}
      }
      if(rpcStarted&&!rollbackConfirmed)throw new Error(`${errMessage(e)} · ยังยืนยันผลไม่ได้ กรุณายกเลิก/เปิดเคสใหม่เพื่อตรวจสอบก่อนบันทึกซ้ำ (ไม่ลบไฟล์พักอัตโนมัติ)` )
      throw e
    }finally{setProgress(0)}
    const updated=data.case,d=data.lpa||{}
    setOfficerIds(data.officers.map(o=>o.officer_id).slice(0,1))
    const picks={plate:d.plate_image_id||'',face:d.face_image_id||'',overview:d.overview_image_id||''}
    setActive(updated);setForm({...blankForm(updated.center_id),...updated,event_type_code:updated.event_type_code||''})
    setCaseFiles(data.files||[]);setLpaSubtype(d.subtype||'');setPlateLetters(d.plate_letters||'');setPlateNumber(d.plate_number||'');setPlateProvince(d.plate_province||'');setLprSelections(picks);setLprSavedSelections({...picks});setLprRefresh(n=>n+1);resetRevision()
    let cleanupWarning=''
    const paths=data.cleanup_paths||[]
    if(paths.length){
      try{const {error:cleanup}=await supabase.storage.from(BUCKET).remove(paths);if(cleanup)throw cleanup}
      catch(e){cleanupWarning=` · ลบรายการแล้ว แต่ล้าง Storage ไม่สำเร็จ: ${errMessage(e)}`}
    }
    await reload()
    setMessage(`บันทึก${SECTION_LABELS[editingSubmitted]} ${caseLabel(updated)} สำเร็จ · สถานะส่งแล้ว${cleanupWarning}`)
    return updated
  }
  const cancelRevision = () => {
    if(isRevision&&window.confirm('ยกเลิกการแก้ไขที่ยังไม่ได้บันทึก?'))openCase(active)
  }
  // CCTV_REQUESTS_OFFICER_EDIT_V1: update the registry, never the case selection.
  const canEditOfficer = o => Boolean((!isRevision||editingSubmitted==='officers') && o && o.is_active && canEdit && profile?.active !== false &&
    [1,2,4,7,8,9].includes(Number(o.center_id)) &&
    Number(o.center_id) === Number(form.center_id) &&
    (manager || Number(o.center_id) === Number(profile?.center_id)))
  const deactivateOfficer = async o => {
    if(role!=='admin'||!canEditOfficer(o)||busy||!listReady)return
    if(active?.status==='draft'&&officerIds.includes(o.id)){failFields({officers:'กรุณาเปลี่ยนเจ้าหน้าที่ผู้ขอของเคสแบบร่างนี้ก่อนลบทะเบียน'});return}
    if(!window.confirm(`ยืนยันลบ ${o.rank_name||''} ${o.full_name} ออกจากทะเบียน? ประวัติเคสเดิมจะยังคงอยู่`))return
    setBusy('officer');setError('');setMessage('');setFieldIssues({})
    try{
      const {data,error}=await supabase.rpc('cr_deactivate_officer',{p_officer_id:o.id})
      if(error)throw error
      if(data!==true)throw new Error('ยังยืนยันผลการลบทะเบียนไม่ได้ กรุณารีเฟรชข้อมูล')
      setOfficers(old=>old.map(x=>x.id===o.id?{...x,is_active:false}:x))
      setOfficerEdit(null);setMessage('ลบเจ้าหน้าที่ออกจากทะเบียนแล้ว ประวัติเคสเดิมยังอยู่ครบ')
    }catch(e){failFields({officers:`${o.full_name}: ${errMessage(e)}`})}
    finally{setBusy('')}
  }
  const openOfficerEdit = o => {
    if (busy || !listReady || !canEditOfficer(o)) return
    setNewOfficer(false)
    setOfficerEditError('')
    setOfficerEdit({id:o.id, center_id:Number(o.center_id),
      rank_name:o.rank_name||'', full_name:o.full_name||'', position_name:o.position_name||'',
      affiliation:o.affiliation||'', phone_number:o.phone_number||''})
  }
  const saveOfficerEdit = async () => {
    if (busy || !listReady || !officerEdit) return
    const edit = officerEdit
    const original = officers.find(o => o.id === edit.id)
    if (!canEditOfficer(original) || Number(original.center_id) !== edit.center_id) {
      setOfficerEditError('ไม่พบเจ้าหน้าที่หรือไม่มีสิทธิ์แก้ไข กรุณารีเฟรชข้อมูล'); return
    }
    const fields = ['rank_name','full_name','position_name','affiliation','phone_number']
    const limits = [100,200,255,255,50]
    const values = Object.fromEntries(fields.map(k => [k,String(edit[k]??'').trim() || null]))
    if (!values.full_name) {setOfficerEditError('กรุณากรอกชื่อ-สกุล'); return}
    if (fields.some((k,i) => Array.from(values[k]||'').length > limits[i])) {
      setOfficerEditError('ข้อมูลยาวเกินที่กำหนด'); return
    }
    setBusy('officer'); setOfficerEditError(''); setError(''); setMessage('')
    try {
      const {data:id,error:rpcError} = await supabase.rpc('cctv_request_save_officer', {
        p_center_id:edit.center_id, p_officer_id:edit.id, p_full_name:values.full_name,
        p_rank_name:values.rank_name, p_position_name:values.position_name,
        p_affiliation:values.affiliation, p_phone_number:values.phone_number,
      })
      if (rpcError) throw rpcError
      if (id !== edit.id) throw new Error('ไม่ได้รับ ID ยืนยัน กรุณารีเฟรชทะเบียนก่อนบันทึกซ้ำ')
      setOfficers(previous => previous.map(o => o.id === edit.id ? {...o,...values} : o))
      setOfficerEdit(null)
      setMessage('บันทึกข้อมูลทะเบียนเจ้าหน้าที่แล้ว · ไม่เปลี่ยนข้อมูลขณะส่งเคสเดิม')
    } catch(e) {setOfficerEditError(errMessage(e))}
    finally {setBusy('')}
  }
  const addOfficer = async () => {
    if(officerReadOnly||busy)return
    if(!officerForm.full_name.trim()) {setError('กรอกชื่อ-สกุลก่อนค่ะ');return}
    setBusy('officer');setError('')
    try{
      const {data:id,error:addError}=await supabase.rpc('cctv_request_save_officer',{
        p_center_id:Number(form.center_id),p_full_name:officerForm.full_name,
        p_rank_name:officerForm.rank_name||null,p_position_name:officerForm.position_name||null,
        p_affiliation:officerForm.affiliation||null,p_phone_number:officerForm.phone_number||null,
      })
      if(addError)throw addError
      setOfficerIds([id]);setNewOfficer(false)
      setOfficerForm({rank_name:'',full_name:'',position_name:'',affiliation:'',phone_number:''})
      await reload()
      setMessage(isRevision?'เพิ่มในทะเบียนแล้ว · กดบันทึกการแก้ไขเพื่อผูกกับเคส':'เพิ่มเจ้าหน้าที่ในทะเบียนและเลือกให้เคสแล้ว กดบันทึกแบบร่างเพื่อยืนยันการผูกเคส')
    }catch(e){setError(errMessage(e))}
    finally{setBusy('')}
  }
  const performUpload = async (file,type) => {
    if(!active?.id || active.status !== 'draft')throw new Error('กรุณาบันทึกแบบร่างก่อนแนบหลักฐาน')
    if(!type) throw new Error('รองรับ PDF / JPG / PNG / WEBP / MP4 / MOV / WEBM / MKV / AVI เท่านั้น')
    const used=caseFiles.reduce((n,f)=>n+Number(f.file_size_bytes),0)
    if(!file.size || file.size+used>LIMIT)throw new Error(`ไฟล์รวมเกิน 200 MB (เหลือ ${readableSize(LIMIT-used)})`)
    
    
    const extension = (
      file.name.match(/\.[a-z0-9]{1,8}$/i)?.[0] || ''
    ).toLowerCase()

    const path = `${active.id}/${crypto.randomUUID()}${extension}`


    let uploaded=false
    try{
      try {
        await uploadObject(file,path,setProgress)
        uploaded=true
      } catch (uploadError) {
        throw new Error(`อัปโหลดไฟล์ ${file.name} ไม่สำเร็จ: ${errMessage(uploadError)}`)
      }
      const {error:regError}=await supabase.rpc('cctv_request_register_file',{
        p_case_id:active.id,p_storage_path:path,p_file_type:type,p_file_name:file.name,
      })
      if(regError)throw new Error(`บันทึกรายการไฟล์ ${file.name} ไม่สำเร็จ: ${errMessage(regError)}`)
    }catch(e){
      if(uploaded){
        try {
          const {data:registered,error:checkError}=await supabase.from('cctv_request_files').select('id').eq('case_id',active.id).eq('storage_path',path).maybeSingle()
          if(checkError)throw checkError
          if(!registered){
            const {error:cleanupError}=await supabase.storage.from(BUCKET).remove([path])
            if(cleanupError)throw cleanupError
          }
        } catch(cleanupError){
          throw new Error(`${errMessage(e)}; ตรวจสอบหรือล้างไฟล์ที่แนบไม่สำเร็จ (${path}): ${errMessage(cleanupError)}`)
        }
      }
      throw e
    }
  }
  
  const attachFiles = async source => {
    const files = [
      ...(source?.target?.files ?? source ?? [])
    ]

    if (source?.target?.type === 'file') {
      source.target.value = ''
    }

    if(!files.length||evidenceReadOnly||busy)return
    if(isRevision){stageRevisionFiles(files);return}
    if(files.some(f=>!fileType(f)||!f.size)) {failFields({evidence:'ไฟล์ชนิดไม่รองรับหรือไม่มีข้อมูล: '+files.filter(f=>!fileType(f)||!f.size).map(f=>f.name).join(', ')});return}
    const pendingBytes=files.reduce((n,f)=>n+f.size,0)
    if(caseFiles.reduce((n,f)=>n+Number(f.file_size_bytes),0)+pendingBytes>LIMIT) {
      setError('ขนาดรวมของไฟล์ที่เลือกและหลักฐานเดิมเกิน 200 MB');return
    }
    setBusy('upload');setError('');setProgress(0)
    try{
      for(const file of files)await performUpload(file,fileType(file))
      const {data,error:readError}=await supabase.from('cctv_request_files')
        .select('*').eq('case_id',active.id).order('created_at')
      if(readError)throw readError
      setCaseFiles(data||[]);setMessage('อัปโหลดหลักฐานสำเร็จ')
    }catch(e){setError(errMessage(e));
      // Refresh even if some files succeeded before a later file failed.
      const {data}=await supabase.from('cctv_request_files').select('*').eq('case_id',active.id)
      if(data)setCaseFiles(data)
    }finally{setBusy('');setProgress(0)}
  }
  const removeFile = async f => {
    if(evidenceReadOnly||busy)return
    if(isRevision){stageRevisionDelete(f);return}
    if(!window.confirm(`ลบหลักฐาน ${f.file_name} ?`))return
    setBusy('delete');setError('')
    try{
      const {data:path,error:removeError}=await supabase.rpc('cctv_request_unregister_file',{
        p_file_id:f.id,
      })
      if(removeError)throw removeError
      const {error:storageError}=await supabase.storage.from(BUCKET).remove([path])
      if(storageError)setMessage('ลบรายการแล้ว แต่ยังลบไฟล์ Storage ไม่สำเร็จ: โปรดแจ้งผู้ดูแล')
      setCaseFiles(items=>items.filter(x=>x.id!==f.id))
      setLprSelections(prev=>Object.fromEntries(Object.entries(prev).map(([k,v])=>[k,v===f.id?'':v])))
      setLprSavedSelections(prev=>Object.fromEntries(Object.entries(prev).map(([k,v])=>[k,v===f.id?'':v])))
      setLprRefresh(n=>n+1)
      if(selectedImage?.id===f.id)setSelectedImage(null)
    }catch(e){setError(errMessage(e))}
    finally{setBusy('')}
  }
  const downloadFile = async f => {
    setBusy('download');setError('')
    try{
      const {data,error:downloadError}=await supabase.storage.from(BUCKET).download(f.storage_path)
      if(downloadError)throw new Error(`ดาวน์โหลดไฟล์ ${f.file_name} ไม่สำเร็จ: ${errMessage(downloadError)}`)
      saveBlob(data,f.file_name)
    }catch(e){setError(errMessage(e))}
    finally{setBusy('')}
  }
  const saveBlob = (blob,name) => {
    const url=URL.createObjectURL(blob),a=document.createElement('a')
    a.href=url;a.download=safeName(name);document.body.appendChild(a);a.click();a.remove()
    setTimeout(()=>URL.revokeObjectURL(url),60000)
  }
  const renderLprImages = async () => {
      const node=lprReportRef.current
      const alerts=Array.from(node.querySelectorAll('[data-lpr-alert-index]'))
      if(!alerts.length)throw new Error('ยังไม่มีประวัติ LPR สำหรับสร้างรายงาน')
      await document.fonts?.ready
      await Promise.all(Array.from(node.querySelectorAll('img')).map(img=>img.decode?.().catch(()=>{})))
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      // Keep all alerts in preview. Split only exceptionally long exported images
      // at Alert boundaries to avoid browser canvas and memory limits.
      const ranges=[];let first=0;let height=0
      const base=node.offsetHeight-alerts.reduce((n,el)=>n+el.offsetHeight,0)
      for(let i=0;i<alerts.length;i++){
        const h=alerts[i].offsetHeight
        if(i>first&&(height+h+Math.max(0,base)>10000||i-first>=12)){ranges.push([first,i]);first=i;height=0}
        height+=h
      }
      ranges.push([first,alerts.length])
      const files=[]
      for(let page=0;page<ranges.length;page++){
        const [from,to]=ranges[page]
        const canvas=await html2canvas(node,{scale:1,width:1920,backgroundColor:'#f8fafc',useCORS:true,windowWidth:1920,windowHeight:1080,
          onclone:doc=>{
            const sheet=doc.querySelector('.cr-lpr2-sheet')
            if(!sheet)throw new Error('ไม่พบรายงาน LPR ในเอกสารสำหรับสร้างภาพ')
            const fit=sheet.closest('.cr-lpr2-fit'),vp=sheet.closest('.cr-lpr2-viewport')
            if(fit){fit.style.width='1920px';fit.style.height='auto';fit.style.overflow='visible';fit.style.margin='0'}
            if(vp){vp.style.width='1920px';vp.style.maxWidth='none';vp.style.height='auto';vp.style.overflow='visible';vp.style.padding='0';vp.style.border='0'}
            sheet.style.transform='none';sheet.style.position='relative';sheet.style.width='1920px'
            sheet.querySelectorAll('[data-lpr-preview-only]').forEach(el=>el.remove())
            sheet.querySelectorAll('button.cr-lpr2-interactive').forEach(el=>{
              const staticEl=doc.createElement(el.classList.contains('cr-lpr2-side-check-row')?'div':'span')
              staticEl.className=el.className.replace('cr-lpr2-interactive','').trim()
              while(el.firstChild)staticEl.appendChild(el.firstChild)
              el.replaceWith(staticEl)
            })
            sheet.querySelectorAll('[data-lpr-alert-index]').forEach(el=>{const i=Number(el.dataset.lprAlertIndex);if(i<from||i>=to)el.style.display='none'})
            sheet.querySelectorAll('[data-lpr-timeline-index]').forEach(el=>{const i=Number(el.dataset.lprTimelineIndex);if(i<from||i>=to)el.remove()})
            // Only the cloned export page is modified; the live preview retains every alert.
            sheet.querySelectorAll('[data-lpr-plan-block]').forEach(block=>{
              block.querySelectorAll('[data-lpr-plan-index]').forEach(cell=>{const i=Number(cell.dataset.lprPlanIndex);if(i<from||i>=to)cell.remove()})
              if(!block.querySelector('[data-lpr-plan-index]'))block.remove()
            })
            const remainingColumns=Math.max(1,...Array.from(sheet.querySelectorAll('.cr-lpr2-matrix thead tr')).map(row=>row.children.length-1))
            sheet.querySelector('.cr-lpr2-summary')?.style.setProperty('--lpr-target-width',`${Math.max(29,45-(remainingColumns-1)*4)}%`)
            const pageLabel=sheet.querySelector('[data-lpr-export-page]')
            if(pageLabel&&ranges.length>1)pageLabel.textContent=`หน้า ${page+1}/${ranges.length}`
            if(sheet.offsetHeight>12000)throw new Error('หน้ารายงานสูงเกินขนาด Canvas ที่ปลอดภัย กรุณาลดความยาวข้อมูลประกอบ')
          }})
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
        canvas.width=0;canvas.height=0
        if(!blob)throw new Error('สร้างภาพรายงานไม่สำเร็จ')
        const suffix=ranges.length>1?`_P${String(page+1).padStart(2,'0')}`:''
        files.push(new File([blob],`LPR_${safeName(caseLabel(active))}${suffix}.png`,{type:'image/png'}))
      }
      return files
  }
  const lprImage = async () => {
    if(!active?.id || busy || !lprReportRef.current)return
    if(!canGenerateLpr){setError('บันทึกข้อมูล LPR และผลตรวจสอบก่อนสร้างรายงาน');return}
    setBusy('report');setError('');setMessage('')
    try{
      const files=await renderLprImages()
      if(revisionFiles.reduce((n,f)=>n+Number(f.file_size_bytes||0),0)+files.reduce((n,f)=>n+f.size,0)>LIMIT)throw new Error('พื้นที่หลักฐานไม่พอสำหรับภาพรายงานทั้งหมด (จำกัด 200 MB)')
      if(isRevision){stageRevisionFiles(files,'lpr_report');return}
      for(const file of files)await performUpload(file,'lpr_report')
      setMessage(`สร้างและแนบภาพรายงาน LPR ${files.length} ภาพแล้ว`)
    }catch(e){setError(errMessage(e))}
    finally{
      if(!isRevision){try{const {data,error:readError}=await supabase.from('cctv_request_files').select('*').eq('case_id',active.id).order('created_at');if(readError)throw readError;setCaseFiles(data||[])}catch(e){setError(errMessage(e))}}
      setBusy('');setProgress(0)
    }
  }
  const lprCopy = async (cachedFile=null) => {
    if(!active?.id||busy||!lprReportRef.current||!canRenderLpr)return null
    if(!window.isSecureContext||!navigator.clipboard?.write||typeof ClipboardItem!=='function'){
      setError('เบราว์เซอร์ไม่รองรับการคัดลอกภาพ กรุณาเปิดผ่าน HTTPS ด้วย Chrome หรือ Edge รุ่นปัจจุบัน');return null
    }
    setBusy('report-copy');setError('');setMessage('')
    try{
      if(cachedFile){
        await navigator.clipboard.write([new ClipboardItem({'image/png':cachedFile})])
        setMessage('คัดลอกภาพรายงานแล้ว');return true
      }
      // Start clipboard.write directly in the click handler, with a promised PNG.
      // This preserves browser user-activation during the asynchronous canvas capture.
      const rendering=renderLprImages()
      const png=rendering.then(files=>{if(!files.length)throw new Error('ไม่มีภาพรายงาน');return files[0]})
      png.catch(()=>{})
      let writing
      try{writing=navigator.clipboard.write([new ClipboardItem({'image/png':png})])}
      catch(e){writing=Promise.reject(e)}
      const [rendered,written]=await Promise.allSettled([rendering,writing])
      if(rendered.status==='rejected')throw rendered.reason
      if(written.status==='rejected')throw written.reason
      const files=rendered.value
      setMessage(files.length>1?`คัดลอกภาพหน้า 1/${files.length} แล้ว · เลือกหน้าถัดไปในพรีวิว`:'คัดลอกภาพรายงานแล้ว · วางด้วย Ctrl+V ได้เลย')
      return files
    }catch(e){setError('คัดลอกภาพไม่สำเร็จ: '+errMessage(e)+' · ตรวจสอบสิทธิ์ Clipboard ของเบราว์เซอร์');return null}
    finally{setBusy('');setProgress(0)}
  }
  const submit = async () => {
    if(!saved || readOnly || busy || active.status!=='draft')return
    const issues={}
    for(const key of ['report_date','shift','operator_name','alarm_source','record_date','record_time','event_type_code','event_date','event_time','national_cctv_unit','camera_ip']){
      if(!String(form[key]??'').trim())issues[key]=`กรุณาระบุ ${FIELD_NAMES[key]}`
    }
    if(!/^([0-9]{1,9})\/([0-9]{1,15})$/.test(String(form.case_reference||'').trim())||String(form.case_reference||'').split('/').some(x=>!Number(x)))issues.case_reference='กรุณากรอกเลขเคสให้ถูกต้อง เช่น 15/1140'
    if(officerIds.length!==1)issues.officers='กรุณาเลือกเจ้าหน้าที่ผู้ขอ 1 คน'
    if(Object.keys(issues).length){failFields(issues);return}
    setFieldIssues({})
    if(!window.confirm(`ยืนยันบันทึกข้อมูลล่าสุดและส่งเคส ${String(form.case_reference || caseLabel(active))}? หลังส่งสามารถแก้ไขได้ตามสิทธิ์`))return
    setBusy('submit');setError('');setMessage('')
    try{
      const updated = await saveCase({keepBusy:true})
      if(!updated?.id)return // do not submit if any save step failed
      setMessage('')
      const {error:submitError}=await supabase.rpc('cctv_request_submit_case_manual',{p_case_id:updated.id})
      if(submitError)throw submitError
      setActive(c=>({...c,status:'submitted'}));setMessage('ส่งเคสเรียบร้อยแล้ว')
      await reload()
    }catch(e){setError(errMessage(e))}
    finally{setBusy('')}
  }
  const changeCaseFlag=async flag=>{
    if(busy||isRevision||!canSetFlags||!flagRecord)return
    const c=active
    const shown=flagRecord
    if(flag.kind==='monthly'&&(!c.record_date||form.record_date!==c.record_date))return
    setBusy('classification');setError('');setMessage('')
    let refresh=false, failure=''
    try{
      const {data:fresh,error:readError}=await supabase.from('cr_cases_with_priority').select(CASE_FLAG_COLUMNS).eq('id',c.id).single()
      if(readError)throw readError
      if(!fresh||fresh.id!==c.id||fresh.center_id!==shown.center_id||fresh.record_date!==shown.record_date||fresh.status!==shown.status||fresh[flag.revision]!==shown[flag.revision]||fresh[flag.key]!==shown[flag.key]||(flag.kind==='monthly'&&fresh.monthly_pick_case_id!==shown.monthly_pick_case_id)){
        throw new Error('ข้อมูลคดีถูกเปลี่ยนโดยผู้ใช้อื่น กรุณาตรวจสอบสถานะล่าสุดแล้วลองใหม่')
      }
      const enabled=!fresh[flag.key]
      let confirmed=false
      if(!enabled){
        if(!window.confirm(`ยืนยันยกเลิกสถานะ ${flag.label} ของใบคำร้อง ${caseLabel(c)} ?\nข้อมูลใบคำร้องและหลักฐานจะไม่ถูกลบ`))return
        confirmed=true
      }else if(flag.kind==='monthly'&&fresh.monthly_pick_case_id&&fresh.monthly_pick_case_id!==c.id){
        const {data:previous,error:previousError}=await supabase.from('cctv_request_cases').select('id,case_reference,case_number,center_id,record_date').eq('id',fresh.monthly_pick_case_id).single()
        if(previousError)throw previousError
        if(!previous||previous.id!==fresh.monthly_pick_case_id)throw new Error('ตรวจสอบคดีประจำเดือนเดิมไม่สำเร็จ')
        if(!window.confirm(`เดือน ${String(fresh.record_date).slice(0,7)} · ${CENTER_NAMES[fresh.center_id]||fresh.center_id} มีคดีน่าสนใจประจำเดือนแล้ว\nใบคำร้องเดิม: ${caseLabel(previous)}\nใบคำร้องใหม่: ${caseLabel(c)}\nยืนยันเปลี่ยนเป็นใบคำร้องใหม่หรือไม่?`))return
        confirmed=true
      }
      let rpc,args
      if(flag.kind==='important'){rpc='cr_set_case_important';args={p_case_id:c.id,p_is_important:enabled,p_expected_revision:fresh.priority_revision,p_confirm_off:confirmed}}
      else if(flag.kind==='special'){rpc='cr_set_case_special';args={p_case_id:c.id,p_is_special:enabled,p_expected_revision:fresh.special_revision,p_confirm_off:confirmed}}
      else{rpc='cr_set_case_monthly_pick';args={p_case_id:c.id,p_enabled:enabled,p_expected_revision:fresh.monthly_pick_revision,p_expected_case_id:fresh.monthly_pick_case_id||null,p_confirm_change:confirmed}}
      const {data,error:rpcError}=await supabase.rpc(rpc,args)
      if(rpcError)throw rpcError
      if(!data||data.case_id!==c.id||data[flag.key]!==enabled)throw new Error('ยังยืนยันผลการบันทึกไม่ได้ กรุณาตรวจสอบสถานะล่าสุด')
      refresh=true
      setMessage(`${enabled?'เปิด':'ยกเลิก'}สถานะ ${flag.label} สำเร็จ`)
    }catch(e){refresh=true;failure=errMessage(e)}
    finally{
      if(refresh){setFlagState(null);setFlagRefresh(n=>n+1);await reload();if(failure)setError(failure)}
      setBusy('')
    }
  }
  const downloadZip = async items => {
    if(!items.length){setError('ไม่มีเคสสำหรับดาวน์โหลด');return}
    setBusy('zip');setError('')
    try{
      const zip=new JSZip(), wb=XLSX.utils.book_new(), sheet=XLSX.utils.aoa_to_sheet([
        canChooseCenter ? ['ศูนย์',...REPORT_COLUMNS] : REPORT_COLUMNS,
        ...items.map(c => canChooseCenter ? [CENTER_NAMES[c.center_id]||c.center_id,...exportRow(c)] : exportRow(c)),
      ])
      XLSX.utils.book_append_sheet(wb,sheet,'CCTV REQUESTS')
      zip.file('summary.xlsx',XLSX.write(wb,{type:'array',bookType:'xlsx'}))
      let total=0
      for(const c of items){
        const {data:files,error:loadError}=await supabase.from('cctv_request_files').select('*').eq('case_id',c.id)
        if(loadError)throw loadError
        total+=(files||[]).reduce((sum,f)=>sum+Number(f.file_size_bytes),0)
        // Keep large monthly exports out of the browser heap (server-side streaming is a later phase).
        if(total>500*1024*1024)throw new Error('รายการที่เลือกมีหลักฐานเกิน 500 MB กรุณาแบ่งช่วงส่งออกหรือใช้บริการ ZIP แบบสตรีมบนเซิร์ฟเวอร์')
        const folder=zip.folder(`${canChooseCenter ? `${safeName(CENTER_NAMES[c.center_id]||c.center_id)}_` : ''}${safeName(caseLabel(c))}_${c.id}`)
        folder.file('case.json',JSON.stringify(c,null,2))
        for(const f of files||[]){
          const {data:blob,error:dErr}=await supabase.storage.from(BUCKET).download(f.storage_path)
          if(dErr)throw dErr
          folder.file(`${f.id.slice(0,8)}_${safeName(f.file_name)}`,blob)
        }
      }
      const archive=await zip.generateAsync({type:'blob',compression:'STORE'})
      saveBlob(archive,items.length===1?`${caseLabel(items[0])}.zip`:`CCTV_REQUESTS_${caseArchivePeriod(applied)}.zip`)
      setMessage('จัดเตรียม ZIP สำเร็จ')
    }catch(e){setError(errMessage(e))}
    finally{setBusy('')}
  }
  const downloadPickedZip = async () => {
    if(!pickedDownloads.length||busy)return
    setBusy('selected-zip');setError('');setMessage('')
    try{
      const zip=new JSZip(),names=new Set()
      for(const f of pickedDownloads){
        const {data,error}=await supabase.storage.from(BUCKET).download(f.storage_path)
        if(error)throw new Error(`ดาวน์โหลดไฟล์ ${f.file_name} ไม่สำเร็จ: ${errMessage(error)}`)
        let name=safeName(f.file_name)||'file',candidate=name,n=2
        while(names.has(candidate.toLowerCase())){
          const dot=name.lastIndexOf('.');candidate=dot>0?`${name.slice(0,dot)}_${n++}${name.slice(dot)}`:`${name}_${n++}`
        }
        names.add(candidate.toLowerCase());zip.file(candidate,data)
      }
      saveBlob(await zip.generateAsync({type:'blob',compression:'STORE'}),`${safeName(caseLabel(active))}_หลักฐาน.zip`)
      setMessage(`ดาวน์โหลดหลักฐาน ${pickedDownloads.length} ไฟล์สำเร็จ`);setFileMode('');setDownloadIds([])
    }catch(e){setError(errMessage(e))}finally{setBusy('')}
  }
  const visibleCases=useMemo(()=>cases.filter(c=>
    [caseLabel(c),c.camera_ip,c.camera_name,c.operator_name,c.event_description].some(v=>
      String(v||'').toLowerCase().includes(applied.search.toLowerCase()))
  ).sort((a,b)=>compareCaseReferences(a,b,canChooseCenter&&center===0)),[cases,applied.search,canChooseCenter,center])
  const excelCases=useMemo(()=>submittedForExcel(visibleCases),[visibleCases])
  const exportCaseExcel=async()=>{
    if(busy||!listReady||filtersPending||!excelCases.length)return
    setBusy('excel');setError('');setMessage('')
    try{
      const result=await downloadCctvExcel({supabase,items:excelCases,filters:applied,centerNames:CENTER_NAMES,
        filename:`CCTV_REQUESTS_${safeName(CENTER_NAMES[center]||'ALL')}_${caseArchivePeriod(applied)}.xlsx`,saveBlob})
      setMessage(`ส่งออก Excel ${result.count} เคสสำเร็จ${result.missingRequester?` · ไม่พบชื่อผู้ขอ ${result.missingRequester} เคส`:''}`)
    }catch(e){setError('ส่งออก Excel ไม่สำเร็จ: '+errMessage(e))}
    finally{setBusy('')}
  }
  const fileBytes=revisionFiles.reduce((n,f)=>n+Number(f.file_size_bytes),0)
  const evidenceImages = caseFiles.filter(f => f.file_type === 'image' || f.file_type === 'lpr_report')
  const evidenceIndex = evidenceImages.findIndex(f => f.id === evidenceViewerId)
  const evidenceSelected = evidenceIndex >= 0 ? evidenceImages[evidenceIndex] : null
  const moveEvidence = direction => {
    if (!evidenceImages.length) return
    const next = (evidenceIndex + direction + evidenceImages.length) % evidenceImages.length
    setEvidenceViewerId(evidenceImages[next].id)
    setEvidenceZoom(false)
  }

  const caseOfficers=officers.filter(o=>Number(o.center_id)===Number(form.center_id)&&(o.is_active||officerIds.includes(o.id)))
  for(const o of (active?.officers_snapshot||[])){
    if(officerIds.includes(o.id)&&!caseOfficers.some(x=>x.id===o.id))caseOfficers.push({...o,center_id:form.center_id,is_active:false})
  }
  const caseMembers=operatorMembers.filter(m=>Number(m.center_id)===Number(form.center_id))
  const selectedOfficerNames=caseOfficers.filter(o=>officerIds.includes(o.id))

  const sectionActions = section => {
    if(!saved || !canEdit || profile?.active===false || active?.status!=='submitted'||fileMode==='monthly')return null
    if(isRevision && editingSubmitted!==section)return null
    if(!isRevision)return <button type="button" className="cr-btn cr-edit-revision" disabled={Boolean(busy)||!listReady}
      onClick={()=>openCase(active,section)}><Pencil size={15}/> แก้ไข</button>
    return <div className="cr-section-edit-actions">
      <button type="button" className="cr-btn" disabled={Boolean(busy)} onClick={cancelRevision}>ยกเลิก</button>
      <button type="button" className="cr-btn cr-save-revision" disabled={Boolean(busy)||(editingSubmitted==='officers'&&(Boolean(officerEdit)||newOfficer))} onClick={()=>saveCase()}><Save size={15}/> บันทึกการแก้ไข</button>
    </div>
  }
  const sectionFooter = section => isRevision&&editingSubmitted===section ? <div className="cr-section-edit-footer">{sectionActions(section)}</div> : null
  const renderSaveActions = () => !readOnly && active?.status==='draft' && fileMode!=='monthly' ? <>
    <button type="button" className="cr-btn" disabled={Boolean(busy)} onClick={()=>saveCase()}><Save size={16}/> บันทึกแบบร่าง</button>
    <button type="button" className="cr-btn cr-primary" disabled={!saved||Boolean(busy)} onClick={submit}><Send size={16}/> ส่งเคส</button>
  </> : null

  if(!canBrowse)return <div className="cr-wrap"><div className="cr-error">บัญชีนี้ไม่ได้รับสิทธิ์จัดการ CCTV REQUESTS</div></div>

  return <div className="cr-wrap" ref={formWrapRef}>
    
    <div className="cr-toolbar">
      <div className="cr-toolbar-info">
        <span className="cr-eyebrow">
          CCTV REQUESTS / CASE MANAGEMENT
        </span>

        <h2>ข้อมูลใบคำร้องขอดูภาพ</h2>

        <p>
          จัดการใบคำร้อง บันทึกหลักฐาน
          และติดตามสถานะการส่งเคส CCTV
        </p>
      </div>

      <div className="cr-actions">
        {active && (
          <button
            className="cr-btn"
            disabled={Boolean(busy)}
            onClick={() => {
              if(isRevision&&!window.confirm('กลับรายการโดยไม่บันทึกการแก้ไข?'))return
              ++caseSeq.current
              resetRevision()
              setActive(null)
              setMessage('')
              setError('')
              reload()
            }}
          >
            <ArrowLeft size={16} />
            กลับรายการ
          </button>
        )}

        {!active && canEdit && (
          <button
            className="cr-btn cr-primary"
            disabled={Boolean(busy)||!listReady||filtersPending||center===0}
            title={center===0 ? "เลือกศูนย์ก่อนสร้างเคสใหม่" : undefined}
            onClick={newCase}
          >
            <Plus size={17} />
            สร้างเคสใหม่
          </button>
        )}
      </div>
    </div>

    {linkLoading&&<div className="cr-note" role="status">กำลังตรวจสอบใบคำร้องจาก LINE...</div>}
    {linkError&&<div className="cr-error" role="alert">{linkError} <button type="button" className="cr-btn" onClick={()=>setLinkError('')}>ปิด</button></div>}
    {error && <div className="cr-error" role="alert">{error}</div>}
    {message && <div className="cr-note">{message}</div>}
    {central && <div className="cr-panel cr-muted">ศปก.ตร.สน. · ดูข้อมูลและหลักฐานได้ทุกศูนย์ และเปลี่ยนได้เฉพาะสถานะการจัดประเภทคดี</div>}

    {!active ? <>
      <fieldset className="cr-case-filter-wrap" disabled={Boolean(busy)||listLoading||linkLoading||Boolean(linkTarget)}>
        <div className="cr-panel cr-filters cr-case-filters">
          {canChooseCenter&&<Field label="ศูนย์"><select value={filters.center} onChange={e=>setFilter('center',Number(e.target.value))}><option value={0}>ทุกศูนย์</option>{Object.entries(CENTER_NAMES).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></Field>}
          <Field label="รูปแบบวันที่เขียนคำร้อง"><select value={filters.mode} onChange={e=>setFilter('mode',e.target.value)}><option value="day">รายวัน</option><option value="month">รายเดือน</option><option value="year">รายปี</option><option value="range">กำหนดช่วงเอง</option></select></Field>
          {filters.mode==='day'&&<Field label="วันที่เขียนคำร้อง"><input type="date" value={filters.day} onChange={e=>setFilter('day',e.target.value)}/></Field>}
          {filters.mode==='month'&&<Field label="เดือนที่เขียนคำร้อง"><input type="month" value={filters.month} onChange={e=>setFilter('month',e.target.value)}/></Field>}
          {filters.mode==='year'&&<Field label="ปีที่เขียนคำร้อง (พ.ศ.)"><input type="number" min="2443" max="9999" step="1" value={filters.year} onChange={e=>setFilter('year',e.target.value)}/></Field>}
          {filters.mode==='range'&&<><Field label="ตั้งแต่วันที่เขียนคำร้อง"><input type="date" value={filters.from} max={filters.to||undefined} onChange={e=>setFilter('from',e.target.value)}/></Field><Field label="ถึงวันที่เขียนคำร้อง"><input type="date" value={filters.to} min={filters.from||undefined} onChange={e=>setFilter('to',e.target.value)}/></Field></>}
          <Field label="ค้นหา"><div className="cr-input-icon"><Search size={16}/><input placeholder="เลขใบคำร้อง / IP / Operator" value={filters.search} onChange={e=>setFilter('search',e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();applyFilters()}}}/></div></Field>
          <Field label="ที่มาเคส"><select value={filters.source} onChange={e=>setFilter('source',e.target.value)}><option value="all">ทั้งหมด</option><option value="ใบคำร้อง">ใบคำร้อง</option><option value="LPR">LPR</option></select></Field>
          <Field label="ประเภทเหตุ"><select value={filters.event} onChange={e=>setFilter('event',e.target.value)}><option value="all">ทั้งหมด</option>{EVENT_TYPES.map(t=><option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
          <Field label="CCTV แห่งชาติ"><select value={filters.national} onChange={e=>setFilter('national',e.target.value)}><option value="all">ทั้งหมด</option>{['ป้องกันปราบปราม','สืบสวนสอบสวน','จราจร'].map(n=><option key={n}>{n}</option>)}</select></Field>
          <Field label="สถานะเคส"><select value={filters.status} onChange={e=>setFilter('status',e.target.value)}><option value="all">ทั้งหมด</option><option value="submitted">ส่งแล้ว</option><option value="draft">แบบร่าง</option></select></Field>
          {CASE_FLAGS.map(f=><Field key={f.key} label={f.label}><select title={f.description} value={filters[f.key]} onChange={e=>setFilter(f.key,e.target.value)}><option value="all">ทั้งหมด</option><option value="yes">เฉพาะที่เปิดสถานะ</option><option value="no">เฉพาะที่ปิดสถานะ</option></select></Field>)}
        </div>
        <div className="cr-panel cr-actions cr-case-load-actions">
          <span className="cr-muted" role="status">{filtersPending?'เปลี่ยนตัวกรองแล้ว กรุณากดโหลดเคส':`ช่วงที่โหลด: ${casePeriodLabel(applied)}`}{!filterBounds?' · กรุณาระบุช่วงวันที่ให้ถูกต้อง':''}</span>
          <button type="button" className="cr-btn" onClick={()=>setFilters(defaultCaseFilters(filters.center))}>ล้างตัวกรอง</button>
          <button type="button" className="cr-btn cr-primary" disabled={!filterBounds} onClick={applyFilters}><RefreshCw size={15}/> โหลดเคส</button>
          <button type="button" className="cr-btn cr-excel-button" disabled={Boolean(busy)||!listReady||filtersPending||!excelCases.length} onClick={exportCaseExcel}><FileSpreadsheet size={15}/> {busy==='excel'?'กำลังสร้าง Excel...':`Excel (${listReady?excelCases.length:0} เคส)`}</button>
          <button type="button" className="cr-btn" disabled={!listReady||filtersPending||!visibleCases.length} onClick={()=>downloadZip(visibleCases)}><FileArchive size={15}/> ZIP ({listReady?visibleCases.length:0} เคส)</button>
        </div>
      </fieldset>
      {manager && center===0 && <p className="cr-muted">กำลังดูทุกศูนย์ · หากต้องการสร้างเคสใหม่ กรุณาเลือกศูนย์ก่อน</p>}
      {!listReady && <div className="cr-panel cr-muted">{listLoading||loadedScope!==listScope&&!error?'กำลังโหลดข้อมูล...':'ยังโหลดข้อมูลไม่สำเร็จ กรุณารีเฟรช'}</div>}
      {listReady && <>
      <div className="cr-metrics cr-case-metrics">
        <div><span>เคสทั้งหมด</span><strong>{visibleCases.length}</strong></div>
        <div><span>ส่งแล้ว</span><strong>{visibleCases.filter(c=>c.status==='submitted').length}</strong></div>
        <div><span>แบบร่าง</span><strong>{visibleCases.filter(c=>c.status==='draft').length}</strong></div>
        <div><span>เคส LPR</span><strong>{visibleCases.filter(c=>c.alarm_source==='LPR').length}</strong></div>
        {CASE_FLAGS.map(f=><div key={f.key} className={`cr-flag-${f.kind}`}><span>{f.label}</span><strong>{visibleCases.filter(c=>c[f.key]===true).length}</strong></div>)}
      </div>
      {monthlyListError&&<p className="cr-muted" role="status">ตรวจสอบสถานะไฟล์รายงานประจำเดือนไม่สำเร็จ: {monthlyListError}</p>}
       {pdfCheck.error&&<p className="cr-muted" role="status">ตรวจสอบไฟล์ PDF ไม่สำเร็จ: {pdfCheck.error}</p>}
       {canDeleteAny&&cleanupReadError&&<p className="cr-muted" role="status">ตรวจสอบไฟล์ค้างไม่สำเร็จ: {cleanupReadError}</p>}
       {canDeleteAny&&cleanupPending.length>0&&<div className="cr-panel cr-actions"><span className="cr-muted">มีไฟล์ค้างจากใบคำร้องที่ลบแล้ว {cleanupPending.length} รายการ</span><button type="button" className="cr-btn" disabled={Boolean(busy)} onClick={retryDeletedCleanup}><RefreshCw size={15}/> ล้างไฟล์ค้าง</button></div>}
      <div className="cr-panel cr-table-wrap cr-case-list-wrap"><table className="cr-table cr-case-list-table">
        <colgroup><col className="cr-case-col-ref"/><col className="cr-case-col-date"/><col className="cr-case-col-event"/><col className="cr-case-col-source"/><col className="cr-case-col-status"/><col className="cr-case-col-actions"/></colgroup>
        <thead><tr><th>ใบคำร้อง</th><th>วันที่เขียนคำร้อง</th><th>รายละเอียดเหตุการณ์ / กล้อง</th><th>ที่มา</th><th>สถานะ</th><th className="cr-case-action-head">จัดการ</th></tr></thead><tbody>
        {visibleCases.map(c=><tr key={c.id}><td><b>{caseLabel(c)}</b>{canChooseCenter&&<><br/><small>{CENTER_NAMES[c.center_id]||c.center_id}</small></>}</td><td>{c.record_date||'-'}<br/><small>{String(c.record_time||'').slice(0,5)}</small></td>
          <td className="cr-case-event-cell"><div className="cr-case-event-summary" title={c.event_description||'ไม่ระบุรายละเอียดเหตุการณ์'}>{c.event_description||'ไม่ระบุรายละเอียดเหตุการณ์'}</div><small className="cr-case-event-camera" title={`${c.camera_ip||'-'} · ${c.camera_name||'-'}`}>{c.camera_ip||'-'} · {c.camera_name||'-'}</small></td><td>{c.alarm_source||'-'}</td>
          <td className="cr-case-status-cell"><div className="cr-case-status-pills">
              <span className={`cr-status cr-${c.status}`}>{c.status==='submitted'?'ส่งแล้ว':c.status==='draft'?'แบบร่าง':'ยกเลิก'}</span>
              {CASE_FLAGS.filter(f=>c[f.key]===true).map(f=><span key={f.key} className={`cr-status cr-case-flag-pill cr-flag-${f.kind}`}>{f.label}</span>)}
            </div>
             {!monthlyListError&&c.report_date>='2026-12-01'&&['draft','submitted'].includes(c.status)&&<small className={monthlyRows[c.id]?.is_complete?'cr-monthly-tag':'cr-monthly-warning'} style={{display:'block',marginTop:6}}>{monthlyRows[c.id]?.is_complete?'✓ ไฟล์รายงานประจำเดือนครบ':`⚠ ${monthlyWarning(monthlyRows[c.id])}`}</small>}
              {pdfCheck.ids!==null&&!pdfCheck.ids.has(c.id)&&<small style={{display:'block',marginTop:6,color:'#fbbf24',fontWeight:600}} title="ไม่พบไฟล์ PDF ในรายการหลักฐานที่บันทึกไว้">⚠ ไม่พบ PDF</small>}
           </td>
          <td>
            <div className="cr-case-row-actions cr-case-row-compact">
              {['draft','submitted'].includes(c.status)&&<button type="button" className="cr-btn cr-line-button" disabled={Boolean(busy)} onClick={()=>setLineCaseId(c.id)} title="แชร์ LINE" aria-label="แชร์ LINE"><Share2 size={13}/> LINE</button>}
              <button type="button" className="cr-btn" disabled={Boolean(busy)} onClick={()=>openCase(c)}>ดูเคส</button>
              {canDeleteAny&&(role==='admin'||Number(c.center_id)===Number(profile?.center_id))&&<button type="button" className="cr-btn cr-case-danger" disabled={Boolean(busy)} onClick={()=>removeCase(c)} title="ลบใบคำร้องและหลักฐานอย่างถาวร" aria-label="ลบใบคำร้องและหลักฐานอย่างถาวร"><Trash2 size={15}/></button>}
            </div>
          </td></tr>)}
        {!visibleCases.length&&<tr><td colSpan="6" className="cr-empty">ยังไม่มีข้อมูลในช่วงที่เลือก</td></tr>}
      </tbody></table></div>
      </>}
    </> : <fieldset disabled={Boolean(busy)} style={{display:'contents'}}>
      <div className="cr-panel cr-heading"><div><b>{saved?`ใบคำร้อง ${caseLabel(active)}`:'สร้างเคสใหม่'}</b><span className={`cr-status cr-${active.status}`}>{active.status==='submitted'?'ส่งแล้ว':'แบบร่าง'}</span></div>

        {!isRevision&&active.status!=='submitted'&&<div className="cr-header-case">
          <Field label="เลขเคส (รายเดือน / สะสม)" required issue={fieldIssues.case_reference}>
            <input
              name="case_reference"
              type="text"
              autoComplete="off"
              placeholder="เช่น 01/00125"
              maxLength={25}
              disabled={readOnly}
              value={form.case_reference || ''}
              onChange={e => setField('case_reference', e.target.value)}
            />
          </Field>
        </div>}

        <div className="cr-actions cr-case-heading-actions">
          {saved&&<div className="cr-case-flag-grid" aria-label="สถานะการจัดประเภทคดี">
            {CASE_FLAGS.map(f=>{
              const on=flagRecord?.[f.key]===true
              const disabled=!flagRecord||!canSetFlags||Boolean(busy)||isRevision||(f.kind==='monthly'&&(!active.record_date||form.record_date!==active.record_date))
              return <div key={f.key} className={`cr-case-flag-box cr-flag-${f.kind}${on?' cr-flag-on':''}`}>
                <span className="cr-case-flag-label">{f.label}</span>
                <div className={`cr-case-flag-help${flagHelp===f.key?' cr-help-open':''}`}>
                  <button type="button" className="cr-case-flag-help-btn" aria-label={`ความหมาย ${f.label}`} aria-expanded={flagHelp===f.key} aria-describedby={`cr-help-${f.key}`} onClick={()=>setFlagHelp(old=>old===f.key?null:f.key)} onBlur={()=>setFlagHelp(null)}>!</button>
                  <span id={`cr-help-${f.key}`} className="cr-case-flag-tooltip" role="tooltip">{f.description}</span>
                </div>
                <button type="button" className="cr-case-flag-switch" role="switch" aria-checked={on} aria-label={f.label} title={!flagRecord?'กำลังอ่านสถานะ':f.kind==='monthly'&&(!active.record_date||form.record_date!==active.record_date)?'กรุณาบันทึกวันที่เขียนคำร้องก่อน':isRevision?'กรุณาบันทึกหรือยกเลิกการแก้ไขก่อน':f.label} disabled={disabled} onClick={()=>changeCaseFlag(f)}><span/></button>
              </div>
            })}
          </div>}
          {saved&&!flagRecord&&<small className="cr-muted" role="status">{flagReadError?<>{flagReadError} <button type="button" className="cr-btn" onClick={()=>setFlagRefresh(n=>n+1)}>ลองใหม่</button></>:'กำลังอ่านสถานะคดี...'}</small>}
          <button type="button" className="cr-btn" disabled={!saved||Boolean(busy)||isRevision} onClick={()=>downloadZip([active])}><Download size={16}/> ZIP รายเคส</button>
          {saved&&!isRevision&&['draft','submitted'].includes(active.status)&&<button type="button" className="cr-btn cr-line-button" disabled={Boolean(busy)} title="แชร์ข้อมูลล่าสุดที่บันทึกแล้ว" onClick={()=>setLineCaseId(active.id)}><Share2 size={16}/> แชร์ LINE</button>}
          {renderSaveActions()}
        </div>
        {isRevision&&<div className="cr-revision-note">กำลังแก้ไข: {SECTION_LABELS[editingSubmitted]} · หัวข้ออื่นเป็นโหมดดูข้อมูล</div>}
        {active.cr_last_edited_at&&<small className="cr-muted">แก้ไขล่าสุด {new Date(active.cr_last_edited_at).toLocaleString('th-TH',{timeZone:'Asia/Bangkok'})}</small>}
      </div>
      <div className="cr-panel"><div className="cr-section-head"><h3>1. ข้อมูลเหตุการณ์</h3>{sectionActions('incident')}</div><div className="cr-grid">
        {active.status==='submitted'&&<Field label="เลขเคส (รายเดือน / สะสม)" required issue={fieldIssues.case_reference}><input type="text" autoComplete="off" maxLength={25} disabled={incidentReadOnly} value={form.case_reference||''} onChange={e=>setField('case_reference',e.target.value)}/></Field>}
        <Field label="ศูนย์"><select value={form.center_id} disabled>{Object.entries(CENTER_NAMES).map(([id,n])=><option key={id} value={id}>{n}</option>)}</select></Field>

       
        

        <Field label="วันที่รายงาน (ชั่วโมงที่ 8)" required issue={fieldIssues.report_date}><input type="date" disabled={incidentReadOnly} value={form.report_date||''} onChange={e=>setField('report_date',e.target.value)}/></Field>
        <Field label="กะรายงาน (ชั่วโมงที่ 8)" required issue={fieldIssues.shift}><select disabled={incidentReadOnly} value={form.shift||''} onChange={e=>setField('shift',e.target.value)}>{Object.entries(SHIFTS).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field>
        <Field label="Operator" required issue={fieldIssues.operator_name}>
          <select disabled={incidentReadOnly} value={form.operator_name||''}
            onChange={e=>setField('operator_name',e.target.value)}>
            <option value="">เลือก Operator ผู้ทำเคส</option>
            {form.operator_name && !caseMembers.some(m=>m.name===form.operator_name) &&
              <option value={form.operator_name}>{form.operator_name} (ข้อมูลเดิม)</option>}
            {caseMembers.map(m=><option key={m.id} value={m.name}>
              {[m.rank,m.name].filter(Boolean).join(' ')}
            </option>)}
          </select>
        </Field>


        <Field label="ที่มา Alarm" required issue={fieldIssues.alarm_source}><select disabled={incidentReadOnly} value={form.alarm_source||''} onChange={e=>setField('alarm_source',e.target.value)}><option value="ใบคำร้อง">ใบคำร้อง</option><option value="LPR">LPR</option></select></Field>
        <Field label="วันที่เขียนคำร้อง" required issue={fieldIssues.record_date}><input type="date" disabled={incidentReadOnly} value={form.record_date||''} onChange={e=>setField('record_date',e.target.value)}/></Field>

        <Field label="เวลาเขียนคำร้อง" required issue={fieldIssues.record_time}><input type="time" disabled={incidentReadOnly} value={form.record_time||''} onChange={e=>setField('record_time',e.target.value)}/></Field>
        <Field label="ประเภทเหตุ" required issue={fieldIssues.event_type_code}><select disabled={incidentReadOnly} value={form.event_type_code||''} onChange={e=>setField('event_type_code',e.target.value)}><option value="">เลือกประเภทเหตุ</option>{EVENT_TYPES.map(t=><option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>



        
        <Field label="วันที่เกิดเหตุ" required issue={fieldIssues.event_date}><input type="date" disabled={incidentReadOnly} value={form.event_date||''} onChange={e=>setField('event_date',e.target.value)}/></Field>
        <Field label="เวลาเกิดเหตุ" required issue={fieldIssues.event_time}><input type="time" disabled={incidentReadOnly} value={form.event_time||''} onChange={e=>setField('event_time',e.target.value)}/></Field>
        <Field label="CCTV แห่งชาติ" required issue={fieldIssues.national_cctv_unit}><select disabled={incidentReadOnly} value={form.national_cctv_unit||''} onChange={e=>setField('national_cctv_unit',e.target.value)}><option value="">เลือกประเภท</option>{['ป้องกันปราบปราม','สืบสวนสอบสวน','จราจร'].map(n=><option key={n}>{n}</option>)}</select></Field>

        <Field label="IP Address กล้อง" required issue={fieldIssues.camera_ip}><div className="cr-input-icon"><input disabled={incidentReadOnly} value={form.camera_ip||''} onChange={e=>{++cameraSeq.current;setField('camera_ip',e.target.value);setCamera(null)}} onBlur={findCamera} placeholder="10.x.x.x"/>{!incidentReadOnly&&<button type="button" title="ค้นหากล้อง" onClick={findCamera}><Camera size={16}/></button>}</div></Field>
        <Field label="พิกัดจากทะเบียนกล้อง"><div className="cr-coordinates">Lat {camera?.latitude ?? (form.camera_ip===active?.camera_ip ? form.latitude : null) ?? '-'} · Long {camera?.longitude ?? (form.camera_ip===active?.camera_ip ? form.longitude : null) ?? '-'}</div></Field>
        <Field label="บริเวณที่เกิดเหตุ">
          <input type="text" maxLength={500} disabled={incidentReadOnly} value={eventLocation}
            onChange={e=>setField('event_location',e.target.value)}/>
          <small className="cr-location-hint">ดึงชื่อจากทะเบียนกล้องอัตโนมัติ สามารถแก้ไขให้ตรงกับบริเวณที่เกิดเหตุจริงได้</small>
        </Field>
        <Field label="รายละเอียดเหตุการณ์"><textarea disabled={incidentReadOnly} rows="3" value={form.event_description||''} onChange={e=>setField('event_description',e.target.value)}/></Field>
      </div>{camera&&<div className="cr-note">กล้อง: {camera.name} / {camera.service_box||'-'} {camera.latitude==null||camera.longitude==null?' — พิกัดยังไม่ครบ':''}</div>}

      {Number(form.event_type_code) === 4 && (
        <div className="cr-lpr-bottom-fields" style={{marginTop:16}}>
          <div className="cr-grid">
        {Number(form.event_type_code) === 4 && (
          <Field label="หัวข้อย่อย LPR/AI" required issue={fieldIssues.lpaSubtype}>
            <select value={lpaSubtype} disabled={incidentReadOnly} onChange={e => {
              if(e.target.value!==lpaSubtype)setField('cr_lpr_review',{})
              clearIssue('lpaSubtype');setLpaSubtype(e.target.value)
              if (e.target.value === 'LPR') setField('alarm_source', 'LPR')
            }}>
              <option value="">เลือกหัวข้อย่อย</option>
              {LPA_AI_SUBTYPES.map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </Field>
        )}
        {Number(form.event_type_code) === 4 && lpaSubtype === 'LPR' && <>
          <Field label="หมวดอักษรทะเบียน" required issue={fieldIssues.plateLetters}>
            <input value={plateLetters} disabled={incidentReadOnly} maxLength={20}
              placeholder="เช่น ขฌ" onChange={e=>{clearIssue('plateLetters');setPlateLetters(e.target.value);setField('cr_lpr_review',{})}}/>
          </Field>
          <Field label="เลขทะเบียนรถ" required issue={fieldIssues.plateNumber}>
            <input value={plateNumber} disabled={incidentReadOnly} maxLength={7}
              inputMode="numeric" placeholder="เช่น 1120"
              onChange={e=>{clearIssue('plateNumber');setPlateNumber(e.target.value);setField('cr_lpr_review',{})}}/>
          </Field>
          <Field label="จังหวัดทะเบียน" required issue={fieldIssues.plateProvince}>
            <select value={plateProvince} disabled={incidentReadOnly} onChange={e=>{clearIssue('plateProvince');setPlateProvince(e.target.value);setField('cr_lpr_review',{})}}>
              <option value="">เลือกจังหวัด</option>
              {LPR_PROVINCES.map(p=><option key={p} value={p}>{p}</option>)}
            </select>
          </Field>
        </>}
          </div>
        </div>
      )}
{sectionFooter('incident')}
</div>
      <div className={`cr-panel ${fieldIssues.officers?'cr-panel-invalid':''}`} data-cr-invalid={fieldIssues.officers?'true':undefined}>{fieldIssues.officers&&<p className="cr-field-error">{fieldIssues.officers}</p>}<div className="cr-section-head"><h3>2. เจ้าหน้าที่ผู้ขอ ({officerIds.length})</h3><div className="cr-officer-head-actions">{sectionActions('officers')}{!officerReadOnly&&<button type="button" className="cr-btn" disabled={Boolean(busy)} onClick={()=>{setOfficerEdit(null);setOfficerEditError('');setNewOfficer(v=>!v)}}><UserPlus size={16}/> เพิ่มเจ้าหน้าที่</button>}</div></div>
      <div className="cr-officers">
        {caseOfficers.map(o => (
          <div key={o.id} className={`cr-officer cr-officer-card-editable ${officerIds.some(id=>String(id)===String(o.id))?'cr-officer-selected':''}`}>
            <label className="cr-officer-pick">
              <input type="radio" name="request-officer" disabled={officerReadOnly||Boolean(busy)||!o.is_active}
                 checked={officerIds.some(id=>String(id)===String(o.id))} onChange={()=>{clearIssue('officers');setOfficerIds([o.id])}}/>
              <span><b>{o.rank_name || ''} {o.full_name}</b>
                <small>{o.position_name || '-'} · {o.affiliation || '-'} · {o.phone_number || '-'}</small>
                {officerIds.some(id=>String(id)===String(o.id))&&<small className="cr-officer-selected-text">ผู้ขอของเคสนี้{!o.is_active?' · ปิดใช้งานทะเบียนแล้ว':''}</small>}
              </span>
            </label>
            {canEditOfficer(o)&&<button type="button" className="cr-btn cr-officer-edit-button"
              title="แก้ไขข้อมูลทะเบียนเจ้าหน้าที่" aria-label={`แก้ไขข้อมูล ${o.full_name}`}
              disabled={Boolean(busy)||!listReady} onClick={()=>openOfficerEdit(o)}>
               <Pencil size={15}/> <span>แก้ไข</span>
             </button>}
            {role==='admin'&&canEditOfficer(o)&&<button type="button" className="cr-btn cr-officer-delete" disabled={Boolean(busy)||!listReady} onClick={()=>deactivateOfficer(o)} title={`ลบทะเบียน ${o.full_name}`} aria-label={`ลบทะเบียน ${o.full_name}`}><Trash2 size={15}/></button>}
          </div>
        ))}
      </div>
      {!caseOfficers.length&&<p className="cr-muted">ยังไม่มีรายชื่อในทะเบียนของศูนย์นี้</p>}
      {officerEdit&&canEditOfficer(caseOfficers.find(o=>o.id===officerEdit.id))&&(
        <div className="cr-officer-edit-form">
          <div className="cr-officer-edit-head"><h4>แก้ไขข้อมูลเจ้าหน้าที่</h4>
            <p>แก้ทะเบียนรายเดิม ไม่เปลี่ยนข้อมูลเคสที่ส่งแล้ว</p></div>
          <div className="cr-grid">
            {[["rank_name","ยศ",100],["full_name","ชื่อ-สกุล",200],["position_name","ตำแหน่ง",255],["affiliation","สังกัด",255],["phone_number","เบอร์โทร",50]].map(([key,label,max])=>(
              <Field key={key} label={label}><input maxLength={max} disabled={Boolean(busy)}
                type={key==='phone_number'?'tel':'text'} value={officerEdit[key]}
                onChange={e=>{const value=e.target.value;setOfficerEdit(old=>old?{...old,[key]:value}:old);setOfficerEditError('')}}/></Field>
            ))}
          </div>
          {officerEditError&&<p role="alert" className="cr-officer-edit-error">{officerEditError}</p>}
          <div className="cr-officer-edit-actions">
            <button type="button" className="cr-btn" disabled={Boolean(busy)} onClick={()=>{setOfficerEdit(null);setOfficerEditError('')}}>ยกเลิก</button>
            <button type="button" className="cr-btn cr-primary" disabled={Boolean(busy)||!listReady||!officerEdit.full_name.trim()} onClick={saveOfficerEdit}><Save size={16}/> {busy==='officer'?'กำลังบันทึก...':'บันทึกการแก้ไข'}</button>
          </div>
        </div>
      )}
        {newOfficer&&!officerReadOnly&&<div className="cr-officer-add cr-grid">{[['rank_name','ยศ'],['full_name','ชื่อ-สกุล'],['position_name','ตำแหน่ง'],['affiliation','สังกัด'],['phone_number','เบอร์โทร']].map(([key,label])=><Field key={key} label={label}><input value={officerForm[key]} onChange={e=>setOfficerForm(v=>({...v,[key]:e.target.value}))}/></Field>)}<button className="cr-btn cr-primary" disabled={Boolean(busy)} onClick={addOfficer}><Plus size={16}/> บันทึกเจ้าหน้าที่</button></div>}
        {officerReadOnly&&active.officers_snapshot?.length>0&&<p className="cr-muted">ข้อมูลผู้ขอขณะส่งเคส: {active.officers_snapshot.map(x=>`${x.rank_name||''} ${x.full_name}`).join(', ')}</p>}
      {sectionFooter('officers')}
</div>
      <div className={`cr-panel ${fieldIssues.evidence?'cr-panel-invalid':''}`} data-cr-invalid={fieldIssues.evidence?'true':undefined}><div className="cr-section-head"><h3>3. หลักฐานแนบเคส</h3><div className="cr-actions"><b>{readableSize(fileBytes)} / 200 MB</b>{sectionActions('evidence')}</div></div>
        <div className="cr-usage"><div style={{width:`${Math.min(100,(fileBytes/LIMIT)*100)}%`}}/></div>
        {!saved&&<p className="cr-muted">บันทึกแบบร่างก่อน จึงจะแนบไฟล์ได้</p>}
        
        
        {saved && !evidenceReadOnly && fileMode!=='monthly' && (
          <label
            className={`cr-upload ${isDragging ? 'cr-dragging' : ''}`}
            onDragEnter={e => {
              e.preventDefault()
              if (!busy) setIsDragging(true)
            }}
            onDragOver={e => {
              e.preventDefault()
              e.dataTransfer.dropEffect = busy ? 'none' : 'copy'
              if (!busy) setIsDragging(true)
            }}
            onDragLeave={e => {
              e.preventDefault()
              if (!e.currentTarget.contains(e.relatedTarget)) {
                setIsDragging(false)
              }
            }}
            onDrop={e => {
              e.preventDefault()
              e.stopPropagation()
              setIsDragging(false)
              if (busy) return
              attachFiles(Array.from(e.dataTransfer.files))
            }}
          >
            <UploadCloud size={30} className="cr-upload-icon" />

            <strong>
              {isDragging ? 'วางไฟล์เพื่ออัปโหลด' : 'ลากไฟล์มาวางที่นี่'}
            </strong>

            <span className="cr-upload-desc">
              หรือเลือกไฟล์จากเครื่อง
            </span>

            <span className="cr-upload-picker">
              <Plus size={17} />
              เลือกไฟล์
            </span>

            <span className="cr-upload-types">
              PDF · JPG · PNG · WEBP · MP4 · MOV · WEBM · MKV · AVI
              (รวมไม่เกิน 200 MB)
            </span>

            <input
              type="file"
              multiple
              accept="application/pdf,image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,video/x-matroska,video/x-msvideo,video/avi,video/msvideo,.avi"
              disabled={Boolean(busy)}
              onChange={attachFiles}
            />
          </label>
        )}


        {(busy==='upload'||(isRevision&&busy==='save'&&pendingAdds.length>0))&&<p className="cr-muted">กำลังอัปโหลด {progress}%</p>}

        {error && (
          <div className="cr-error" role="alert">
            <strong>ดำเนินการไม่สำเร็จ</strong>
            <div>{error}</div>
          </div>
        )}

         {monthlyEnabled&&<div className="cr-monthly-status" role="status">
           {monthlyError?<div className="cr-monthly-warning">ตรวจสอบไฟล์รายงานประจำเดือนไม่สำเร็จ: {monthlyError} <button type="button" className="cr-btn" onClick={()=>setMonthlyRefresh(n=>n+1)}>ลองใหม่</button></div>:!monthlyRow?<p className="cr-muted">กำลังตรวจสอบไฟล์รายงานประจำเดือน...</p>:monthlyWarning(fileMode==='monthly'?monthlyDraft:monthlyRow)?<div className="cr-monthly-warning">⚠ ไฟล์รายงานประจำเดือนยังไม่ครบ: {monthlyWarning(fileMode==='monthly'?monthlyDraft:monthlyRow)}</div>:<div className="cr-monthly-ok">✓ เลือกไฟล์รายงานประจำเดือนครบแล้ว</div>}
         </div>}
         {(persistedVisibleFiles.length>0||monthlyEnabled)&&<div className="cr-file-selection cr-file-mode-actions">
           {fileMode===''&&<>
             {monthlyEnabled&&canEdit&&!isRevision&&<button type="button" className="cr-btn" disabled={!monthlyRow||Boolean(busy)} onClick={startMonthly}><FileText size={16}/> เลือกไฟล์รายงานประจำเดือน</button>}
             {persistedVisibleFiles.length>0&&<button type="button" className="cr-btn cr-save-revision" onClick={()=>{setDownloadIds([]);setFileMode('download')}}><Download size={16}/> ดาวน์โหลด</button>}
           </>}
           {fileMode==='monthly'&&<><span>เลือก PDF 1 ไฟล์ และภาพ 2 ภาพ (บันทึกบางส่วนได้)</span><button type="button" className="cr-btn" onClick={()=>setFileMode('')}>ยกเลิก</button><button type="button" className="cr-btn cr-save-revision" onClick={saveMonthlySelection}><Save size={16}/> บันทึกการเลือก</button></>}
           {fileMode==='download'&&<>
          <label><input type="checkbox" checked={pickedDownloads.length===persistedVisibleFiles.length} onChange={e=>setDownloadIds(e.target.checked?persistedVisibleFiles.map(f=>f.id):[])}/> เลือกทั้งหมด</label>
          <span>เลือก {pickedDownloads.length}/{persistedVisibleFiles.length} ไฟล์ · {readableSize(pickedBytes)}</span>
          <button type="button" className="cr-btn" onClick={()=>{setDownloadIds([]);setFileMode('')}}>ยกเลิก</button>
           <button type="button" className="cr-btn cr-save-revision" disabled={Boolean(busy)||!pickedDownloads.length} onClick={downloadPickedZip}><Download size={16}/> ดาวน์โหลด ({pickedDownloads.length})</button></>}
         </div>}
        <div className="cr-files">{[...persistedVisibleFiles]
          .sort((a, b) => {
            const order = {
              image: 0,
              lpr_report: 0,
              video: 1,
              pdf: 2
            }

            return (order[a.file_type] ?? 9) - (order[b.file_type] ?? 9)
          })
          .map(f =>
        <div className={`cr-file ${fileMode==='download'&&downloadIds.includes(f.id)?'cr-file-picked':''} ${fileReportLabel(f)?'cr-monthly-picked':''}`} key={f.id}>
           {fileMode==='download'&&<input className="cr-file-check" type="checkbox" aria-label={`เลือก ${f.file_name} สำหรับดาวน์โหลด`} checked={downloadIds.includes(f.id)} onChange={e=>setDownloadIds(old=>e.target.checked?[...new Set([...old,f.id])]:old.filter(id=>id!==f.id))}/>}
           {fileMode==='monthly'&&f.file_type==='pdf'&&<input className="cr-file-check" type="radio" name="monthly-pdf" aria-label={`เลือก ${f.file_name} เป็นใบคำร้อง`} checked={monthlyDraft.pdf_file_id===f.id} disabled={monthlyDraft.pdf_count===1} onChange={()=>setMonthlyDraft(old=>({...old,pdf_file_id:f.id}))}/>}
           {fileMode==='monthly'&&f.file_type==='image'&&<input className="cr-file-check" type="checkbox" aria-label={`เลือก ${f.file_name} เป็นภาพรายงานประจำเดือน`} checked={[monthlyDraft.image1_file_id,monthlyDraft.image2_file_id].includes(f.id)} disabled={Boolean(monthlyDraft.image1_file_id&&monthlyDraft.image2_file_id&&![monthlyDraft.image1_file_id,monthlyDraft.image2_file_id].includes(f.id))} onChange={()=>toggleMonthlyImage(f)}/>}{(f.file_type === 'image' || f.file_type === 'lpr_report') ? (
          <button type="button" className="cr-evidence-thumb"
            onClick={() => { setEvidenceViewerId(f.id); setEvidenceZoom(false) }}
            title="คลิกดูภาพขนาดใหญ่" aria-label={`ดูภาพ ${f.file_name}`}>
            {evidenceThumbs[f.id]
              ? <img src={evidenceThumbs[f.id]} alt={f.file_name} loading="lazy" />
              : <FileImage size={22} />}
          </button>
        ) : f.file_type === 'video' ? <Video/> : <FileText/>}<div><b>{f.file_name}</b><small>{{image:'ภาพ',pdf:'เอกสาร PDF',video:'วิดีโอ',lpr_report:'ภาพรายงาน LPR'}[f.file_type]||f.file_type} · {readableSize(f.file_size_bytes)}</small>{fileReportLabel(f)&&<small className="cr-monthly-tag">✓ {fileReportLabel(f)}</small>}{fileReportLabel(f)&&f.file_type==='pdf'&&pdfInfo.id===f.id&&pdfInfo.pages>2&&<small className="cr-monthly-warning">⚠ PDF มี {pdfInfo.pages} หน้า รายงานใช้เฉพาะ 2 หน้าแรก กรุณาตรวจสอบเอกสาร</small>}{fileReportLabel(f)&&f.file_type==='pdf'&&pdfInfo.id===f.id&&pdfInfo.error&&<small className="cr-monthly-warning">ตรวจสอบ PDF {f.file_name} ไม่สำเร็จ: {pdfInfo.error}</small>}</div>
          
          <button className="cr-btn" disabled={Boolean(busy)} onClick={()=>downloadFile(f)} title="ดาวน์โหลด"><Download size={16}/></button>
          {!evidenceReadOnly&&fileMode!=='monthly'&&<button className="cr-btn" disabled={Boolean(busy)} onClick={()=>removeFile(f)} title="ลบ"><Trash2 size={16}/></button>}
        </div>)}</div>
        {isRevision&&pendingDeletes.length>0&&<p className="cr-revision-note">รอลบ {pendingDeletes.length} ไฟล์ · ยกเลิกการแก้ไขเพื่อคืนรายการเดิม</p>}
        {isRevision&&editingSubmitted==='evidence'&&pendingAdds.length>0&&<div className="cr-files"><b>ไฟล์ใหม่รอบันทึก ({pendingAdds.length})</b>{pendingAdds.map(f=><div className="cr-file" key={f.id}>
          {pendingThumbs[f.id]?<img className="cr-staged-thumb" src={pendingThumbs[f.id]} alt=""/>:f.file_type==='video'?<Video/>:<FileText/>}
          <div><b>{f.file_name}</b><small>{readableSize(f.file_size_bytes)} · ยังไม่ได้อัปโหลด</small></div>
          <button type="button" className="cr-btn" onClick={()=>stageRevisionDelete(f)} title="นำออกจากรายการรอบันทึก"><Trash2 size={16}/></button>
        </div>)}</div>}
      {sectionFooter('evidence')}
</div>
            {Number(form.event_type_code) === 4 && lpaSubtype === 'LPR' && (
        lprOptional && !lprOptionalOpen && !(isRevision && editingSubmitted==='lpr') ? (
          <div className="cr-panel">
            <div className="cr-section-head">
              <h3>4. รายงานภาพ LPR พิเศษ (สะสมรายเดือน)</h3>
              <button type="button" className="cr-btn" aria-expanded={false}
                disabled={Boolean(busy)} onClick={()=>setLprOptionalOpen(true)}>
                ▾ เปิดหัวข้อ 4
              </button>
            </div>
            <p className="cr-muted">ไม่บังคับจัดทำรายงาน LPR สำหรับ CCTV แห่งชาติประเภทนี้</p>
          </div>
        ) : <CctvLprMonthlyReport
          supabase={supabase} bucket={BUCKET}
          active={active} caseFiles={revisionFiles} evidenceThumbs={{...evidenceThumbs,...pendingThumbs}}
          selections={lprSelections} setSelections={setLprSelections}
          reportRef={lprReportRef} onGenerate={lprImage} onCopy={lprCopy}
          canGenerate={canGenerateLpr} canCopy={canRenderLpr} readOnly={lprReadOnly}
          sectionActions={lprOptional ? <>
            {sectionActions('lpr')}
            {!(isRevision && editingSubmitted==='lpr') && <button type="button" className="cr-btn"
              aria-expanded={true} disabled={Boolean(busy)} onClick={()=>setLprOptionalOpen(false)}>
              ▴ พับหัวข้อ 4
            </button>}
          </> : sectionActions('lpr')}
          sectionFooter={sectionFooter('lpr')}
          pendingReports={isRevision&&editingSubmitted==='lpr'?pendingAdds:[]}
          onRemovePendingReport={stageRevisionDelete}
          busy={busy} refreshKey={lprRefresh}
          centerNames={CENTER_NAMES}
          review={form.cr_lpr_review} onReviewChange={value=>setField('cr_lpr_review',value)}
          plateLetters={plateLetters} plateNumber={plateNumber} plateProvince={plateProvince}
        />
      )}

      {evidenceSelected && (
        <div className="cr-evidence-overlay" onMouseDown={() => setEvidenceViewerId(null)}>
          <section className="cr-evidence-dialog" role="dialog" aria-modal="true"
            aria-label="ดูภาพหลักฐาน" onMouseDown={e => e.stopPropagation()}>
            <div className="cr-evidence-head">
              <div className="cr-evidence-title">
                <strong>ภาพหลักฐาน</strong>
                <small title={evidenceSelected.file_name}>{evidenceSelected.file_name}</small>
              </div>
              <div className="cr-evidence-controls">
                <button type="button" className="cr-btn" onClick={() => setEvidenceZoom(v => !v)}>
                  {evidenceZoom ? 'ย่อภาพ' : 'ขยายภาพ'}
                </button>
                <button type="button" className="cr-btn" onClick={() => {setEvidenceViewerId(null); setEvidenceZoom(false)}}>
                  ปิด ✕
                </button>
              </div>
            </div>
            <div className={`cr-evidence-stage ${evidenceZoom ? 'cr-evidence-zoom' : ''}`}>
              {evidenceThumbs[evidenceSelected.id]
                ? <img src={evidenceThumbs[evidenceSelected.id]} alt={evidenceSelected.file_name} />
                : <span className="cr-muted">กำลังโหลดภาพหลักฐาน...</span>}
            </div>
            <div className="cr-evidence-footer">
              <button type="button" className="cr-btn" disabled={evidenceImages.length < 2}
                onClick={() => moveEvidence(-1)}>‹ ก่อนหน้า</button>
              <span>{evidenceIndex + 1} / {evidenceImages.length}</span>
              <button type="button" className="cr-btn" disabled={evidenceImages.length < 2}
                onClick={() => moveEvidence(1)}>ถัดไป ›</button>
            </div>
          </section>
        </div>
      )}

      <div className="cr-bottom-actions">{renderSaveActions()}</div>
    </fieldset>}
    {lineCaseId&&<CctvRequestLineShare key={lineCaseId} caseId={lineCaseId} centerNames={CENTER_NAMES} onClose={()=>setLineCaseId(null)}/>}
  </div>
}

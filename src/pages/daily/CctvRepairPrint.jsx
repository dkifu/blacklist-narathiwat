import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Printer, X, Copy, Share2, ImageDown, ExternalLink } from 'lucide-react'
import './CctvRepairPrint.css'
// VSS_REPAIR_PHOTOS_V1
import RepairPhotoReport, { useSavedRepairPhotos } from './RepairPhotoReport'
import { CenterEvidenceReport, useCenterEvidence } from './CenterRepairEvidence' // VSS_REPAIR_CENTER_EVIDENCE_V5
import visionLogo from '../../assets/vision-logo.png'
import { shareRepairDesktopV11 } from './repairReportShareV11' // VSS_REPAIR_SHARE_V11



import { supabase } from '../../lib/supabase'
import { formatMemberPhone } from '../../pages/Users'

const SHIFT_LABELS = {
  morning: 'กะเช้า',
  afternoon: 'กะบ่าย',
  night: 'กะดึก',
}

const STATUS_LABELS = {
  draft: 'ฉบับร่าง',
  submitted: 'ส่งแจ้งซ่อมแล้ว',
  accepted: 'รับงานแล้ว',
  in_progress: 'กำลังดำเนินการ',
  completed: 'ซ่อมเสร็จ',
  closed: 'ปิดงานแล้ว',
  cancelled: 'ยกเลิก',
}

const EQUIPMENT_NAMES = [
  'Camera',
  'Switch 8 port',
  'Power Supply 12 - 24V',
  'Media Converter',
  'Power supply 5 V',
  'สาย LAN',
  'ไฟฟ้า AC',
  'Fiber optic',
  'SFP',
  'NVR',
  'Computer',
  'Service Box',
  'มุมกล้อง',
  'ใช้งานได้เอง',
]

/* =========================================
   DATE HELPERS
========================================= */

function formatDateBE(value) {
  const match = String(value || '').match(
    /^(\d{4})-(\d{2})-(\d{2})/
  )

  return match
    ? `${match[3]}/${match[2]}/${Number(match[1]) + 543}`
    : '-'
}

function formatCompletedAt(value) {
  if (!value) {
    return { date: '', time: '' }
  }

  const parsed = new Date(value)

  if (Number.isNaN(parsed.getTime())) {
    return { date: '', time: '' }
  }

  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(parsed)
      .map(part => [part.type, part.value])
  )

  return {
    date:
      `${parts.day}/${parts.month}/${Number(parts.year) + 543}`,
    time: `${parts.hour}:${parts.minute}`,
  }
}

/* =========================================
   EQUIPMENT HELPERS
========================================= */

function buildEquipmentRows(items) {
  
  const normalize = value => {
    const name = String(value || '').trim().toLowerCase()

    if (name === 'media convertor') return 'media converter'
    if (name === 'ใช้งานได้จริง') return 'ใช้งานได้เอง'

    return name
  }


  const names = [...EQUIPMENT_NAMES]

  items.forEach(item => {
    if (
      item?.name &&
      !names.some(
        name => normalize(name) === normalize(item.name)
      )
    ) {
      names.push(String(item.name))
    }
  })

  return names.map(name => {
    const saved = items.find(
      item => normalize(item?.name) === normalize(name)
    ) || {}

    return {
      name,
      failed:
        saved.failed_count ??
        saved.damaged_count ??
        saved.quantity ??
        '',
      reset: saved.reset_count ?? '',
      oldSn: saved.old_sn ?? '',
      newSn: saved.new_sn ?? '',
    }
  })
}

/* =========================================
   AUTOMATIC UNIT LAYOUT
========================================= */


function getUnitColumns(count) {
  if (count <= 4) return 1
  if (count <= 8) return 2
  if (count <= 12) return 3
  if (count <= 16) return 4
  if (count <= 20) return 5
  if (count <= 24) return 6

  return Math.min(10, Math.ceil(count / 4))
}


/* =========================================
   MAIN COMPONENT
========================================= */


export default function CctvRepairPrint({
  order: initialOrder,
  units = [],
  onClose,
  initialAction='view', // VSS_REPAIR_WORKFLOW_V13
}) {
  const [savedOrder, setSavedOrder] = useState(null)
  
  const paperRef = useRef(null)
  const photoPaperRef = useRef(null)
  const photoReport = useSavedRepairPhotos(initialOrder?.id, initialOrder?.status)
  const hasPhotoReport = photoReport.before.length > 0 && photoReport.after.length > 0 // VSS_REPAIR_PHOTOS_V3
  const [imageBusy, setImageBusy] = useState(false)
  const initialActionStarted=useRef(false)
  const [pdfProgress,setPdfProgress]=useState('')
  const centerPaperRef=useRef(null)
  const centerReport=useCenterEvidence(initialOrder?.id,initialOrder?.status)
  const hasCenterReport=centerReport.photos.length>0
  const reportLoading=photoReport.loading||centerReport.loading
  const reportError=photoReport.error||centerReport.error
  const pageCount=1+Number(hasPhotoReport)+Number(hasCenterReport)
  const lineShareLock=useRef(false)
  const [lineProgress,setLineProgress]=useState('')
  const [lineStatus,setLineStatus]=useState('')

  const [loadingSavedOrder, setLoadingSavedOrder] = useState(false)
  const [savedOrderError, setSavedOrderError] = useState('')

  useEffect(() => {
    if (!initialOrder?.id || initialOrder.status !== 'closed') {
      setSavedOrder(null)
      setLoadingSavedOrder(false)
      setSavedOrderError('')
      return
    }

    let live = true

    setSavedOrder(null)
    setLoadingSavedOrder(true)
    setSavedOrderError('')

    const loadSaved = async () => {
      try {
        const { data, error } = await supabase
          .from('cctv_repair_orders')
          .select(`
            id, status,
            repair_problem_found,
            repair_fix_method,
            repair_down_count,
            repair_usable_count,
            repair_unusable_count,
            repair_unusable_reason,
            repair_completed_at,
            repair_sla_exceeded,
            repair_sla_reason,
            technician_names,
            technician_phone,
            equipment_items
          `)
          .eq('id', initialOrder.id)
          .single()

        if (!live) return

        if (error) throw error
        if (data?.status !== 'closed') {
          throw new Error('ใบงานนี้ยังไม่ได้ปิดงาน')
        }

        setSavedOrder(data)
      } catch (err) {
        if (live) {
          setSavedOrderError(err.message || 'โหลดผลซ่อมไม่สำเร็จ')
        }
      } finally {
        if (live) setLoadingSavedOrder(false)
      }
    }

    loadSaved()

    return () => {
      live = false
    }
  }, [initialOrder?.id, initialOrder?.status])

  const order =
    savedOrder &&
    String(savedOrder.id) === String(initialOrder?.id)
      ? { ...initialOrder, ...savedOrder }
      : (initialOrder||{})

  const isClosed = order.status === 'closed'


  const safeUnits = Array.isArray(units) ? units : []

  const unitCount = safeUnits.length

  // แสดง IP เมื่อมีไม่เกิน 4 ตู้
  const wideUnits = unitCount <= 4

  // จำนวนคอลัมน์ที่ใช้จริง
    const unitColumns = getUnitColumns(unitCount)

    // จำนวนแถวที่ต้องใช้ในกรอบหัวข้อ 2
    const unitRows = Math.max(
    1,
    Math.ceil(unitCount / unitColumns)
    )

    const equipment = Array.isArray(order.equipment_items)
    ? order.equipment_items
    : []

  const equipmentRows = buildEquipmentRows(equipment)

  const totalDown = safeUnits.reduce(
    (sum, unit) =>
      sum + Number(unit.down_camera_count || 0),
    0
  )

  // พิกัดกล้องแรกของตู้แรกในใบแจ้งซ่อม
    const firstUnit = safeUnits[0]

    const firstCameraCoordinates =
    firstUnit?.latitude != null &&
    firstUnit?.longitude != null
        ? `${firstUnit.latitude}, ${firstUnit.longitude}`
        : '-'

  const reporterName = [
    order.reporter_rank,
    order.reporter_name,
  ]
    .filter(Boolean)
    .join(' ') || '-'

  const completed = formatCompletedAt(
    order.repair_completed_at
  )

  // วันเวลารายงานใช้เวลาจาก Supabase เมื่อกดส่งให้ ศชต. เท่านั้น
  // ในฉบับร่างไม่แสดงวันที่หรือเวลาที่รายงาน
  const submitted = formatCompletedAt(order.submitted_at)

  const technicianTeam =
    order.team_code === 'takbai'
      ? 'ช่างตากใบ'
      : order.team_code === 'pattani'
        ? 'ช่างปัตตานี'
        : 'ช่างผู้ดำเนินการ'

  /* =========================================
     EXPORT ONE-PAGE PDF
  ========================================= */

  
  const exportOnePagePdf = () => {
    window.print()
  }

  



// VSS_REPAIR_PHOTOS_V1 — export each A4 paper separately.
const createRepairImage = async (paper) => {
  if (!paper) throw new Error('ไม่พบเอกสารใบแจ้งซ่อม')
  const { default: html2canvas } = await import('html2canvas')
  if (document.fonts?.ready) await document.fonts.ready
  await Promise.all([...paper.querySelectorAll('img')].map(img => img.decode?.()))
  const canvas = await html2canvas(paper, {
    scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false,
  })
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('สร้างภาพใบงานไม่สำเร็จ')),'image/png'))
}
const getRepairPapers = () => {
  if(reportLoading)throw new Error('กำลังโหลดภาพรายงาน')
  if(reportError)throw new Error(reportError)
  const pages=[paperRef.current,...(hasPhotoReport?[photoPaperRef.current]:[]),...(hasCenterReport?[centerPaperRef.current]:[])]
  if(pages.some(p=>!p))throw new Error('ไม่พบหน้ารายงาน')
  return pages
}
const safeTicket = () => String(order.ticket_no || 'CCTV').replace(/[^a-zA-Z0-9_-]/g,'_')
const saveRepairImagePng = async () => {
  if(imageBusy)return
  setImageBusy(true)
  try {
    const blobs=[]
    for(const paper of getRepairPapers())blobs.push(await createRepairImage(paper))
    let blob=blobs[0],name=`CCTV-Repair-${safeTicket()}.png`
    if(blobs.length>1){
      const {default:JSZip}=await import('jszip')
      const zip=new JSZip()
      blobs.forEach((b,i)=>zip.file(`CCTV-Repair-${safeTicket()}-page-${i+1}.png`,b))
      blob=await zip.generateAsync({type:'blob'})
      name=`CCTV-Repair-${safeTicket()}.zip`
    }
    const url=URL.createObjectURL(blob),a=document.createElement('a')
    a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove()
    setTimeout(()=>URL.revokeObjectURL(url),1500)
  }catch(error){window.alert('บันทึกรูปไม่สำเร็จ: '+error.message)}
  finally{setImageBusy(false)}
}
const downloadRepairPdf = async () => {
  if(imageBusy||lineShareLock.current)return
  initialActionStarted.current=true
  lineShareLock.current=true;setImageBusy(true);setLineStatus('')
  try{
    const papers=getRepairPapers()
    const {jsPDF}=await import('jspdf')
    const pdf=new jsPDF({orientation:'portrait',unit:'mm',format:'a4',compress:true})
    for(let i=0;i<papers.length;i++){
      setPdfProgress('กำลังสร้าง PDF '+(i+1)+'/'+papers.length)
      const blob=await createRepairImage(papers[i])
      if(i)pdf.addPage('a4','portrait')
      pdf.addImage(new Uint8Array(await blob.arrayBuffer()),'PNG',0,0,210,297,undefined,'FAST')
    }
    pdf.save('CCTV-Repair-'+safeTicket()+'.pdf')
    setLineStatus('สร้างไฟล์ PDF แล้ว')
  }catch(e){setLineStatus('ดาวน์โหลด PDF ไม่สำเร็จ: '+(e?.message||'เกิดข้อผิดพลาด'))}
  finally{lineShareLock.current=false;setImageBusy(false);setPdfProgress('')}
}
const copyRepairImage = async (paper,page) => {
  if(imageBusy)return
  if(!navigator.clipboard?.write||typeof ClipboardItem==='undefined'){
    window.alert('เบราว์เซอร์นี้ไม่รองรับการคัดลอกรูป');return
  }
  setImageBusy(true)
  try{
    if(!paper)throw new Error('ไม่พบหน้าที่เลือก')
    const job=createRepairImage(paper);job.catch(()=>{})
    await navigator.clipboard.write([new ClipboardItem({'image/png':job})])
    window.alert('คัดลอกหน้า '+page+' สำเร็จ เปิด LINE แล้ววางได้เลย')
  }catch(e){window.alert('คัดลอกไม่สำเร็จ: '+e.message)}
  finally{setImageBusy(false)}
}


// VSS_REPAIR_SHARE_V11 — desktop JPEG-only Flex.
const shareArgs = onProgress => ({
  order,kinds:['order',...(hasPhotoReport?['technician']:[]),...(hasCenterReport?['center']:[])],
  papers:getRepairPapers(),render:createRepairImage,onProgress,
  pictureIds:[...photoReport.before.map(p=>['before',p.id,p.storage_path,p.width,p.height]),
    ...photoReport.after.map(p=>['after',p.id,p.storage_path,p.width,p.height]),
    ...centerReport.photos.map(p=>['center',p.id,p.storage_path,p.width,p.height])]
})
const shareRepairLine = async () => {
  if(imageBusy||lineShareLock.current)return
  initialActionStarted.current=true
  lineShareLock.current=true;setImageBusy(true);setLineStatus('')
  setLineProgress('กำลังเชื่อมต่อ LINE...')
  try{
    const result=await shareRepairDesktopV11(shareArgs(setLineProgress))
    if(result==='accepted')setLineStatus('LINE รับคำสั่งแชร์แล้ว กรุณาตรวจสอบในแชต')
    else if(result==='not-confirmed')setLineStatus('LINE ไม่ได้ยืนยันการส่ง')
  }catch(e){
    setLineStatus('แชร์ LINE ไม่สำเร็จ: '+String(e?.message||e).replace(/https?:[^\s]+/g,'[URL]').slice(0,500))
  }finally{lineShareLock.current=false;setLineProgress('');setImageBusy(false)}
}

  // Auto-run only once after the ordinary saved report and all evidence have loaded.
  useEffect(()=>{
    if(!initialOrder||initialActionStarted.current||!['pdf','line'].includes(initialAction)
      ||imageBusy||reportLoading||reportError||loadingSavedOrder||(isClosed&&(!savedOrder||savedOrderError)))return
    if(!paperRef.current||(hasPhotoReport&&!photoPaperRef.current)||(hasCenterReport&&!centerPaperRef.current))return
    initialActionStarted.current=true
    if(initialAction==='pdf')void downloadRepairPdf()
    else void shareRepairLine()
  })

  if(!initialOrder)return null
  return createPortal(
    <div
      className="rp-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="พรีวิวใบแจ้งซ่อม CCTV"
    >
      {/* =====================================
          TOOLBAR
      ===================================== */}

      {/* VSS_REPAIR_PHOTOS_V2 — grouped responsive toolbar */}
      <div className="rp-toolbar rp-toolbar-v2">
        <div className="rp-toolbar-heading">
          <div className="rp-toolbar-copy">
            <strong>พรีวิวใบแจ้งซ่อม A4</strong>
            <small>
              {reportError
                ? `โหลดภาพรายงานไม่สำเร็จ: ${reportError}`
                : reportLoading
                  ? 'กำลังโหลดภาพประกอบรายงาน...'
                  : savedOrderError
                    ? `โหลดผลซ่อมไม่สำเร็จ: ${savedOrderError}`
                    : loadingSavedOrder
                      ? 'กำลังโหลดผลซ่อมล่าสุด...'
                      : imageBusy ? 'กำลังสร้างภาพ...' : `เอกสาร ${pageCount} หน้า`}
            </small>
          </div>
          <button type="button" className="rp-v2-close" disabled={imageBusy} onClick={onClose} aria-label="ปิดพรีวิว">
            <X size={18} /> ปิด
          </button>
        </div>

        <div className="rp-toolbar-actions rp-v2-actions">
          <div className="rp-v2-group rp-v2-copy-group" aria-label="คัดลอกภาพรายงาน">
            <button type="button" className="rp-copy-image-button"
              onClick={()=>copyRepairImage(paperRef.current,1)}
              disabled={imageBusy||loadingSavedOrder||(isClosed&&(!savedOrder||!!savedOrderError))}>
              <Copy size={16}/> คัดลอกหน้า 1
            </button>
            {hasPhotoReport&&<button type="button" className="rp-copy-image-button"
              onClick={()=>copyRepairImage(photoPaperRef.current,2)}
              disabled={imageBusy||reportLoading||!!reportError||loadingSavedOrder||(isClosed&&(!savedOrder||!!savedOrderError))}>
              <Copy size={16}/> คัดลอกหน้า 2 (ช่าง)
            </button>}
            {hasCenterReport&&<button type="button" className="rp-copy-image-button"
              onClick={()=>copyRepairImage(centerPaperRef.current,hasPhotoReport?3:2)}
              disabled={imageBusy||reportLoading||!!reportError||loadingSavedOrder||(isClosed&&(!savedOrder||!!savedOrderError))}>
              <Copy size={16}/> คัดลอกหน้า {hasPhotoReport?3:2} (สภ.)
            </button>}
          </div>
          <div className="rp-v2-group rp-v2-export-group" aria-label="ส่งออกเอกสาร">
            <button type="button" className="rp-share-image-button" onClick={shareRepairLine}
              disabled={imageBusy||reportLoading||!!reportError||loadingSavedOrder||(isClosed&&(!savedOrder||!!savedOrderError))}>
              <Share2 size={16}/> {lineProgress||'แชร์ LINE คอม'}
            </button>
            <button type="button" className="rp-save-image-button" onClick={saveRepairImagePng}
              disabled={imageBusy||reportLoading||!!reportError||loadingSavedOrder||(isClosed&&(!savedOrder||!!savedOrderError))}>
              <ImageDown size={16}/> {pageCount>1?'บันทึก ZIP':'บันทึก PNG'}
            </button>
            <button type="button" className="rp-print-button" onClick={downloadRepairPdf}
              disabled={imageBusy||reportLoading||!!reportError||loadingSavedOrder||(isClosed&&(!savedOrder||!!savedOrderError))}>
              <ImageDown size={16}/> {pdfProgress||'ดาวน์โหลด PDF'}
            </button>
            <button type="button" className="rp-print-button" onClick={exportOnePagePdf}
              disabled={imageBusy||reportLoading||!!reportError||loadingSavedOrder||(isClosed&&(!savedOrder||!!savedOrderError))}>
              <Printer size={16}/> พิมพ์ / PDF
            </button>
          </div>
          <a className="rp-external-browser-button"
            href={(()=>{const url=new URL(window.location.href);url.searchParams.set('openExternalBrowser','1');return url.toString()})()}
            target="_blank" rel="noopener noreferrer" title="เปิดในเบราว์เซอร์">
            <ExternalLink size={16}/> เปิดเบราว์เซอร์
          </a>
        </div>
        {lineStatus&&<small role="status" style={{color:'#e2e8f0'}}>{lineStatus}</small>}
      </div>

      {/* =====================================
          A4 PAPER
      ===================================== */}

      <div className="rp-scroll">
        <article ref={paperRef} className="rp-paper">

          {/* =====================================
              DOCUMENT HEADER
          ===================================== */}

          <header className="rp-doc-header">
            <div className="rp-doc-brand">
              <img
                className="rp-doc-logo"
                src={visionLogo}
                alt="VISION AND SECURITY SYSTEM"
                />

              <div className="rp-doc-title">
                <h1>
                  ใบแจ้งซ่อมระบบกล้องโทรทัศน์วงจรปิด
                </h1>

                <p>โครงการติดตั้งระบบป้องกันความปลอดภัยในเขตเมือง ระยะที่ 2 
                <br /> ด้วยระบบกล้องโทรทัศน์ วงจรปิด ( CCTV ) ในพื้นที่ 6 อำเภอ</p>

                
              </div>
            </div>

            <div className="rp-doc-meta">
              <div>
                <b>เลขที่ใบงาน</b>

                <span>
                  {order.ticket_no ||
                    `ฉบับร่าง #${order.id}`}
                </span>
              </div>

              <div>
                <b>ศูนย์ผู้แจ้ง</b>

                <span>
                  {order.center_name_snapshot || '-'}
                </span>
              </div>

              {order.status !== 'draft' && (
                <>
                  <div>
                    <b>วันที่รายงาน</b>
                    <span>{submitted.date || '-'}</span>
                  </div>

                  <div>
                    <b>เวลาที่รายงาน</b>
                    <span>
                      {submitted.time ? `${submitted.time} น.` : '-'}
                    </span>
                  </div>
                </>
              )}
            </div>
          </header>

          {/* =====================================
              SECTION 1
              REPORTER INFORMATION
          ===================================== */}

          <h2
            className="rp-section-title"
            style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
            }}
            >
            <span>1. ข้อมูลการแจ้งซ่อม</span>

            <span
                style={{
                fontSize: '9px',
                fontWeight: 600,
                color: '#64748b',
                whiteSpace: 'nowrap',
                }}
            >
                {SHIFT_LABELS[order.shift] || '-'}
                {' · '}
                สถานะ: {STATUS_LABELS[order.status] || order.status || '-'}
            </span>
            </h2>

          <div className="rp-info-grid">
            <div>
              <b>ผู้แจ้งซ่อม</b>
              <span>{reporterName}</span>
            </div>

            <div>
              <b>เบอร์โทรศัพท์</b>

              <span>
                {formatMemberPhone(order.reporter_phone)
                  || order.reporter_phone || '-'}
              </span>
            </div>

            <div>
              <b>วันที่กล้องดับ</b>

              <span>
                {formatDateBE(order.outage_date)}
              </span>
            </div>

            <div>
              <b>เวลาที่กล้องดับ</b>

              <span>
                {order.outage_time
                  ? `${String(order.outage_time).slice(0, 5)} น.`
                  : '-'}
              </span>
            </div>
          </div>

          {/* =====================================
              SECTION 2
              FIXED UNIT COLLECTION

              1-4 = FULL WIDTH + IP
              5+  = COMPACT GRID, NO IP
          ===================================== */}

          <h2 className="rp-section-title">
            2. รายการกล้องวงจรปิดที่ขัดข้อง
          </h2>

          <div
            className="rp-summary"
            style={{
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                columnGap: '8mm',
                rowGap: '1mm',
            }}
            >
            <span>
                จำนวน {unitCount} ตู้/ด่าน
                {' · '}
                กล้องขัดข้องรวม {totalDown} ตัว
            </span>

            {unitCount > 0 && (
                <span>
                พิกัดกล้องตู้แรก : {firstCameraCoordinates}
                </span>
            )}
            </div>

          <div
            className={[
            'rp-unit-collection',
            wideUnits
                ? 'rp-units-wide'
                : 'rp-units-compact',
            unitColumns >= 4 ? 'rp-units-tight' : '',
            ].filter(Boolean).join(' ')}
            style={{
            '--rp-unit-columns': unitColumns,
            '--rp-unit-rows': unitRows,
            '--rp-unit-height': '52mm',
            }}
          >
            {unitCount === 0 ? (
              <div className="rp-units-empty">
                ยังไม่มีรายการตู้หรือด่านในใบแจ้งซ่อม
              </div>
            ) : (
              safeUnits.map((unit, unitIndex) => {
                // IP จาก Snapshot ที่บันทึกไว้กับใบงาน
                const offlineIps = [
                  ...new Set(
                    (
                      Array.isArray(unit.camera_snapshot)
                        ? unit.camera_snapshot
                        : []
                    )
                      .map(camera =>
                        String(camera?.ip || '').trim()
                      )
                      .filter(Boolean)
                  ),
                ]

                return (
                  <div
                    className="rp-mini-unit"
                    key={
                      unit.id ??
                      `${unit.network_type}-${unit.unit_label}-${unitIndex}`
                    }
                  >
                    {/* ชื่อ / พิกัด / สถานะ / จำนวนดับ */}

                    <div className="rp-mini-unit-top">
                      <div className="rp-mini-unit-left">
                        
                        <strong
                          style={
                            String(unit.unit_label || '').length >
                            (unitColumns >= 7 ? 12 : 22)
                              ? {
                                  fontSize:
                                    String(unit.unit_label || '').length > 26
                                      ? '6.5px'
                                      : '7.5px',
                                  lineHeight: 1.05,
                                  overflowWrap: 'anywhere',
                                }
                              : undefined
                          }
                        >
                          {unitIndex + 1}.{' '}
                          {unit.unit_label || '-'}
                        </strong>


                        {unitColumns < 7 && (
                        <span className="rp-mini-unit-coordinate">
                            พิกัด: {unit.latitude ?? '-'},
                            {' '}
                            {unit.longitude ?? '-'}
                        </span>
                        )}
                      </div>

                      <div className="rp-mini-unit-right">
                        {unitColumns < 6 && (
                            <span className="rp-mini-unit-condition">
                                {unit.network_type === 'checkpoint'
                                ? 'กล้องด่าน'
                                : 'กล้องทั่วไป'}

                                {' · '}

                                {unit.full_outage
                                ? 'ดับทั้งตู้'
                                : 'ดับบางกล้อง'}
                            </span>
                            )}

                        <span className="rp-mini-unit-down">
                            ดับ {unit.down_camera_count ?? 0} ตัว
                        </span>
                      </div>
                    </div>

                    {/* IP เฉพาะ 1-4 ตู้ */}

                    {wideUnits && (
                      <div className="rp-mini-unit-ips">
                        <b>IP :</b>{' '}

                        {offlineIps.length > 0
                          ? offlineIps.join(', ')
                          : '-'}
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>

          {/* =====================================
              SECTION 3
              REPAIR RESULT
          ===================================== */}

          <h2 className="rp-section-title">
            3. ผลการดำเนินการของเจ้าหน้าที่
          </h2>

          <table className="rp-result-table">
            <tbody>
              {/* ปัญหาที่พบ */}

              <tr>
                <td>
                  <strong>ปัญหาที่พบ :</strong>
                  {' '}
                  {isClosed
                    ? (order.repair_problem_found || order.repair_cause || '-')
                    : (order.repair_cause || '')}
                </td>
              </tr>

              {/* วิธีการแก้ไข */}

              <tr>
                <td>
                  <strong>วิธีการแก้ไข :</strong>
                  {' '}
                  {isClosed
                    ? (order.repair_fix_method || order.repair_result || '-')
                    : (order.repair_result || '')}
                </td>
              </tr>

              {/* จำนวนกล้อง เว้นว่างให้กรอกเอง */}

              <tr>
                <td>
                  
                  <div className="rp-result-numbers">
                    <div>
                      <strong>จำนวนกล้องดับ :</strong>{' '}
                      {isClosed ? (order.repair_down_count ?? '-') : ''}
                    </div>

                    <div>
                      <strong>ใช้งานได้ :</strong>{' '}
                      {isClosed ? (order.repair_usable_count ?? '-') : ''}
                    </div>

                    <div>
                      <strong>ใช้งานไม่ได้ :</strong>{' '}
                      {isClosed ? (order.repair_unusable_count ?? '-') : ''}
                    </div>

                    <div>
                      <strong>เนื่องจาก :</strong>{' '}
                      {isClosed ? (order.repair_unusable_reason || '') : ''}
                    </div>
                  </div>

                </td>
              </tr>

              {/* วันที่และเวลา */}

              <tr>
                <td>
                  <div className="rp-result-date">
                    <div>
                      <strong>
                        วันที่ดำเนินการเสร็จ :
                      </strong>
                      {' '}
                      {completed.date}
                    </div>

                    <div>
                      <strong>เวลา :</strong>
                      {' '}
                      {completed.time}
                    </div>
                  </div>
                </td>
              </tr>

              {/* SLA */}

              <tr>
                <td>
                  
                  <div className="rp-result-sla">
                    <div className="rp-sla-options">
                      <strong>SLA :</strong>

                      <span>
                        <i
                          className="rp-checkbox"
                          style={{
                            fontStyle: 'normal',
                            textAlign: 'center',
                            lineHeight: '3mm',
                          }}
                        >
                          {isClosed && order.repair_sla_exceeded === false ? '✓' : ''}
                        </i>
                        ไม่เกิน
                      </span>

                      <span>
                        <i
                          className="rp-checkbox"
                          style={{
                            fontStyle: 'normal',
                            textAlign: 'center',
                            lineHeight: '3mm',
                          }}
                        >
                          {isClosed && order.repair_sla_exceeded === true ? '✓' : ''}
                        </i>
                        เกิน
                      </span>
                    </div>

                    <div>
                      <strong>เนื่องจาก :</strong>{' '}
                      {isClosed ? (order.repair_sla_reason || '') : ''}
                    </div>
                  </div>

                </td>
              </tr>
            </tbody>
          </table>

          {/* =====================================
              SECTION 4
              EQUIPMENT TABLE
          ===================================== */}

          <h2 className="rp-section-title">
            4. สาเหตุ/อุปกรณ์เสีย (จำนวน)
          </h2>

          <table className="rp-equipment-table">
            <colgroup>
              <col style={{ width: '25%' }} />
              <col style={{ width: '10%' }} />
              <col style={{ width: '15%' }} />
              <col style={{ width: '25%' }} />
              <col style={{ width: '25%' }} />
            </colgroup>

            <thead>
              <tr>
                <th>อุปกรณ์</th>
                <th>เสีย</th>
                <th>ค้าง/Reset</th>
                <th>S/N เสีย</th>
                <th>S/N ใหม่</th>
              </tr>
            </thead>

            <tbody>
              {equipmentRows.map(row => (
                <tr key={row.name}>
                  <td>{row.name}</td>
                  <td>{row.failed}</td>
                  <td>{row.reset}</td>
                  <td>{row.oldSn}</td>
                  <td>{row.newSn}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* =====================================
              TECHNICIAN
          ===================================== */}

          
            
          <div className="rp-tech-inline">
            <div className="rp-tech-name">
              <span>ผู้ปฏิบัติงาน:</span>
              {isClosed
                ? <b>{order.technician_names || '-'}</b>
                : <i />}
            </div>

            <div className="rp-tech-phone">
              <span>โทร:</span>
              {isClosed
                ? (
                  <b>
                    {formatMemberPhone(order.technician_phone)
                      || order.technician_phone || '-'}
                  </b>
                )
                : <i />}
            </div>

            <strong className="rp-tech-team">
              {technicianTeam}
            </strong>
          </div>



        </article>
        {hasPhotoReport && !photoReport.loading && !photoReport.error && (
          <RepairPhotoReport paperRef={photoPaperRef} order={order} submitted={submitted}
            before={photoReport.before} after={photoReport.after} />
        )}
        {hasCenterReport&&!centerReport.loading&&!centerReport.error&&!photoReport.loading&&(
          <CenterEvidenceReport paperRef={centerPaperRef} order={order} submitted={submitted}
            photos={centerReport.photos} pageNumber={hasPhotoReport?3:2}/>
        )}
      </div>
    </div>,
    document.body
  )
}
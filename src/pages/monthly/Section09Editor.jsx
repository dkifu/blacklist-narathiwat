
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'

import JSZip from 'jszip'

import { Archive } from 'libarchive.js'


import * as pdfjs from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import html2canvas from 'html2canvas'
import { supabase } from '../../lib/supabase'
import './Section09Editor.css'

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker


Archive.init({
  workerUrl: `${import.meta.env.BASE_URL}libarchive/worker-bundle.js`,
})


const BUCKET = 'monthly-section09-assets'

const SLOTS = ['doc1', 'doc2', 'cctv1', 'cctv2']

const MONTHS = [
  '',
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
]

const pad = x => String(x).padStart(2, '0')

const numberOf = (y, m) =>
  Number(y) * 12 + Number(m)

const sortThai = (a, b) =>
  a.localeCompare(b, 'th', { numeric: true })

// ========================================
// IMAGE COMPRESSION
// ========================================

function toBlob(canvas, quality = 0.84) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      blob =>
        blob
          ? resolve(blob)
          : reject(new Error('แปลงภาพไม่สำเร็จ')),
      'image/webp',
      quality
    )
  })
}

async function optimizePhoto(file) {
  const bitmap = await createImageBitmap(file)

  try {
    const ratio = Math.min(
      1,
      1400 / bitmap.width,
      1100 / bitmap.height
    )

    const canvas = document.createElement('canvas')

    canvas.width = Math.max(
      1,
      Math.round(bitmap.width * ratio)
    )

    canvas.height = Math.max(
      1,
      Math.round(bitmap.height * ratio)
    )

    const ctx = canvas.getContext('2d', {
      alpha: false,
    })

    ctx.fillStyle = '#fff'
    ctx.fillRect(
      0,
      0,
      canvas.width,
      canvas.height
    )

    ctx.drawImage(
      bitmap,
      0,
      0,
      canvas.width,
      canvas.height
    )

    const blob = await toBlob(canvas)

    canvas.width = canvas.height = 0

    return blob
  } finally {
    bitmap.close()
  }
}

// ========================================
// PDF -> OPTIMIZED IMAGES
// ========================================

// SECTION09_PDF_FIRST_TWO_V1
function s09Error(err) {
  console.warn('Section09 diagnostic:', err)
  const raw = String(err?.message || err || '')
  if (/password|encrypted/i.test(raw)) return 'PDF มีรหัสผ่าน กรุณาใช้ไฟล์ที่เปิดอ่านได้'
  if (/invalid pdf|invalidpdf|missing pdf|formaterror|pdf structure/i.test(raw)) return 'ไฟล์ PDF ไม่ถูกต้องหรือเสียหาย กรุณาตรวจสอบไฟล์ต้นฉบับ'
  if (/row.level security|permission denied|not authorized|forbidden/i.test(raw)) return 'ไม่มีสิทธิ์เข้าถึงข้อมูลหรือไฟล์ของศูนย์นี้'
  if (/failed to fetch|networkerror|network request|timeout|timed out/i.test(raw)) return 'ติดต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาตรวจสอบเครือข่ายและเปิดรายงานใหม่ก่อนลองอีกครั้ง'
  if (/payload too large|file.*too large|size limit/i.test(raw)) return 'ไฟล์ภาพมีขนาดเกินที่ระบบจัดเก็บรองรับ'
  if (/object not found|not found/i.test(raw)) return 'ไม่พบไฟล์หรือข้อมูลที่ต้องการ กรุณาตรวจสอบไฟล์ต้นฉบับ'
  if (/[\u0e00-\u0e7f]/.test(raw)) return raw
  return 'ดำเนินการไม่สำเร็จ กรุณาตรวจสอบข้อมูลและติดต่อผู้ดูแลระบบหากยังพบปัญหา'
}
const s09LongPdf = item => Number(item?.pdf_page_count || 0) > 2
const s09PdfNeedsReview = item => s09LongPdf(item) && !item.pdf_reviewed_at

async function pdfToImages(pdfBytes) {
  const task = pdfjs.getDocument({
    data: pdfBytes,
  })

  const pdf = await task.promise

  try {
    if (pdf.numPages < 1) {
      throw new Error('ไม่พบหน้าเอกสารใน PDF ใบคำร้อง')
    }
    const totalPages = pdf.numPages

    const images = []

    for (let i = 1; i <= Math.min(totalPages, 2); i++) {
      const page = await pdf.getPage(i)

      const base = page.getViewport({
        scale: 1,
      })

      const viewport = page.getViewport({
        scale: Math.min(
          2.8,
          2200 / base.height
        ),
      })

      const canvas = document.createElement('canvas')

      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)

      const ctx = canvas.getContext('2d', {
        alpha: false,
      })

      ctx.fillStyle = '#fff'
      ctx.fillRect(
        0,
        0,
        canvas.width,
        canvas.height
      )

      await page.render({
        canvasContext: ctx,
        viewport,
      }).promise

      images.push(
        await toBlob(canvas, 0.88)
      )

      canvas.width = canvas.height = 0

      page.cleanup()
    }

    return { images, totalPages }
    } finally {
        await task.destroy()
    }
}

// ========================================
// READ ZIP AND GROUP CASES
// ========================================


async function readCaseArchive(file) {
  const MAX_ARCHIVE_SIZE = 250 * 1024 * 1024
  const MAX_ENTRIES = 500
  const MAX_EXTRACTED_SIZE = 400 * 1024 * 1024

  if (file.size > MAX_ARCHIVE_SIZE) {
    throw new Error('ไฟล์บีบอัดต้องไม่เกิน 250 MB')
  }

  const extension = file.name
    .split('.')
    .pop()
    .toLowerCase()

  if (!['zip', 'rar', '7z'].includes(extension)) {
    throw new Error('รองรับเฉพาะ ZIP, RAR และ 7Z')
  }

  const entries = []
  let knownSize = 0

  const addEntry = (path, getBlob, size = 0) => {
    const cleanPath = path
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')

    const parts = cleanPath.split('/')

    if (
      parts.length < 2 ||
      parts.some(part =>
        !part ||
        part.startsWith('.') ||
        part === '__MACOSX'
      ) ||
      !/\.(pdf|png|jpe?g|webp)$/i.test(cleanPath)
    ) {
      return
    }

    if (entries.length >= MAX_ENTRIES) {
      throw new Error('ไฟล์ภายในมากเกิน 500 รายการ')
    }

    knownSize += size

    if (knownSize > MAX_EXTRACTED_SIZE) {
      throw new Error(
        'ขนาดไฟล์ที่แตกแล้วเกิน 400 MB'
      )
    }

    entries.push({
      path: cleanPath,
      fileName: parts[parts.length - 1],
      getBlob,
    })
  }

  if (extension === 'zip') {
    // ใช้ JSZip เดิมสำหรับไฟล์ ZIP
    const zip = await JSZip.loadAsync(file)

    for (const entry of Object.values(zip.files)) {
      if (entry.dir) continue

      addEntry(
        entry.name,
        () => entry.async('blob'),
        entry._data?.uncompressedSize || 0
      )
    }
  } else {
    // RAR / 7Z ใช้ Libarchive WebAssembly
    const archive = await Archive.open(file)

    if (await archive.hasEncryptedData() === true) {
      throw new Error(
        'ไฟล์ RAR/7Z ที่ใส่รหัสผ่านยังไม่รองรับ'
      )
    }

    const tree = await archive.extractFiles()

    // Libarchive คืนค่าเป็น File Tree
    const walk = (node, parent = '') => {
      for (const [name, value] of Object.entries(node)) {
        const path = parent
          ? `${parent}/${name}`
          : name

        if (value instanceof Blob) {
          addEntry(
            path,
            async () => value,
            value.size
          )
        } else if (
          value &&
          typeof value === 'object'
        ) {
          walk(value, path)
        }
      }
    }

    walk(tree)
  }

  const groups = new Map()

  for (const entry of entries) {
    const folder = entry.path
      .split('/')
      .slice(0, -1)
      .join('/')

    if (!groups.has(folder)) {
      groups.set(folder, [])
    }

    groups.get(folder).push(entry)
  }

  if (
    groups.size === 0 ||
    groups.size > 100
  ) {
    throw new Error(
      'ไม่พบโฟลเดอร์เคส หรือมีเกิน 100 เคส'
    )
  }

  const result = []

  for (const [folder, files] of
    [...groups].sort((a, b) =>
      sortThai(a[0], b[0])
    )
  ) {
    const pdfs = files.filter(
      entry => /\.pdf$/i.test(entry.fileName)
    )

    const photos = files
      .filter(entry =>
        /\.(png|jpe?g|webp)$/i.test(entry.fileName)
      )
      .sort((a, b) =>
        sortThai(a.fileName, b.fileName)
      )

    // ไฟล์ขาดได้ แต่ไฟล์เกินต้องแจ้ง
    // เพื่อไม่ให้เลือกผิดหรือทิ้งภาพโดยไม่รู้ตัว
    if (pdfs.length > 1) {
      throw new Error(
        `เคส ${folder} พบ PDF มากกว่า 1 ไฟล์`
      )
    }

    if (photos.length > 2) {
      throw new Error(
        `เคส ${folder} พบภาพมากกว่า 2 ไฟล์`
      )
    }

    const pdf = pdfs[0] || null

    // ไม่มี PDF ให้ใช้ชื่อโฟลเดอร์เป็นชื่อเคส
    const title = pdf
      ? pdf.fileName.replace(/\.pdf$/i, '')
      : folder.split('/').pop()

    result.push({
      folder,
      title,
      pdf,
      photos,
    })
  }

  return result
}

// ตรวจไฟล์ที่ยังขาด โดยอิง Path จริง
function getMissingSlots(item) {
  const paths = item?.paths || {}
  const missing = []

  if (!paths.doc1) {
    missing.push('PDF')
  }

  if (!paths.cctv1) {
    missing.push('ภาพ CCTV 1')
  }

  if (!paths.cctv2) {
    missing.push('ภาพ CCTV 2')
  }

  return missing
}


// ========================================
// REPORT PAGE TEMPLATE
// ========================================

function CasePaper({
  item,
  images,
  center,
  month,
  year,
}) {
  return (
    <div className="s09-paper">
      <div className="s09-paper-top">
        <strong>
          ใบคำร้องขอดูภาพและภาพประกอบ
        </strong>

        <span>
          ประจำเดือน {MONTHS[Number(month)]} {year}
          {' • '}
          {center?.name || 'ศูนย์กล้องวงจรปิด'}
        </span>
      </div>

      <div className="s09-paper-title">
        {item?.title || 'ไม่มีชื่อเหตุการณ์'}
      </div>

      <div className="s09-paper-columns">
        <div
          className={`s09-docs ${
            images?.doc2 ? '' : 'one-doc'
          }`}
        >
          {['doc1', 'doc2']
            .filter(
              slot =>
                slot === 'doc1' ||
                images?.doc2
            )
            .map(slot => (
              <div className="s09-doc" key={slot}>
                {images?.[slot] ? (
                  <img
                    src={images[slot]}
                    alt="ใบคำร้อง"
                  />
                ) : (
                  <span>ไม่มีภาพเอกสาร</span>
                )}
              </div>
            ))}
        </div>

        <div className="s09-cctvs">
          {['cctv1', 'cctv2'].map(slot => (
            <div className="s09-cctv" key={slot}>
              {images?.[slot] ? (
                <img
                  src={images[slot]}
                  alt="ภาพจากกล้อง CCTV"
                />
              ) : (
                <span>ไม่มีภาพ CCTV</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ========================================
// MAIN EDITOR
// ========================================

const Section09Editor = forwardRef(
  function Section09Editor({
    report,
    center,
    month,
    year,
    canEdit = false,
    onDataChange,
  sctAggregate,
  }, ref) {

    const centerId = Number(center?.id)

    const [cases, setCases] = useState([])
    const [selectedId, setSelectedId] = useState(null)
    const [openedId, setOpenedId] = useState(null)
    const [preview, setPreview] = useState({})
    const [exportItem, setExportItem] = useState(null)

    const [ready, setReady] = useState(false)
    const [busy, setBusy] = useState(false)

    const [message, setMessage] = useState('')
    const [fileIssue, setFileIssue] = useState(null)
    const [previewIdentity, setPreviewIdentity] = useState('')
    const [progress, setProgress] = useState('')

    const [scale, setScale] = useState(1)

    const savedAtRef = useRef(null)
    const exportPageRef = useRef(null)
    const previewWrapRef = useRef(null)
    const zipInputRef = useRef(null)

    const selected =
      cases.find(c => c.id === selectedId) ||
      cases[0]

    // V5: current case in the existing preview (not a new report page)
    const selectedIndex = selected
      ? cases.findIndex(item => item.id === selected.id)
      : -1

    // ====================================
    // SUPABASE STORAGE
    // ====================================

    async function imageData(path) {
      if (!path) return ''

      const { data, error } = await supabase
        .storage
        .from(BUCKET)
        .download(path)

      if (error) throw error

      return new Promise((resolve, reject) => {
        const reader = new FileReader()

        reader.onload = () =>
          resolve(reader.result)

        reader.onerror = () =>
          reject(
            new Error('อ่านข้อมูลภาพไม่สำเร็จ')
          )

        reader.readAsDataURL(data)
      })
    }

    async function loadImages(paths) {
      const entries = await Promise.all(
        SLOTS.map(async slot => [
          slot,
          await imageData(paths?.[slot]),
        ])
      )

      return Object.fromEntries(entries)
    }

    async function deletePaths(paths) {
      const clean = [
        ...new Set(paths.filter(Boolean)),
      ]

      for (
        let i = 0;
        i < clean.length;
        i += 100
      ) {
        const { error } = await supabase
          .storage
          .from(BUCKET)
          .remove(clean.slice(i, i + 100))

        if (error) throw error
      }
    }

    async function upload(blob, prefix, slot) {
      const extension =
        blob.type === 'image/webp'
          ? 'webp'
          : 'png'

      const path =
        `${prefix}/${slot}.${extension}`

      const { error } = await supabase
        .storage
        .from(BUCKET)
        .upload(path, blob, {
          contentType: blob.type,
          cacheControl: '3600',
          upsert: false,
        })

      if (error) throw error

      return path
    }

    // ====================================
    // LOAD SAVED CASES
    // ====================================

    useEffect(() => {
      let active = true

      setReady(false)
      setCases([])
      setFileIssue(null)
      setPreviewIdentity('')
      setPreview({})
      setSelectedId(null)
      setOpenedId(null)

      savedAtRef.current = null

      if (sctAggregate) {
        const aggregate = sctAggregate.sections[9]
        const items = aggregate?.cases || []
        setCases(items)
        setSelectedId(items[0]?.id || null)
        setReady(true)
        return () => { active = false }
      }

      if (!report?.id || !centerId) {
        setReady(true)

        return () => {
          active = false
        }
      }

      ;(async () => {
        const { data, error } = await supabase
          .from('monthly_report_section09_months')
          .select('cases, updated_at')
          .eq('center_id', centerId)
          .eq('report_year', Number(year))
          .eq('report_month', Number(month))
          .maybeSingle()

        if (!active) return

        if (error) {
          setMessage(s09Error(error))
        } else {
          const items = data?.cases || []

          savedAtRef.current =
            data?.updated_at || null

          setCases(items)

          setSelectedId(
            items[0]?.id || null
          )
        }

        setReady(true)
      })()

      return () => {
        active = false
      }
    }, [report?.id, centerId, month, year, sctAggregate])

    // ====================================
    // LOAD CURRENT PREVIEW IMAGES
    // ====================================

    useEffect(() => {
      let active = true

      setPreview({})
      setPreviewIdentity('')

      if (selected?.paths) {
        loadImages(selected.paths)
          .then(urls => {
            if (active) {
              setPreview(urls)
              setPreviewIdentity(JSON.stringify([selected.id, selected.paths.doc1, selected.paths.doc2]))
            }
          })
          .catch(err => {
            if (active) {
              setMessage(
                `โหลดภาพไม่สำเร็จ: ${s09Error(err)}`
              )
            }
          })
      }

      return () => {
        active = false
      }
    }, [
      selected?.id,
      selected?.paths?.doc1,
      selected?.paths?.doc2,
      selected?.paths?.cctv1,
      selected?.paths?.cctv2,
    ])

    // ====================================
    // RESPONSIVE PREVIEW
    // ====================================

    useEffect(() => {
      const node = previewWrapRef.current

      if (!node) return

      const resize = () => {
        setScale(
          Math.min(
            1,
            Math.max(
              0.2,
              (node.clientWidth - 24) / 1120
            )
          )
        )
      }

      const observer =
        new ResizeObserver(resize)

      observer.observe(node)
      resize()

      return () =>
        observer.disconnect()
    }, [ready, canEdit])

    // ====================================
    // SAVE VIA TRANSACTION
    // ====================================

    async function commit(
      nextCases,
      replace,
      newPaths = []
    ) {
      try {
        const { data, error } = await supabase
          .rpc('section09_save_month', {
            p_center_id: centerId,
            p_report_year: Number(year),
            p_report_month: Number(month),
            p_cases: nextCases,
            p_replace: replace,
            p_expected_at:
              replace
                ? null
                : savedAtRef.current,
          })

        if (error) throw error

        savedAtRef.current = data.updated_at

        setCases(nextCases)

        setSelectedId(previous =>
          nextCases.some(c => c.id === previous)
            ? previous
            : (nextCases[0]?.id || null)
        )

        setMessage('บันทึกข้อมูลเรียบร้อยแล้ว')

        onDataChange?.()

        try {
          await deletePaths(
            data.removed_paths || []
          )
        } catch (cleanupError) {
          console.warn(
            'Section09 cleanup:',
            cleanupError
          )

          setMessage(
            'บันทึกแล้ว แต่ลบภาพเก่าบางไฟล์ไม่สำเร็จ กรุณาแจ้งผู้ดูแลระบบตรวจสอบพื้นที่จัดเก็บ'
          )
        }
      } catch (err) {
        if (newPaths.length) {
          try {
            await deletePaths(newPaths)
          } catch (cleanupError) {
            console.warn(cleanupError)
          }
        }

        throw err
      }
    }

    // ====================================
    // BULK IMPORT ZIP
    // ====================================

    async function handleZip(file) {
      if (!file || !canEdit || busy) return

      setBusy(true)
      setMessage('')

      const uploaded = []

      try {
        

        setProgress('กำลังตรวจ ZIP...')

        
        const groups = await readCaseArchive(file)


        const batch = crypto.randomUUID()
        const nextCases = []

        for (
          let i = 0;
          i < groups.length;
          i++
        ) {
          const group = groups[i]

          setProgress(
            `กำลังแปลง/อัปโหลดเคส ${i + 1} / ${groups.length}: ${group.title}`
          )

          
            // PDF อาจไม่มีในบางเคส
            let docs = []
            let pdfPageCount = null

            if (group.pdf) {
            const pdfBlob = await group.pdf.getBlob()

            if (pdfBlob.size > 25 * 1024 * 1024) {
                throw new Error(
                `PDF เคส ${group.title} ต้องไม่เกิน 25 MB`
                )
            }

            try {
              const rendered = await pdfToImages(new Uint8Array(await pdfBlob.arrayBuffer()))
              docs = rendered.images
              pdfPageCount = rendered.totalPages
            } catch (err) {
              throw new Error(`เคส ${group.title} · ${group.pdf.fileName}: ${s09Error(err)}`)
            }
            }

            // ภาพ CCTV อาจมี 0, 1 หรือ 2 ภาพ
            const photos = []

            for (const photo of group.photos) {
            const blob = await photo.getBlob()

            if (blob.size > 20 * 1024 * 1024) {
                throw new Error(
                `ภาพในเคส ${group.title} ต้องไม่เกิน 20 MB`
                )
            }

            photos.push(
                await optimizePhoto(blob)
            )
            }


          const prefix =
            `${centerId}/${year}-${pad(month)}` +
            `/${batch}/${pad(i + 1)}`

          const paths = {
            doc1: '',
            doc2: '',
            cctv1: '',
            cctv2: '',
          }

          const blobs = {
            doc1: docs[0],
            doc2: docs[1],
            cctv1: photos[0],
            cctv2: photos[1],
          }

          for (const slot of SLOTS) {
            if (!blobs[slot]) continue

            const path = await upload(
              blobs[slot],
              prefix,
              slot
            )

            paths[slot] = path
            uploaded.push(path)
          }

          nextCases.push({
            id: crypto.randomUUID(),
            title: group.title,
            paths,
            pdf_page_count: pdfPageCount,
            pdf_reviewed_at: null,
          })
        }

        // สำเร็จทั้งหมดก่อน จึงแทนของเดิม
        await commit(
          nextCases,
          true,
          uploaded
        )

        
        const incomplete = nextCases.filter(
        item => getMissingSlots(item).length > 0
        ).length

        const needsReview = nextCases.filter(s09PdfNeedsReview).length
        setMessage(
          `นำเข้าสำเร็จ ${nextCases.length} เคส` +
          (incomplete ? ` • มี ${incomplete} เคสที่ต้องเติมไฟล์` : ' • ไฟล์ครบทุกเคส') +
          (needsReview ? ` • มี ${needsReview} เคสที่ PDF เกิน 2 หน้า กรุณาตรวจสอบหน้าแรกและหน้าที่ 2` : '')
        )


        setOpenedId(
          nextCases[0]?.id || null
        )

      } catch (err) {
        setMessage(
          `นำเข้า ZIP ไม่สำเร็จ: ${s09Error(err)}`
        )

        if (uploaded.length) {
          try {
            await deletePaths(uploaded)
          } catch (cleanupError) {
            console.warn(cleanupError)
          }
        }

      } finally {
        setBusy(false)
        setProgress('')
      }
    }

    // ====================================
    // EDIT CASE TITLE
    // ====================================

    async function saveTitle() {
      if (
        !canEdit ||
        busy ||
        !cases.length
      ) return

      setBusy(true)

      try {
        await commit(cases, false)
      } catch (err) {
        setMessage(
          `บันทึกไม่สำเร็จ: ${s09Error(err)}`
        )
      } finally {
        setBusy(false)
      }
    }

    // ====================================
    // REPLACE PDF / CCTV IMAGE
    // ====================================

    async function acknowledgePdf(item) {
      if (!canEdit || busy || !s09PdfNeedsReview(item)) return
      if (!window.confirm('ยืนยันว่าได้ตรวจสอบ PDF หน้า 1 และ 2 ที่แสดงในรายงานแล้ว?')) return
      setBusy(true)
      setMessage('')
      try {
        await commit(cases.map(c => c.id === item.id ? {...c, pdf_reviewed_at: new Date().toISOString()} : c), false)
        setMessage('บันทึกผลตรวจสอบ PDF สองหน้าแรกแล้ว')
      } catch (err) {
        setMessage(`บันทึกผลตรวจสอบ PDF ไม่สำเร็จ: ${s09Error(err)}`)
      } finally { setBusy(false) }
    }

    async function replaceFile(
      caseId,
      slot,
      file
    ) {
      if (
        !canEdit ||
        !file ||
        busy
      ) return

      setBusy(true)
      setMessage('')
      setFileIssue(null)

      const uploaded = []

      try {
        const item = cases.find(
          c => c.id === caseId
        )

        if (!item) {
          throw new Error('ไม่พบเคส')
        }

        const prefix =
          `${centerId}/${year}-${pad(month)}` +
          `/${crypto.randomUUID()}`

        const paths = {
          ...item.paths,
        }
        let pdfMeta = {}

        if (slot === 'pdf') {
          if (
            file.type !== 'application/pdf' &&
            !/\.pdf$/i.test(file.name)
          ) {
            throw new Error('ต้องเลือก PDF')
          }

          if (
            file.size > 25 * 1024 * 1024
          ) {
            throw new Error(
              'PDF ต้องไม่เกิน 25 MB'
            )
          }

          const rendered = await pdfToImages(new Uint8Array(await file.arrayBuffer()))
          const docs = rendered.images
          pdfMeta = {pdf_page_count: rendered.totalPages, pdf_reviewed_at: null}

          paths.doc1 = await upload(
            docs[0],
            prefix,
            'doc1'
          )

          uploaded.push(paths.doc1)

          paths.doc2 = ''

          if (docs[1]) {
            paths.doc2 = await upload(
              docs[1],
              prefix,
              'doc2'
            )

            uploaded.push(paths.doc2)
          }

        } else {
          if (
            ![
              'image/png',
              'image/jpeg',
              'image/webp',
            ].includes(file.type)
          ) {
            throw new Error(
              'รูปต้องเป็น JPG, PNG หรือ WEBP'
            )
          }

          if (
            file.size > 20 * 1024 * 1024
          ) {
            throw new Error(
              'ภาพต้องไม่เกิน 20 MB'
            )
          }

          paths[slot] = await upload(
            await optimizePhoto(file),
            prefix,
            slot
          )

          uploaded.push(paths[slot])
        }

        const next = cases.map(c =>
          c.id === caseId
            ? { ...c, paths, ...pdfMeta }
            : c
        )

        await commit(
          next,
          false,
          uploaded
        )

        setSelectedId(caseId)
        setOpenedId(caseId)
        if (slot === 'pdf' && Number(pdfMeta.pdf_page_count) > 2) {
          setMessage(`PDF มี ${pdfMeta.pdf_page_count} หน้า ระบบใช้เฉพาะ 2 หน้าแรก กรุณาตรวจสอบเอกสาร`)
        }

      } catch (err) {
        const label = slot === 'pdf' ? 'ใบคำร้อง PDF' : slot === 'cctv1' ? 'ภาพ CCTV ที่ 1' : 'ภาพ CCTV ที่ 2'
        const detail = `${label} · ${file.name}: ${s09Error(err)}`
        setFileIssue({caseId, slot, detail})
        setOpenedId(caseId)
        setSelectedId(caseId)
        setMessage(`เปลี่ยนไฟล์ไม่สำเร็จ: ${detail}`)
        requestAnimationFrame(() => document.getElementById(`s09-file-${caseId}-${slot}`)?.scrollIntoView({block:'center', behavior:'smooth'}))

        if (uploaded.length) {
          try {
            await deletePaths(uploaded)
          } catch (cleanupError) {
            console.warn(cleanupError)
          }
        }

      } finally {
        setBusy(false)
      }
    }

    // ====================================
    // CAPTURE PDF PAGE
    // ====================================

    async function capture(item) {
      const images = await loadImages(
        item.paths
      )

      flushSync(() =>
        setExportItem({
          item,
          images,
        })
      )

      const node = exportPageRef.current

      await document.fonts.ready

      await Promise.all(
        [...node.querySelectorAll('img')]
          .map(img =>
            img.decode().catch(() => {})
          )
      )

      const canvas = await html2canvas(
        node,
        {
          width: 1120,
          height: 792,
          scale: 2,
          backgroundColor: '#ffffff',
          useCORS: true,
          logging: false,
        }
      )

      return canvas.toDataURL(
        'image/jpeg',
        0.88
      )
    }

    // ====================================
    // PDF EXPORT INTERFACE
    // ====================================

    useImperativeHandle(ref, () => ({
      isReady: () =>
        ready && !busy,

      hasData: () =>
        cases.length > 0,

      exportPdfPages: async () => {
        const pages = []

        try {
          for (const item of cases) {
            const dataUrl =
              await capture(item)

            pages.push({
              orientation: 'landscape',
              dataUrl,
            })
          }

          return pages
        } finally {
          flushSync(() =>
            setExportItem(null)
          )
        }
      },
    }))

    // ====================================
    // USER INTERFACE
    // ====================================

    return (
      <div
        className={`s09-editor ${
          canEdit ? '' : 'view-only'
        }`}
      >
        {canEdit && (
          <aside className="s09-panel">
            <h3>
              หัวข้อ 09 — ใบคำร้องและภาพประกอบ
            </h3>

            <p>
              นำเข้า ZIP แล้วกดเปิดแต่ละเคส
              เพื่อแก้ไขได้
            </p>

            <button
              className="s09-upload"
              disabled={busy || !ready}
              onClick={() =>
                zipInputRef.current?.click()
              }
            >
              {busy
                ? 'กำลังดำเนินการ...'
                : '↑ อัปโหลด ZIP / RAR / 7Z'}
            </button>

            <input
              ref={zipInputRef}
              type="file"
              accept=".zip,.rar,.7z,application/zip"
              hidden
              onChange={e => {
                const file =
                  e.target.files?.[0]

                e.target.value = ''

                handleZip(file)
              }}
            />

            <small>
              อัปโหลดใหม่ = แทนที่เคสทั้งเดือน
              {' • '}
              เก็บเฉพาะ 2 เดือนล่าสุด
              ที่อัปโหลดสำเร็จ
            </small>

            {progress && (
              <p className="s09-progress">
                {progress}
              </p>
            )}

            {message && (
              <p
                role="status"
                className="s09-message"
              >
                {message}
              </p>
            )}

            <div className="s09-case-count">
              เคสทั้งหมด {cases.length} รายการ
            </div>

            {cases.map((item, index) => (
              <div
                className="s09-accordion"
                key={item.id}
              >
                <button
                  className="s09-accordion-head"
                  onClick={() => {
                    setOpenedId(
                      openedId === item.id
                        ? null
                        : item.id
                    )

                    setSelectedId(item.id)
                  }}
                >
                  <b>{pad(index + 1)}</b>
                  
                    <span className="s09-case-label">
                    <span className="s09-case-title">
                        {item.title}
                    </span>

                    {getMissingSlots(item).length > 0 ? (
                        <small className="s09-case-incomplete">
                        ⚠ ขาด: {getMissingSlots(item).join(', ')}
                        </small>
                    ) : (
                        <small className="s09-case-complete">
                        ✓ ไฟล์ครบ
                        </small>
                     )}
                     {s09PdfNeedsReview(item) && <small className="s09-pdf-warning-inline">⚠ PDF {item.pdf_page_count} หน้า · รอตรวจสอบ 2 หน้าแรก</small>}
                     {s09LongPdf(item) && !s09PdfNeedsReview(item) && <small className="s09-case-complete">✓ ตรวจสอบ PDF 2 หน้าแรกแล้ว</small>}
                     </span>

                  <i>
                    {openedId === item.id
                      ? '⌃'
                      : '⌄'}
                  </i>
                </button>

                {openedId === item.id && (
                  <div className="s09-fields">
                    <label>
                      ชื่อเหตุการณ์

                      <textarea
                        rows="3"
                        value={item.title}
                        disabled={busy}
                        onChange={e => {
                          const title =
                            e.target.value

                          setCases(prev =>
                            prev.map(c =>
                              c.id === item.id
                                ? { ...c, title }
                                : c
                            )
                          )
                        }}
                      />
                    </label>

                    <button
                      disabled={
                        busy ||
                        !item.title.trim()
                      }
                      onClick={saveTitle}
                    >
                      บันทึกชื่อเหตุการณ์
                    </button>

                    <label id={`s09-file-${item.id}-pdf`} className={`s09-file-label ${fileIssue?.caseId===item.id && fileIssue?.slot==='pdf' ? 's09-file-error' : ''}`}>
                      เปลี่ยน PDF (ใช้ 2 หน้าแรก)
                      {fileIssue?.caseId===item.id && fileIssue?.slot==='pdf' && <small role="alert">{fileIssue.detail}</small>}

                      <input
                        type="file"
                        accept=".pdf,application/pdf"
                        disabled={busy}
                        onChange={e => {
                          const f =
                            e.target.files?.[0]

                          e.target.value = ''

                          replaceFile(
                            item.id,
                            'pdf',
                            f
                          )
                        }}
                      />
                    </label>

                    {[
                      'cctv1',
                      'cctv2',
                    ].map((slot, n) => (
                      <label
                        id={`s09-file-${item.id}-${slot}`}
                        className={`s09-file-label ${fileIssue?.caseId===item.id && fileIssue?.slot===slot ? 's09-file-error' : ''}`}
                        key={slot}
                      >
                        เปลี่ยนภาพ CCTV {n + 1}
                        {fileIssue?.caseId===item.id && fileIssue?.slot===slot && <small role="alert">{fileIssue.detail}</small>}

                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          disabled={busy}
                          onChange={e => {
                            const f =
                              e.target.files?.[0]

                            e.target.value = ''

                            replaceFile(
                              item.id,
                              slot,
                              f
                            )
                          }}
                        />
                      </label>
                    ))}

                    
                    <div className="s09-files-summary">
                        เอกสาร PDF:{' '}
                        {!item.paths?.doc1
                            ? 'ไม่มี'
                            : item.paths?.doc2
                            ? '2 หน้า'
                            : '1 หน้า'}

                        {' • '}

                        ภาพ CCTV:{' '}
                        {[
                            item.paths?.cctv1,
                            item.paths?.cctv2,
                        ].filter(Boolean).length}/2 ภาพ
                    </div>

                  </div>
                )}
              </div>
            ))}
          </aside>
        )}

        <div className="s09-viewer">
          {ready && cases.length > 0 && (
            <nav className="s09-page-toolbar" aria-label="เปลี่ยนหน้าใบคำร้อง">
              <div className="s09-page-caption">
                <strong>ใบคำร้อง {selectedIndex + 1} / {cases.length}</strong>
                <span title={selected?.title || ''}>
                  {selected?.title || 'ไม่มีชื่อเหตุการณ์'}
                </span>
              </div>
              <div className="s09-page-controls">
                <button
                  type="button"
                  disabled={selectedIndex <= 0}
                  onClick={() => setSelectedId(cases[selectedIndex - 1].id)}
                >
                  ‹ ก่อนหน้า
                </button>
                <button
                  type="button"
                  disabled={selectedIndex >= cases.length - 1}
                  onClick={() => setSelectedId(cases[selectedIndex + 1].id)}
                >
                  ถัดไป ›
                </button>
              </div>
            </nav>
          )}
        {s09LongPdf(selected) && (
          <div className={`s09-pdf-review ${s09PdfNeedsReview(selected) ? 's09-pdf-review-pending' : 's09-pdf-review-ok'}`} role="status">
            <div>
              <strong>{s09PdfNeedsReview(selected) ? '⚠ กรุณาตรวจสอบใบคำร้อง PDF' : '✓ ตรวจสอบใบคำร้องแล้ว'}</strong>
              <span>PDF ต้นฉบับมี {selected.pdf_page_count} หน้า รายงานแสดงเฉพาะหน้า 1 และ 2</span>
            </div>
            {canEdit && s09PdfNeedsReview(selected) && <button type="button" disabled={busy || !preview.doc1 || !preview.doc2 || previewIdentity !== JSON.stringify([selected.id, selected.paths.doc1, selected.paths.doc2])} onClick={() => acknowledgePdf(selected)}>ยืนยันตรวจสอบ 2 หน้าแรก</button>}
          </div>
        )}
        <section
          className="s09-preview"
          ref={previewWrapRef}
        >
          {!ready ? (
            <p>กำลังโหลดข้อมูล...</p>
          ) : !selected ? (
            <div className="s09-guide">
            <div className="s09-guide-header">
                <div className="s09-guide-icon">📂</div>

                <div>
                <h3>วิธีเตรียมไฟล์สำหรับอัปโหลด</h3>
                <p>
                    จัดเตรียมไฟล์ใบคำร้องและภาพ CCTV
                    ก่อนนำเข้าหัวข้อ 09
                </p>
                </div>
            </div>

            <div className="s09-guide-grid">
                <div className="s09-guide-section">
                <h4>01 — ไฟล์ที่รองรับ</h4>

                <div className="s09-guide-formats">
                    <span>ZIP</span>
                    <span>RAR</span>
                    <span>7Z</span>
                </div>

                <p>
                    บีบอัดโฟลเดอร์เคสทั้งหมดเป็นไฟล์เดียว
                    แล้วอัปโหลดเข้าระบบ
                </p>
                </div>

                <div className="s09-guide-section">
                <h4>02 — ข้อมูลในแต่ละเคส</h4>

                <ul>
                    <li>PDF ใบคำร้อง 1 ไฟล์ (มากกว่า 2 หน้าได้ โดยใช้ 2 หน้าแรกและแจ้งเตือนให้ตรวจสอบ)</li>
                    <li>ภาพ CCTV ไม่เกิน 2 ภาพ</li>
                    <li>ชื่อ PDF ใช้เป็นชื่อเหตุการณ์</li>
                    <li>ชื่อภาพตั้งอะไรก็ได้ ไม่จำกัดลำดับ</li>
                </ul>
                </div>
            </div>

            <div className="s09-guide-section">
                <h4>03 — ตัวอย่างโครงสร้างโฟลเดอร์</h4>

                <pre className="s09-guide-tree">{`รายงานประจำเดือน.rar
            │
            ├── 01/
            │   ├── 01-1002 อุบัติเหตุรถจักรยานยนต์.pdf
            │   ├── IMG_001.jpg
            │   └── IMG_002.jpg
            │
            ├── 02/
            │   ├── 02-1003 รถยนต์ชนคนเดินเท้า.pdf
            │   ├── CCTV_A.jpg
            │   └── CCTV_B.jpg
            │
            └── 03/
                ├── 03-1004 อาชญากรรม.pdf
                └── ภาพเหตุการณ์.jpg`}</pre>
            </div>

            <div className="s09-guide-note">
                <strong>กรณีไฟล์ไม่ครบ</strong>
                <p>
                ระบบยังนำเข้าเคสได้ แม้ไม่มี PDF
                หรือมีภาพ CCTV ไม่ครบ 2 ภาพ
                โดยจะแสดงสถานะไฟล์ที่ขาดในบาร์แก้ไข
                เพื่อให้อัปโหลดเพิ่มภายหลัง
                </p>
            </div>

            <div className="s09-guide-footer">
                <span>✓ 1 โฟลเดอร์ = 1 เคส</span>
                <span>✓ PDF ใช้ไม่เกิน 2 หน้าแรก</span>
                <span>✓ แก้ไขข้อมูลหลังอัปโหลดได้</span>
            </div>
            </div>

          ) : (
            <div
              className="s09-stage"
              style={{
                width: 1120 * scale,
                height: 792 * scale,
              }}
            >
              <div
                style={{
                  transform: `scale(${scale})`,
                  transformOrigin: 'top left',
                }}
              >
                <CasePaper
                  item={selected}
                  images={preview}
                  center={center}
                  month={month}
                  year={year}
                />
              </div>
            </div>
          )}
        </section>
        </div>

        {/* Paper สำหรับ PDF Export เท่านั้น */}
        <div
          className="s09-export-host"
          aria-hidden="true"
        >
          <div ref={exportPageRef}>
            {exportItem && (
              <CasePaper
                item={exportItem.item}
                images={exportItem.images}
                center={center}
                month={month}
                year={year}
              />
            )}
          </div>
        </div>
      </div>
    )
  }
)

// SECTION09_AUTO_LIVE_V1 — December 2569 onward, never calls legacy write RPC.
const s09AutoCenters = {1:'นราธิวาส',2:'ปัตตานี',4:'หาดใหญ่',7:'ตากใบ',8:'สุไหง-โกลก',9:'เบตง'}
const s09AutoEnabled = (year, month) => {
  const y = Number(year), m = Number(month)
  return Number.isInteger(y) && Number.isInteger(m) && m >= 1 && m <= 12 && (y >= 2400 ? y - 543 : y) * 12 + m >= 2026 * 12 + 12
}
const s09BuddhistYear = y => Number(y) >= 2400 ? Number(y) : Number(y) + 543
const s09AutoMissing = row => [
  !row.pdf_file_id && (Number(row.pdf_count) > 1 ? 'ยังไม่ได้เลือก PDF ใบคำร้อง' : 'ไม่มีไฟล์ PDF ใบคำร้อง'),
  !row.image1_file_id && 'ยังไม่ได้เลือกภาพที่ 1',
  !row.image2_file_id && 'ยังไม่ได้เลือกภาพที่ 2',
].filter(Boolean)
const s09SourceTitle = row => {
  const title = String(row.pdf_file_name || '').replace(/\.pdf$/i,'').trim()
  return title || 'ยังไม่ได้เลือก PDF ใบคำร้อง'
}
async function s09ReadPages(makeQuery) {
  const all = []
  for (let offset = 0; ; ) {
    const {data,error} = await makeQuery().range(offset, offset + 199)
    if (error) throw error
    if (!data?.length) return all
    all.push(...data)
    offset += data.length
  }
}
async function s09ReadAutoMonth(centerId, year, month) {
  const centers = Number(centerId) === 10 ? Object.keys(s09AutoCenters).map(Number) : [Number(centerId)]
  if (centers.some(id => !Object.hasOwn(s09AutoCenters,id))) throw new Error('ไม่พบศูนย์ที่รองรับรายงานอัตโนมัติ')
  const filter = q => q.in('center_id',centers).eq('report_year',s09BuddhistYear(year)).eq('report_month',Number(month))
  const [source, legacy] = await Promise.all([
    s09ReadPages(() => filter(supabase.from('cr_section09_source').select('*')).order('center_id').order('source_case_id')),
    s09ReadPages(() => filter(supabase.from('monthly_report_section09_months').select('center_id,cases,updated_at')).order('center_id')),
  ])
  // If a center already saved a manual report this month, protect it, never merge by guessing titles.
  const protectedCenters = new Set(legacy.map(row => Number(row.center_id)))
  const items = source.filter(row => !protectedCenters.has(Number(row.center_id))).map(row => ({
    id: row.source_case_id, title: s09SourceTitle(row), source: row, centerId: Number(row.center_id),
  }))
  for (const row of legacy) for (const [index,item] of (row.cases || []).entries()) items.push({
    ...item, id: `legacy:${row.center_id}:${item.id}`, centerId: Number(row.center_id), legacy: true, legacyIndex:index,
  })
  items.sort((a,b) => a.centerId-b.centerId || (a.legacy && b.legacy ? a.legacyIndex-b.legacyIndex : (Number(a.source?.case_monthly_no||0)-Number(b.source?.case_monthly_no||0))) || String(a.id).localeCompare(String(b.id)))
  return {items, protectedCenters:[...protectedCenters]}
}
async function s09BlobData(blob) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('อ่านข้อมูลภาพไม่สำเร็จ'))
    reader.readAsDataURL(blob)
  })
}
async function s09FetchBlob(bucket, path, label) {
  const {data,error} = await supabase.storage.from(bucket).download(path)
  if (error || !data) throw new Error(`${label}: ${s09Error(error || new Error('ไม่พบไฟล์'))}`)
  return data
}
async function s09ReadAutoImages(item) {
  const images = {}
  let totalPages = Number(item.pdf_page_count || 0)
  if (item.legacy) {
    for (const slot of SLOTS) if (item.paths?.[slot]) images[slot] = await s09BlobData(await s09FetchBlob(BUCKET,item.paths[slot],`${item.title} · ${slot}`))
    return {images,totalPages}
  }
  const row = item.source
  if (row.pdf_path) {
    try {
      const blob = await s09FetchBlob('cctv-request-assets',row.pdf_path,'ใบคำร้อง PDF')
      const rendered = await pdfToImages(new Uint8Array(await blob.arrayBuffer()))
      totalPages = rendered.totalPages
      images.doc1 = await s09BlobData(rendered.images[0])
      if (rendered.images[1]) images.doc2 = await s09BlobData(rendered.images[1])
    } catch (e) {throw new Error(`ใบคำร้อง PDF ${row.pdf_file_name || ''}: ${s09Error(e)}`)}
  }
  for (const [n,slot] of [[1,'cctv1'],[2,'cctv2']]) {
    if (!row[`image${n}_path`]) continue
    try {
      const blob = await s09FetchBlob('cctv-request-assets',row[`image${n}_path`],`ภาพที่ ${n}`)
      images[slot] = await s09BlobData(await optimizePhoto(blob))
    } catch(e) {throw new Error(`ภาพที่ ${n} ${row[`image${n}_file_name`] || ''}: ${s09Error(e)}`)}
  }
  return {images,totalPages}
}
const s09AutoIssues = item => item.legacy ? getMissingSlots(item).map(s => `ขาด ${s}`) : s09AutoMissing(item.source)
const s09AutoReviewPending = (item,pages) => pages > 2 && !(item.legacy ? item.pdf_reviewed_at && Number(item.pdf_page_count) === pages : item.source.pdf_reviewed_at && Number(item.source.pdf_page_count) === pages)
const s09AutoSignature = items => JSON.stringify(items.map(item=>item.legacy ? [item.id,item.title,item.paths,item.pdf_page_count,item.pdf_reviewed_at] : [item.id,item.title,item.source.case_updated_at,item.source.case_revision,item.source.selection_revision,item.source.pdf_file_id,item.source.image1_file_id,item.source.image2_file_id,item.source.pdf_path,item.source.image1_path,item.source.image2_path,item.source.pdf_reviewed_at,item.source.pdf_page_count]))

const Section09AutoEditor = forwardRef(function Section09AutoEditor({center, month, year, canEdit=false, onDataChange, exportOnly=false},ref) {
  const [data,setData] = useState({items:[],protectedCenters:[]})
  const [selectedId,setSelectedId] = useState(null)
  const [ready,setReady] = useState(false)
  const [error,setError] = useState('')
  const [preview,setPreview] = useState(null)
  const [previewError,setPreviewError] = useState('')
  const [busy,setBusy] = useState(false)
  const [exportItem,setExportItem] = useState(null)
  const [scale,setScale] = useState(1)
  const [reload,setReload] = useState(0)
  const previewWrapRef = useRef(null)
  const exportPageRef = useRef(null)
  const seq = useRef(0)
  const exporting = useRef(false)
  const centerId = Number(center?.id)
  const selected = data.items.find(item => item.id === selectedId) || data.items[0]
  const selectedIndex = data.items.findIndex(item => item.id === selected?.id)
  const paperCenter = item => ({...center,name:s09AutoCenters[item?.centerId] || center?.name})
  useEffect(() => {
    let live = true
    setReady(false);setError('');setPreview(null);setPreviewError('')
    s09ReadAutoMonth(centerId,year,month).then(next => {
      if (!live) return
      setData(next)
      setSelectedId(old => next.items.some(item=>item.id===old) ? old : next.items[0]?.id || null)
    }).catch(e => {if(live){setData({items:[],protectedCenters:[]});setError(`โหลดแหล่งข้อมูลรายงาน 09 ไม่สำเร็จ: ${s09Error(e)}`)}})
      .finally(()=>{if(live)setReady(true)})
    return ()=>{live=false}
  },[centerId,year,month,reload])
  useEffect(() => {
    const request = ++seq.current
    setPreview(null);setPreviewError('')
    if (exportOnly || !selected || !ready) return
    s09ReadAutoImages(selected).then(result=>{
      if (seq.current===request) setPreview({...result,id:selected.id})
    }).catch(e=>{if(seq.current===request)setPreviewError(`${selected.title}: ${s09Error(e)}`)})
    return ()=>{++seq.current}
  },[selected,ready,exportOnly])
  useEffect(() => {
    const node = previewWrapRef.current
    if (!node) return
    const resize = () => setScale(Math.min(1,Math.max(.2,(node.clientWidth-24)/1120)))
    const observer = new ResizeObserver(resize)
    observer.observe(node);resize()
    return ()=>observer.disconnect()
  },[])
  async function acknowledge() {
    const item = selected, p = preview
    if (!canEdit || centerId===10 || item?.legacy || !p || p.id!==item?.id || !p.images.doc1 || !p.images.doc2 || !s09AutoReviewPending(item,p.totalPages) || busy) return
    if (!window.confirm(`ยืนยันว่าได้ตรวจสอบ PDF หน้า 1 และ 2 ของเคส ${item.title} แล้ว?`)) return
    setBusy(true);setError('')
    try {
      const {error:rpcError} = await supabase.rpc('cr_section09_ack_pdf',{
        p_case_id:item.id,p_expected_revision:item.source.selection_revision,p_pdf_file_id:item.source.pdf_file_id,p_page_count:p.totalPages,
      })
      if (rpcError) throw rpcError
      setReload(n=>n+1);onDataChange?.()
    } catch(e) {setError(`บันทึกผลตรวจสอบ PDF ไม่สำเร็จ: ${s09Error(e)}`)}
    finally {setBusy(false)}
  }
  useImperativeHandle(ref,()=>({
    isReady:()=>ready && !busy && !exporting.current,
    hasData:()=>true, // Always recheck; a new case may appear after the hidden exporter loaded.
    exportPdfPages:async()=>{
      if (error) throw new Error(error)
      exporting.current=true
      try {
        const fresh=await s09ReadAutoMonth(centerId,year,month)
        if (s09AutoSignature(fresh.items)!==s09AutoSignature(data.items) && !window.confirm('หัวข้อ 09: ข้อมูลต้นทางเปลี่ยนแปลงจากที่โหลดไว้ ยืนยันส่งออกด้วยข้อมูลล่าสุดหรือไม่?')) throw new Error('ยกเลิกส่งออกหัวข้อ 09 กรุณารีเฟรชข้อมูลต้นทางก่อนส่งออก')
        const missing=fresh.items.filter(item=>s09AutoIssues(item).length)
        if (missing.length) {
          const details=missing.slice(0,8).map(item=>`${item.title}: ${s09AutoIssues(item).join(', ')}`).join('\n')
          if (!window.confirm(`หัวข้อ 09 มี ${missing.length} เคสที่ไฟล์ยังไม่ครบ\n${details}${missing.length>8?'\nและเคสอื่น ๆ':''}\nยืนยันส่งออกรายงานฉบับร่างพร้อมช่องว่างหรือไม่?`)) throw new Error('ยกเลิกส่งออกหัวข้อ 09 กรุณาเลือกไฟล์ให้ครบก่อน')
        }
        const pages=[]
        for (const item of fresh.items) {
          const {images,totalPages}=await s09ReadAutoImages(item)
          if(s09AutoReviewPending(item,totalPages)) {
            if (item.legacy) {
              if (!window.confirm(`รายงานเดิม ${item.title} มี PDF ${totalPages} หน้า และยังไม่ได้บันทึกผลตรวจสอบ ยืนยันส่งออกฉบับร่างหรือไม่?`)) throw new Error('ยกเลิกส่งออกหัวข้อ 09')
            } else throw new Error(`หัวข้อ 09: ${item.title} · PDF ${totalPages} หน้า ยังไม่ได้ยืนยันตรวจสอบ 2 หน้าแรก กรุณาตรวจสอบในรายงานของศูนย์ต้นทาง`)
          }
          flushSync(()=>setExportItem({item,images}))
          const node=exportPageRef.current
          if (!node) throw new Error('ไม่พบหน้ารายงาน 09 สำหรับส่งออก')
          await document.fonts.ready
          await Promise.all([...node.querySelectorAll('img')].map(img=>img.decode()))
          const canvas=await html2canvas(node,{width:1120,height:792,scale:2,backgroundColor:'#ffffff',useCORS:true,logging:false})
          pages.push({orientation:'landscape',dataUrl:canvas.toDataURL('image/jpeg',.88)})
          canvas.width=canvas.height=0
        }
        const last=await s09ReadAutoMonth(centerId,year,month)
        if(s09AutoSignature(last.items)!==s09AutoSignature(fresh.items))throw new Error('หัวข้อ 09: ข้อมูลต้นทางเปลี่ยนระหว่างส่งออก กรุณาเปิดรายงานใหม่แล้วลองอีกครั้ง')
        return pages
      } finally {flushSync(()=>setExportItem(null));exporting.current=false}
    },
  }))
  const currentPreview=preview?.id===selected?.id?preview:null
  const missingCount=data.items.filter(item=>s09AutoIssues(item).length).length
  if (exportOnly) return <div className="s09-editor view-only"><div className="s09-export-host" aria-hidden="true"><div ref={exportPageRef}>{exportItem&&<CasePaper item={exportItem.item} images={exportItem.images} center={paperCenter(exportItem.item)} month={month} year={year}/>}</div></div></div>
  return <div className="s09-editor s09-auto-editor">
    <aside className="s09-panel">
      <h3>หัวข้อ 09 — รายงานอัตโนมัติ</h3>
      <p>อ่านจากเคสที่ส่งแล้วใน CCTV Requests ตั้งแต่เดือนธันวาคม 2569 · ข้อมูลฉบับร่างตามต้นทาง</p>
      <button type="button" className="s09-upload" disabled={!ready||busy} onClick={()=>{setReload(n=>n+1);onDataChange?.()}}>รีเฟรชข้อมูลต้นทาง</button>
      {data.protectedCenters.length>0&&<p className="s09-auto-warning">พบรายงานที่บันทึกไว้แล้วของ {data.protectedCenters.map(id=>s09AutoCenters[id]).join(', ')} ระบบจะแสดงรายงานเดิมแบบอ่านอย่างเดียว ไม่รวมเคสซ้ำหรือบันทึกทับ</p>}
      {error&&<p role="alert" className="s09-auto-error">{error}</p>}
      <div className="s09-case-count">ทั้งหมด {data.items.length} เคส · ไฟล์ไม่ครบ {missingCount} เคส</div>
      {data.items.map((item,i)=>{
        const issues=s09AutoIssues(item)
        return <div className={`s09-accordion ${selected?.id===item.id?'s09-auto-selected':''}`} key={item.id}>
          <button type="button" className="s09-accordion-head" aria-pressed={selected?.id===item.id} disabled={busy} onClick={()=>setSelectedId(item.id)}>
            <b>{pad(i+1)}</b><span className="s09-case-label"><span className="s09-case-title">{item.title}</span><small>{s09AutoCenters[item.centerId]}{item.legacy?' · รายงานเดิม':''}</small>{issues.length?<small className="s09-case-incomplete">⚠ {issues.join(' · ')}</small>:<small className="s09-case-complete">✓ เลือกไฟล์ครบ</small>}</span>
          </button>
        </div>
      })}
    </aside>
    <div className="s09-viewer">
      {selected&&<nav className="s09-page-toolbar" aria-label="เปลี่ยนหน้าใบคำร้อง"><div className="s09-page-caption"><strong>ใบคำร้อง {selectedIndex+1} / {data.items.length}</strong><span>{selected.title}</span></div><div className="s09-page-controls"><button type="button" disabled={busy||selectedIndex<=0} onClick={()=>setSelectedId(data.items[selectedIndex-1].id)}>‹ ก่อนหน้า</button><button type="button" disabled={busy||selectedIndex>=data.items.length-1} onClick={()=>setSelectedId(data.items[selectedIndex+1].id)}>ถัดไป ›</button></div></nav>}
      {selected&&s09AutoIssues(selected).length>0&&<div role="status" className="s09-auto-warning">เคส {selected.title} · {s09AutoIssues(selected).join(' · ')}{!selected.legacy&&' — กรุณากลับไปเลือกไฟล์ใน CCTV Requests'}</div>}
      {selected&&currentPreview?.totalPages>2&&<div role="status" className={`s09-pdf-review ${s09AutoReviewPending(selected,currentPreview.totalPages)?'s09-pdf-review-pending':'s09-pdf-review-ok'}`}><div><strong>{s09AutoReviewPending(selected,currentPreview.totalPages)?'⚠ กรุณาตรวจสอบใบคำร้อง PDF':'✓ ตรวจสอบ PDF แล้ว'}</strong><span>PDF ต้นฉบับมี {currentPreview.totalPages} หน้า ใช้เฉพาะหน้า 1 และ 2</span></div>{!selected.legacy&&centerId!==10&&canEdit&&s09AutoReviewPending(selected,currentPreview.totalPages)&&<button type="button" disabled={busy||!currentPreview.images.doc1||!currentPreview.images.doc2} onClick={acknowledge}>ยืนยันตรวจสอบ 2 หน้าแรก</button>}</div>}
      <section className="s09-preview" ref={previewWrapRef}>
        {!ready?<p>กำลังโหลดข้อมูลรายงานอัตโนมัติ...</p>:error&&!selected?<p role="alert" className="s09-auto-error">{error}</p>:!selected?<p>ยังไม่มีเคสที่ส่งแล้วในเดือนนี้</p>:previewError?<p role="alert" className="s09-auto-error">{previewError}</p>:!currentPreview?<p>กำลังอ่านไฟล์หลักฐานของเคสที่เลือก...</p>:<div className="s09-stage" style={{width:1120*scale,height:792*scale}}><div style={{transform:`scale(${scale})`,transformOrigin:'top left'}}><CasePaper item={selected} images={currentPreview.images} center={paperCenter(selected)} month={month} year={year}/></div></div>}
      </section>
    </div>
    <div className="s09-export-host" aria-hidden="true"><div ref={exportPageRef}>{exportItem&&<CasePaper item={exportItem.item} images={exportItem.images} center={paperCenter(exportItem.item)} month={month} year={year}/>}</div></div>
  </div>
})

const Section09EditorRouter = forwardRef(function Section09EditorRouter(props,ref) {
  if (s09AutoEnabled(props.year,props.month)) return <Section09AutoEditor key={`${props.center?.id}:${props.year}:${props.month}`} {...props} ref={ref}/>
  return <Section09Editor {...props} ref={ref}/>
})
export default Section09EditorRouter

// SCT_MONTHLY_LAYOUT_FIX_V5: navigate cases in existing section 09 preview

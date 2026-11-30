import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'

import * as XLSX from 'xlsx'
import html2canvas from 'html2canvas'

import {
  Siren,
  CalendarDays,
  Clock3,
  CarFront,
} from 'lucide-react'

import L from 'leaflet'
import 'leaflet/dist/leaflet.css'


import { supabase } from '../../lib/supabase'

import './Section02Editor.css'

const EXCEL_HEADERS = [
  'ลำดับ',
  'วันที่ข้อมูล',
  'เวลา',
  'เจ้าหน้าที่ Operator',
  'ประเภทเหตุ',
  'รหัสเหตุ',
  'วันที่เกิดเหตุ',
  'เวลาเกิดเหตุ',
  'ที่มา alarm',
  'IP Address',
  'Lat',
  'Long',
]

const EVENT_CATEGORIES = [
  {
    code: 1,
    name: 'เหตุรุนแรง/ความไม่สงบ',
    color: '#e21f36',
    zIndex: 4000,
  },
  {
    code: 2,
    name: 'เหตุจากระบบ (LPR/AI)',
    color: '#1769aa',
    zIndex: 3000,
  },
  {
    code: 3,
    name: 'อาชญากรรมทั่วไป',
    color: '#1ca56b',
    zIndex: 2000,
  },
  {
    code: 4,
    name: 'อุบัติเหตุ',
    color: '#f4bd16',
    zIndex: 1000,
  },
]

const THAI_MONTHS = [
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

const CENTER_STATION_MAP = {
  'ศูนย์ตากใบ': 'สภ.ตากใบ',
  'ศูนย์นราธิวาส': 'สภ.เมืองนราธิวาส',
  'ศูนย์สุไหงโกลก': 'สภ.สุไหงโกลก',
  'ศูนย์ปัตตานี': 'สภ.ปัตตานี',
  'ศูนย์หาดใหญ่': 'สภ.หาดใหญ่',
  'ศูนย์เบตง': 'สภ.เบตง',
  'ศปก.ตร.สน.': 'ศูนย์ปฏิบัติการสำนักงานตำรวจแห่งชาติส่วนหน้า',
}

const getCenterReportLabel = (center) => {
  const centerName = center?.name || '-'
  const stationName = CENTER_STATION_MAP[centerName]

  return stationName
    ? `${centerName} ${stationName}`
    : centerName
}





const formatExcelValue = (value) => {
  if (value === null || value === undefined) return ''
  return String(value).trim()
}




const normalizeExcelTime = (value) => {
  if (value === null || value === undefined || value === '') {
    return ''
  }

  const pad2 = (number) =>
    String(number).padStart(2, '0')

  const toTime = (hours, minutes) => {
    if (
      !Number.isInteger(hours) ||
      !Number.isInteger(minutes) ||
      hours < 0 || hours > 23 ||
      minutes < 0 || minutes > 59
    ) {
      return null
    }

    return `${pad2(hours)}:${pad2(minutes)}`
  }

  // กรณี JavaScript Date
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return ''

    return toTime(
      value.getHours(),
      value.getMinutes()
    ) || ''
  }

  // กรณี Excel เก็บเวลาเป็นตัวเลขจริง
  if (typeof value === 'number' && Number.isFinite(value)) {
    // 0.25 = 06:00, 0.5 = 12:00
    if (value >= 0 && value < 1) {
      const totalMinutes =
        Math.round(value * 1440) % 1440

      return toTime(
        Math.floor(totalMinutes / 60),
        totalMinutes % 60
      ) || ''
    }

    // Excel Serial ที่มีวันที่และเวลาร่วมกัน
    if (value >= 1000 && !Number.isInteger(value)) {
      const fractionalDay =
        value - Math.floor(value)

      const totalMinutes =
        Math.round(fractionalDay * 1440) % 1440

      return toTime(
        Math.floor(totalMinutes / 60),
        totalMinutes % 60
      ) || ''
    }
  }

  // จัดการข้อความที่ผู้ใช้พิมพ์
  const original = String(value).trim()

  // ลบ "น." และช่องว่าง
  const text = original
    .replace(/\s*น\s*\.?\s*$/u, '')
    .replace(/\s+/g, '')

  // เช่น 6, 06, 19
  if (/^\d{1,2}$/.test(text)) {
    return toTime(Number(text), 0) || original
  }

  // รองรับ 6.00, 06.00, 6:00, 06:00
  // รวมถึง 6.5, 06:30:15
  const match = text.match(
    /^(\d{1,2})([.:])(\d{1,2})(?::(\d{2}))?$/
  )

  if (match) {
    const hours = Number(match[1])

    // Excel General อาจเปลี่ยน 6.50 เป็น 6.5
    const minuteText =
      match[2] === '.' && match[3].length === 1
        ? match[3] + '0'
        : match[3]

    const minutes = Number(minuteText)

    const seconds =
      match[4] === undefined
        ? 0
        : Number(match[4])

    if (seconds >= 0 && seconds <= 59) {
      return toTime(hours, minutes) || original
    }
  }

  // ข้อมูลไม่ถูกต้อง คงค่าต้นฉบับ
  return original
}



 


const normalizeEventDate = (value) => {
  if (
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return ''
  }

  const formatDate = (
    day,
    month,
    rawYear
  ) => {
    let year = Number(rawYear)

    if (
      !Number.isFinite(day) ||
      !Number.isFinite(month) ||
      !Number.isFinite(year)
    ) {
      return ''
    }

    // ปี 2 หลัก เช่น 69
    // ให้ถือเป็น พ.ศ. 2569
    if (year >= 0 && year < 100) {
      year = 2500 + year
    }

    // ปี ค.ศ. เช่น 2026
    // แปลงเป็น พ.ศ. 2569
    if (year >= 1900 && year < 2400) {
      year += 543
    }

    const paddedDay =
      String(day).padStart(2, '0')

    const paddedMonth =
      String(month).padStart(2, '0')

    return `${paddedDay}/${paddedMonth}/${year}`
  }

  // =========================
  // XLSX ส่งมาเป็น Date
  // =========================

  if (value instanceof Date) {
    return formatDate(
      value.getDate(),
      value.getMonth() + 1,
      value.getFullYear()
    )
  }

  // =========================
  // Excel Serial Number
  // =========================

  if (typeof value === 'number') {
    const parsed =
      XLSX.SSF.parse_date_code(value)

    if (parsed) {
      return formatDate(
        parsed.d,
        parsed.m,
        parsed.y
      )
    }
  }

  const text =
    String(value).trim()

  // =========================
  // Serial ที่กลายเป็น String
  // =========================

  if (/^\d+(\.\d+)?$/.test(text)) {
    const numberValue =
      Number(text)

    if (numberValue > 20000) {
      const parsed =
        XLSX.SSF.parse_date_code(
          numberValue
        )

      if (parsed) {
        return formatDate(
          parsed.d,
          parsed.m,
          parsed.y
        )
      }
    }
  }

  // =========================
  // วันที่ที่ผู้ใช้กรอกเอง
  // รองรับ:
  // 1/9/69
  // 01/9/69
  // 1/09/2569
  // 01/09/2569
  // 1/9/2026
  // =========================

  const parts =
    text.split('/')

  if (parts.length === 3) {
    const day =
      Number(parts[0])

    const month =
      Number(parts[1])

    const rawYear =
      Number(parts[2])

    if (
      Number.isInteger(day) &&
      Number.isInteger(month) &&
      Number.isInteger(rawYear) &&
      day >= 1 &&
      day <= 31 &&
      month >= 1 &&
      month <= 12
    ) {
      return formatDate(
        day,
        month,
        rawYear
      )
    }
  }

  // อ่านไม่ได้ ให้คืนค่าต้นฉบับ
  return text
}

const getDayFromThaiDate = (value) => {
  if (!value) return null

  const text = String(value).trim()

  const parts = text.split('/')

  if (parts.length !== 3) return null

  const day = Number(parts[0])

  return Number.isFinite(day)
    ? day
    : null
}

function EventMap({ rows }) {
  const mapRef = useRef(null)
  const mapInstanceRef = useRef(null)

  useEffect(() => {
    if (!mapRef.current) return
    if (!rows?.length) return

    // =========================
    // REMOVE OLD MAP
    // =========================

    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove()
      mapInstanceRef.current = null
    }


    // =========================
    // CREATE MAP
    // =========================

    const map = L.map(
      mapRef.current,
      {
        zoomControl: true,
        attributionControl: true,

        fadeAnimation: false,

        // ซูมละเอียด
        zoomSnap: 0.05,
        zoomDelta: 0.05,

        wheelPxPerZoomLevel: 200,
      }
    )

    mapInstanceRef.current = map


    // =========================
    // BASE MAP
    // =========================

    L.tileLayer(
        'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        {
            maxZoom: 19,
            crossOrigin: 'anonymous',
            attribution: '&copy; OpenStreetMap contributors',
        }
    ).addTo(map)


    // =========================
    // SPIDERFY SETTINGS
    // =========================

    // ระยะห่างของหมุดที่ถือว่า
    // ซ้อนหรือเบียดกัน หน่วย Pixel
    const OVERLAP_DISTANCE = 30

    // ระยะกางเริ่มต้น
    const SPIDER_RADIUS = 48

    // เวลาก่อนหุบกลับ
    // ให้มีเวลาขยับเมาส์ไปหาหมุดที่กาง
    const SPIDER_CLOSE_DELAY = 1200


    const markerItems = []

    const bounds = []

    let spiderState = null

    let closeSpiderTimer = null


    // =========================
    // TIMER
    // =========================

    const clearCloseSpiderTimer = () => {
      if (!closeSpiderTimer) return

      window.clearTimeout(
        closeSpiderTimer
      )

      closeSpiderTimer = null
    }


    // =========================
    // CLOSE SPIDER
    // =========================

    const unspiderfy = () => {
      clearCloseSpiderTimer()

      if (!spiderState) return


      spiderState.items.forEach(
        (item) => {

          item.marker.setLatLng(
            item.originalLatLng
          )

          item.marker.setZIndexOffset(
            item.baseZIndex
            )

                const markerElement =
                item.marker.getElement()

                if (markerElement) {
                markerElement.classList.remove(
                    'is-spiderfied'
                )
                }
        }
      )


      spiderState.legs.forEach(
        (leg) => {
          if (map.hasLayer(leg)) {
            map.removeLayer(leg)
          }
        }
      )


      spiderState = null
    }


    const scheduleUnspiderfy = () => {
      clearCloseSpiderTimer()

      closeSpiderTimer =
        window.setTimeout(
          () => {
            unspiderfy()
          },
          SPIDER_CLOSE_DELAY
        )
    }


    // =========================
    // FIND OVERLAPPING MARKERS
    // =========================

    const getNearbyMarkers = (
      hoveredItem
    ) => {

      const centerPoint =
        map.latLngToLayerPoint(
          hoveredItem.originalLatLng
        )


      return markerItems.filter(
        (item) => {

          const point =
            map.latLngToLayerPoint(
              item.originalLatLng
            )


          return (
            centerPoint.distanceTo(
              point
            ) <=
            OVERLAP_DISTANCE
          )
        }
      )
    }


    // =========================
    // SPIDERFY
    // =========================

    const spiderfyMarker = (
      hoveredItem
    ) => {

      clearCloseSpiderTimer()


      // ถ้าหมุดนี้อยู่ในชุดที่
      // กางอยู่แล้ว ไม่ต้องสร้างใหม่
      if (
        spiderState?.items.includes(
          hoveredItem
        )
      ) {
        return
      }


      // ปิดกลุ่มเดิมก่อน
      unspiderfy()


      const nearbyItems =
        getNearbyMarkers(
          hoveredItem
        )


      // ไม่มีหมุดทับกัน
      if (nearbyItems.length <= 1) {
        return
      }


      // =========================
      // หาจุดกึ่งกลางของกลุ่ม
      // =========================

      const points =
        nearbyItems.map(
          (item) =>
            map.latLngToLayerPoint(
              item.originalLatLng
            )
        )


      const centerX =
        points.reduce(
          (sum, point) =>
            sum + point.x,
          0
        ) / points.length


      const centerY =
        points.reduce(
          (sum, point) =>
            sum + point.y,
          0
        ) / points.length


      const centerPoint =
        L.point(
          centerX,
          centerY
        )


      const spiderLegs = []

      const total =
        nearbyItems.length


      // =========================
      // MOVE MARKERS
      // =========================

      nearbyItems.forEach(
        (item, index) => {

          let targetPoint


          // =========================
          // 2 - 8 จุด
          // กางเป็นวงกลม
          // =========================

          if (total <= 8) {

            const angle =
              -Math.PI / 2 +
              (
                index *
                Math.PI *
                2
              ) /
              total


            const radius =
              Math.max(
                SPIDER_RADIUS,
                total * 6
              )


            targetPoint =
              L.point(
                centerPoint.x +
                  Math.cos(angle) *
                    radius,

                centerPoint.y +
                  Math.sin(angle) *
                    radius
              )

          } else {

            // =========================
            // มากกว่า 8 จุด
            // กางแบบเกลียว
            // =========================

            const angle =
              index * 0.78


            const radius =
              34 +
              index * 5


            targetPoint =
              L.point(
                centerPoint.x +
                  Math.cos(angle) *
                    radius,

                centerPoint.y +
                  Math.sin(angle) *
                    radius
              )
          }


          const targetLatLng =
            map.layerPointToLatLng(
              targetPoint
            )


          // =========================
          // เส้นจากพิกัดจริง
          // =========================

         /* const leg =
            L.polyline(
              [
                item.originalLatLng,
                targetLatLng,
              ],
              {
                color: '#7b818a',

                weight: 1.4,

                opacity: 0.7,

                interactive: false,
              }
            ).addTo(map)
         

          spiderLegs.push(
            leg
          )

         */


          // =========================
          // ย้าย Marker
          // =========================

          item.marker.setLatLng(
            targetLatLng
          )


          // ให้อยู่เหนือเส้น
          item.marker.setZIndexOffset(
            10000 +
            item.baseZIndex +
            index
            )

            const markerElement =
            item.marker.getElement()

            if (markerElement) {
            markerElement.classList.add(
                'is-spiderfied'
            )
            }
        }
      )


      spiderState = {
        items: nearbyItems,
        legs: spiderLegs,
      }
    }


    // =========================
    // CREATE MARKERS
    // =========================

    rows.forEach(
      (row, index) => {

        const lat =
          row.latNumber

        const long =
          row.longNumber


        if (
          !Number.isFinite(lat) ||
          !Number.isFinite(long)
        ) {
          return
        }


        const category =
          EVENT_CATEGORIES.find(
            (item) =>
              item.code === Number(row.eventCode)
          )

        const color =
          category?.color || '#7c8b3a'

        const markerZIndex =
          category?.zIndex || 0 


        // =========================
        // ICON
        // =========================

        const markerIcon =
          L.divIcon({
            className:
              'section02-map-marker-wrapper',

            html: `
              <div
                class="section02-map-marker"
                style="
                  --marker-color:${color}
                "
              >
                <span></span>
              </div>
            `,

            iconSize: [28, 36],

            iconAnchor: [14, 34],

            popupAnchor: [0, -32],
          })


        const originalLatLng =
          L.latLng(
            lat,
            long
          )


        // =========================
        // MARKER
        // =========================

        const marker =
            L.marker(
                originalLatLng,
                {
                icon: markerIcon,

                zIndexOffset:
                    markerZIndex,

                riseOnHover: true,
                }
            ).addTo(map)


        const markerItem = {
            marker,
            originalLatLng,
            row,
            index,

            baseZIndex:
                markerZIndex,
        }


        markerItems.push(
          markerItem
        )


        // =========================
        // POPUP
        // =========================

        const popup =
          document.createElement(
            'div'
          )


        popup.className =
          'section02-map-popup'


        const title =
          document.createElement(
            'strong'
          )


        title.textContent =
          row.eventType ||
          'ไม่ระบุประเภท'


        const date =
          document.createElement(
            'span'
          )


        date.textContent =
          `วันที่เกิดเหตุ: ${
            row.eventDate || '-'
          }`


        const time =
          document.createElement(
            'span'
          )


        time.textContent =
          `เวลา: ${
            row.eventTime || '-'
          }`


        const coordinate =
          document.createElement(
            'small'
          )


        coordinate.textContent =
          `${lat.toFixed(6)}, ${long.toFixed(6)}`


        popup.appendChild(
          title
        )

        popup.appendChild(
          date
        )

        popup.appendChild(
          time
        )

        popup.appendChild(
          coordinate
        )


        marker.bindPopup(
          popup
        )


        // =========================
        // HOVER = SPIDERFY
        // =========================

        marker.on(
          'mouseover',
          () => {

            clearCloseSpiderTimer()

            spiderfyMarker(
              markerItem
            )
          }
        )


        marker.on(
          'mouseout',
          () => {

            if (spiderState) {
              scheduleUnspiderfy()
            }
          }
        )


        // เมื่อเปิด Popup
        // อย่าเพิ่งหุบ
        marker.on(
          'popupopen',
          () => {
            clearCloseSpiderTimer()
          }
        )


        marker.on(
          'popupclose',
          () => {

            if (spiderState) {
              scheduleUnspiderfy()
            }
          }
        )


        bounds.push(
          originalLatLng
        )
      }
    )


    // =========================
    // MAP EVENTS
    // =========================

    map.on(
      'dragstart',
      unspiderfy
    )


    map.on(
      'zoomstart',
      unspiderfy
    )


    map.on(
      'click',
      () => {

        if (spiderState) {
          scheduleUnspiderfy()
        }
      }
    )


    // =========================
    // AUTO ZOOM
    // =========================

    if (bounds.length === 1) {

      map.setView(
        bounds[0],
        15
      )

    } else if (bounds.length > 1) {

      map.fitBounds(
        bounds,
        {
          padding: [35, 35],

          maxZoom: 15,
        }
      )
    }


    requestAnimationFrame(
      () => {
        map.invalidateSize()
      }
    )


    // =========================
    // CLEANUP
    // =========================

    return () => {

      clearCloseSpiderTimer()

      map.remove()

      mapInstanceRef.current =
        null
    }

  }, [rows])


  return (
    <div
      ref={mapRef}
      className="section02-leaflet-map"
    />
  )
}

const Section02Editor = forwardRef(
  function Section02Editor({
    report,
    center,
    month,
    year,
    canEdit,
    onDataChange,
  sctAggregate,
    }, ref) {

  const fileInputRef = useRef(null)



  const previewRef = useRef(null)
  const pageRef = useRef(null)

  const [previewScale, setPreviewScale] = useState(1)

  const [rows, setRows] = useState([])
  const [rowsPerPage, setRowsPerPage] = useState(14)
  const [previewPage, setPreviewPage] = useState(0)
  const [message, setMessage] = useState('')

  const [messageType, setMessageType] =
    useState('')

  const [sectionLoading, setSectionLoading] =
    useState(true)

  const [sectionSaving, setSectionSaving] =
    useState(false)  

    // =========================
    // SAVE SECTION 02
    // =========================

    const saveSectionData = async (
    nextRows,
    nextRowsPerPage
    ) => {
    if (!report?.id) {
        setMessage(
        'ไม่พบ Report ID สำหรับบันทึกข้อมูล'
        )
        setMessageType('error')
        return false
    }

    if (!canEdit) {
        setMessage(
        'บัญชีนี้ไม่มีสิทธิ์แก้ไขรายงานของศูนย์นี้'
        )
        setMessageType('error')
        return false
    }

    setSectionSaving(true)

    try {
        const { error } = await supabase
        .from('monthly_report_sections')
        .upsert(
            {
            report_id: report.id,
            section_no: 2,

            content: {
                rows: nextRows,
                rowsPerPage:
                nextRowsPerPage,
            },

            updated_at:
                new Date().toISOString(),
            },
            {
            onConflict:
                'report_id,section_no',
            }
        )

        if (error) {
        console.error(
            'Save Section 02 error:',
            error
        )

        setMessage(
            error.message ||
            'ไม่สามารถบันทึกข้อมูลได้'
        )

        setMessageType('error')

        return false
        }

        onDataChange?.()

        return true

    } catch (error) {
        console.error(
        'Save Section 02 error:',
        error
        )

        setMessage(
        'ไม่สามารถบันทึกข้อมูลได้'
        )

        setMessageType('error')

        return false

    } finally {
        setSectionSaving(false)
    }
    }

    // =========================
    // LOAD SECTION 02
    // =========================

    useEffect(() => {
    let cancelled = false

    const loadSectionData = async () => {
        if (sctAggregate) {
          const aggregate = sctAggregate.sections[2]
          setRows(aggregate?.rows || [])
          setRowsPerPage(aggregate?.rowsPerPage || 14)
          setPreviewPage(0)
          setMessage('')
          setSectionLoading(false)
          return
        }
        if (!report?.id) {
        setRows([])
        setRowsPerPage(14)
        setSectionLoading(false)
        return
        }

        setSectionLoading(true)

        setRows([])
        setRowsPerPage(14)
        setPreviewPage(0)

        const { data, error } =
        await supabase
            .from(
            'monthly_report_sections'
            )
            .select('content')
            .eq('report_id', report.id)
            .eq('section_no', 2)
            .maybeSingle()

        if (cancelled) return

        if (error) {
        console.error(
            'Load Section 02 error:',
            error
        )

        setMessage(
            'ไม่สามารถโหลดข้อมูลที่บันทึกไว้ได้'
        )

        setMessageType('error')

        setSectionLoading(false)
        return
        }

        if (!data) {
        // ยังไม่เคยบันทึกหัวข้อนี้
        setRows([])
        setRowsPerPage(14)
        setPreviewPage(0)

        setSectionLoading(false)
        return
        }

        const content =
        data.content || {}

        const savedRows =
        Array.isArray(content.rows)
            ? content.rows
            : []

        const rawRowsPerPage =
        Number(content.rowsPerPage)

        const savedRowsPerPage =
        [12, 14, 16].includes(
            rawRowsPerPage
        )
            ? rawRowsPerPage
            : 14

        setRows(savedRows)

        setRowsPerPage(
        savedRowsPerPage
        )

        setPreviewPage(0)

        setMessage(
        `โหลดข้อมูลที่บันทึกไว้ ${savedRows.length} รายการ`
        )

        setMessageType('success')

        setSectionLoading(false)
    }

    loadSectionData()

    return () => {
        cancelled = true
    }
    }, [report?.id, sctAggregate])
  

    // =========================
    // AUTO FIT A4 PREVIEW
    // =========================

    useEffect(() => {
    const previewElement =
        previewRef.current

    if (!previewElement) return

    const updatePreviewScale = () => {
        const styles =
        window.getComputedStyle(
            previewElement
        )

        const paddingLeft =
        parseFloat(styles.paddingLeft) || 0

        const paddingRight =
        parseFloat(styles.paddingRight) || 0

        const availableWidth =
        previewElement.clientWidth -
        paddingLeft -
        paddingRight

        const a4Width = 1120

        const nextScale =
        Math.min(
            1,
            availableWidth / a4Width
        )

        setPreviewScale(
        Math.max(0.2, nextScale)
        )
    }

    updatePreviewScale()

    const resizeObserver =
        new ResizeObserver(
        updatePreviewScale
        )

    resizeObserver.observe(
        previewElement
    )

    return () => {
        resizeObserver.disconnect()
    }
    }, [])

  // =========================
  // แบ่งหน้าตารางอัตโนมัติ
  // =========================

  const tablePages = useMemo(() => {
    const pages = []

    for (
      let i = 0;
      i < rows.length;
      i += rowsPerPage
    ) {
      pages.push(
        rows.slice(i, i + rowsPerPage)
      )
    }

    return pages
  }, [rows, rowsPerPage])

  // หน้า 0 = Summary
  // หน้า 1... = ตาราง

  const summary = useMemo(() => {
    const categoryCounts =
      Object.fromEntries(
        EVENT_CATEGORIES.map(
          (item) => [
            item.code,
            0,
          ]
        )
      )

    const timeCounts = {
        morning: 0,
        evening: 0,
        night: 0,
    }

    const dateCounts = {}

    let previousMonthCount = 0

    rows.forEach((row) => {
        // =========================
        // จัดกลุ่มตามรหัสเหตุ
        // =========================

        const eventCode =
          Number(row.eventCode)

        if (
          [1, 2, 3, 4].includes(
            eventCode
          )
        ) {
          categoryCounts[eventCode] += 1
        }

        // =========================
        // วันเกิดเหตุ
        // =========================

        if (row.eventDate) {
          dateCounts[row.eventDate] =
            (dateCounts[row.eventDate] || 0) + 1

          const parts =
            String(row.eventDate).split('/')

          if (parts.length === 3) {
            const eventMonth =
              Number(parts[1])

            const eventYear =
              Number(parts[2])

            const eventMonthKey =
              eventYear * 12 + eventMonth

            const reportMonthKey =
              year * 12 + month

            if (eventMonthKey < reportMonthKey) {
              previousMonthCount += 1
            }
          }
        }


        // =========================
        // ช่วงเวลา
        // =========================

        const time =
        String(row.eventTime || '').trim()

        const hour =
        Number(time.split(':')[0])

        if (!Number.isNaN(hour)) {
        if (hour >= 8 && hour < 16) {
            timeCounts.morning += 1
        } else if (hour >= 16) {
            timeCounts.evening += 1
        } else {
            timeCounts.night += 1
        }
        }
    })


    const categories =
      EVENT_CATEGORIES
        .map((item) => {
          const count =
            categoryCounts[item.code] || 0

          return {
            ...item,
            count,
            percent:
              rows.length > 0
                ? (count / rows.length) * 100
                : 0,
          }
        })
        .sort(
          (a, b) =>
            b.count - a.count
        )


    const dates =
      Object.entries(dateCounts)
        .filter(([date]) => {
          const parts =
            String(date).split('/')

          if (parts.length !== 3) {
            return false
          }

          const dateMonth =
            Number(parts[1])

          const dateYear =
            Number(parts[2])

          return (
            dateMonth === month &&
            dateYear === year
          )
        })
        .sort(
          (a, b) =>
            b[1] - a[1]
        )


    const topDate =
        dates.length > 0
        ? {
            date: dates[0][0],
            count: dates[0][1],
            }
        : null


    const topCategory =
      rows.length > 0 &&
      categories.length > 0
          ? categories[0]
          : null


    const timeGroups = [
        {
        id: 'morning',
        label: 'กะที่ 1',
        time: '08:00 - 16:00',
        count: timeCounts.morning,
        },
        {
        id: 'evening',
        label: 'กะที่ 2',
        time: '16:00 - 00:00',
        count: timeCounts.evening,
        },
        {
        id: 'night',
        label: 'กะที่ 3',
        time: '00:00 - 08:00',
        count: timeCounts.night,
        },
    ]


    const topTime =
      rows.length > 0
          ? [...timeGroups].sort(
              (a, b) =>
                  b.count - a.count
            )[0]
          : null

    return {
        total: rows.length,

        activeDays:
          dates.length,

        categories,

        timeGroups,

        topDate,

        topCategory,

        topTime,

        dateCounts,

        previousMonthCount,
    }
  }, [rows, month, year])


   

    const maxTimeCount = useMemo(() => {
        return Math.max(
            ...summary.timeGroups.map(
            (item) => item.count
            ),
            1
        )
    }, [summary.timeGroups])

    const calendarData = useMemo(() => {
        const gregorianYear = year - 543

        const daysInMonth =
            new Date(
            gregorianYear,
            month,
            0
            ).getDate()

        const firstDay =
            new Date(
            gregorianYear,
            month - 1,
            1
            ).getDay()

        const countsByDay = {}

        Object.entries(
            summary.dateCounts
        ).forEach(([date, count]) => {
            const parts =
            String(date).split('/')

            if (parts.length !== 3) {
            return
            }

            const day =
            Number(parts[0])

            const dateMonth =
            Number(parts[1])

            const dateYear =
            Number(parts[2])

            if (
            dateMonth === month &&
            dateYear === year
            ) {
            countsByDay[day] = count
            }
        })

        const maxCount =
            Math.max(
            ...Object.values(
                countsByDay
            ),
            1
            )

        const cells = []

        // ช่องว่างก่อนวันที่ 1
        for (
            let i = 0;
            i < firstDay;
            i += 1
        ) {
            cells.push({
            empty: true,
            key: `empty-${i}`,
            })
        }

        // วันที่จริง
        for (
            let day = 1;
            day <= daysInMonth;
            day += 1
        ) {
            const count =
            countsByDay[day] || 0

            cells.push({
            day,
            count,
            intensity:
                count > 0
                ? count / maxCount
                : 0,
            key: `day-${day}`,
            })
        }

        return {
            cells,
            maxCount,
        }
        }, [
        month,
        year,
        summary.dateCounts,
        ])

    // =========================
    // MAP PAGE DATA
    // =========================

    const mapRows = useMemo(() => {
    return rows
        .map((row, index) => {
        const lat = Number(
            String(row.lat ?? '')
            .trim()
            .replace(',', '.')
        )

        const long = Number(
            String(row.long ?? '')
            .trim()
            .replace(',', '.')
        )

        if (
            !Number.isFinite(lat) ||
            !Number.isFinite(long)
        ) {
            return null
        }

        if (
            lat < -90 ||
            lat > 90 ||
            long < -180 ||
            long > 180
        ) {
            return null
        }

        return {
            ...row,

            mapIndex: index,

            latNumber: lat,
            longNumber: long,
        }
        })
        .filter(Boolean)
    }, [rows])


    // มีพิกัดอย่างน้อย 1 จุด
    // จึงสร้างหน้า Map
    const hasMapPage =
    mapRows.length > 0


    // index ของหน้า Map
    // หน้า 0 = Summary
    // หน้า 1... = ตาราง
    // หน้าสุดท้าย = Map
    const mapPageIndex =
    1 + tablePages.length


    const totalPages =
    1 +
    tablePages.length +
    (hasMapPage ? 1 : 0)

  // =========================
  // DOWNLOAD EXCEL TEMPLATE
  // =========================

  const downloadTemplate = () => {
    const workbook = XLSX.utils.book_new()

    const worksheetData = [
      EXCEL_HEADERS,
    ]
    const worksheet =
      XLSX.utils.aoa_to_sheet(
        worksheetData
      )
    
    
    // =========================
    // EXCEL TEMPLATE TIME FORMAT
    // Column C = เวลา
    // Column H = เวลาเกิดเหตุ
    // =========================

    // เตรียมพื้นที่กรอกข้อมูล 2,000 แถว
    const MAX_TEMPLATE_ROWS = 2000

    for (
      let row = 2;
      row <= MAX_TEMPLATE_ROWS + 1;
      row++
    ) {
      // Column C : เวลา
      worksheet[`C${row}`] = {
        t: 's',
        v: '',
        z: '@',
      }

      // Column H : เวลาเกิดเหตุ
      worksheet[`H${row}`] = {
        t: 's',
        v: '',
        z: '@',
      }
    }

    // ขยายขอบเขต Worksheet
    worksheet['!ref'] =
      `A1:L${MAX_TEMPLATE_ROWS + 1}`
  

    worksheet['!cols'] = [
      { wch: 8 },   // ลำดับ
      { wch: 14 },  // วันที่ข้อมูล
      { wch: 10 },  // เวลา
      { wch: 24 },  // Operator
      { wch: 28 },  // ประเภทเหตุ
      { wch: 10 },  // รหัสเหตุ
      { wch: 14 },  // วันที่เกิดเหตุ
      { wch: 12 },  // เวลาเกิดเหตุ
      { wch: 22 },  // ที่มา alarm
      { wch: 16 },  // IP
      { wch: 16 },  // Lat
      { wch: 16 },  // Long
    ]

    XLSX.utils.book_append_sheet(
      workbook,
      worksheet,
      'ข้อมูลเหตุการณ์'
    )

    // Sheet คำอธิบาย
    const guideData = [
      ['แบบฟอร์มรายงานประจำเดือน'],
      [],
      ['รหัสเหตุ', 'หมวดเหตุการณ์'],
      [1, 'เหตุการณ์รุนแรง/ความไม่สงบ'],
      [2, 'เหตุจากระบบ (LPR/AI)'],
      [3, 'อาชญากรรมทั่วไป'],
      [4, 'อุบัติเหตุ'],
      [],
      [
        'ประเภทเหตุ',
        'กรอกชื่อเหตุการณ์จริง เช่น ลักทรัพย์, ทะเลาะวิวาท, รถต้องสงสัย',
      ],
      [
        'รหัสเหตุ',
        'กรอกเลข 1 - 4 เพื่อใช้จัดกลุ่มสำหรับกราฟและสรุปรายงาน',
      ],
      [
        'หมายเหตุ',
        'ห้ามเปลี่ยนชื่อหัวคอลัมน์ใน Sheet ข้อมูลเหตุการณ์',
      ],
      [
        'Lat / Long',
        'ใช้สำหรับสร้างแผนที่จุดเกิดเหตุ',
      ],
    ]

    const guideSheet =
      XLSX.utils.aoa_to_sheet(
        guideData
      )

    guideSheet['!cols'] = [
      { wch: 26 },
      { wch: 65 },
    ]

    XLSX.utils.book_append_sheet(
      workbook,
      guideSheet,
      'คำอธิบาย'
    )

    const centerName =
      center?.code ||
      center?.name ||
      'CENTER'

    XLSX.writeFile(
      workbook,
      `Monthly_Report_${centerName}_${month}_${year}.xlsx`
    )
  }

  // =========================
  // UPLOAD EXCEL
  // =========================

  const handleExcelUpload = (event) => {
    const file =
      event.target.files?.[0]

    if (!file) return

    setMessage('')
    setMessageType('')

    const reader = new FileReader()

    reader.onload = async (e) => {
      try {
        const data =
          new Uint8Array(
            e.target.result
          )

        
        const workbook = XLSX.read(data, {
          type: 'array',
          cellDates: false,
        })


        const sheet =
          workbook.Sheets[
            'ข้อมูลเหตุการณ์'
          ] ||
          workbook.Sheets[
            workbook.SheetNames[0]
          ]

        if (!sheet) {
          setMessage(
            'ไม่พบ Sheet ข้อมูลเหตุการณ์'
          )
          return
        }

        
        const imported = XLSX.utils.sheet_to_json(
          sheet,
          {
            defval: '',
            raw: true,
          }
        )


        const cleaned =
          imported
            .filter((row) =>
              Object.values(row).some(
                (value) =>
                  String(value).trim() !== ''
              )
            )
            .map((row, index) => ({
              no:
                row['ลำดับ'] ||
                index + 1,

              dataDate:
                normalizeEventDate(
                    row['วันที่ข้อมูล']
                ),

              dataTime:
                normalizeExcelTime(
                  row['เวลา']
                ),

              operator:
                row[
                  'เจ้าหน้าที่ Operator'
                ] || '',

              eventType:
                row['ประเภทเหตุ'] ||
                '',

              eventCode:
                Number(
                  formatExcelValue(
                    row['รหัสเหตุ']
                  )
                ),
                

              eventDate:
                normalizeEventDate(
                    row['วันที่เกิดเหตุ']
                ),

              eventTime:
                normalizeExcelTime(
                  row['เวลาเกิดเหตุ']
                ),
              source:
                row['ที่มา alarm'] ||
                '',

              ipAddress:
                row['IP Address'] ||
                '',

              lat:
                row['Lat'] ||
                '',

              long:
                row['Long'] ||
                '',
            }))

            const invalidEventCodeRows =
              cleaned.filter(
                (row) =>
                  ![1, 2, 3, 4].includes(
                    row.eventCode
                  )
              )

            if (invalidEventCodeRows.length > 0) {
              setMessage(
                `พบข้อมูล ${invalidEventCodeRows.length} รายการ ที่รหัสเหตุไม่ถูกต้อง กรุณากรอกรหัสเหตุเป็น 1, 2, 3 หรือ 4`
              )

              setMessageType('error')

              return
            }

        setRows(cleaned)
        setPreviewPage(0)

        const saved =
        await saveSectionData(
            cleaned,
            rowsPerPage
        )

        if (!saved) {
        return
        }

        setMessage(
        `นำเข้าและบันทึกข้อมูลสำเร็จ ${cleaned.length} รายการ`
        )

        setMessageType('success')
      } catch (error) {
        console.error(
            'Excel import error:',
            error
        )

        setRows([])
        setPreviewPage(0)

        setMessage(
            'ไม่สามารถอ่านไฟล์ Excel ได้'
        )

        setMessageType('error')
        }
    }

    reader.readAsArrayBuffer(file)

    // เลือกไฟล์เดิมซ้ำได้
    event.target.value = ''
  }

  

  const waitForPreviewRender = () =>
    new Promise((resolve) => {
        requestAnimationFrame(() => {
        requestAnimationFrame(resolve)
        })
    })

    const blobToDataUrl = (blob) =>
    new Promise((resolve, reject) => {

        const reader =
        new FileReader()

        reader.onloadend = () =>
        resolve(reader.result)

        reader.onerror =
        reject

        reader.readAsDataURL(
        blob
        )

    })


    const prepareLeafletTilesForCapture =
    async (rootNode) => {

        const mapNode =
        rootNode?.querySelector(
            '.section02-leaflet-map'
        )


        // หน้าที่ไม่ใช่ Map
        if (!mapNode) {
        return () => {}
        }


        const start =
        Date.now()

        const timeout =
        10000

        let tiles = []


        // =========================
        // รอ Tile โหลดให้ครบก่อน
        // =========================

        while (
        Date.now() - start <
        timeout
        ) {

        tiles =
            Array.from(
            mapNode.querySelectorAll(
                '.leaflet-tile'
            )
            )


        const ready =
            tiles.length > 0 &&
            tiles.every(
            (img) =>
                img.complete &&
                img.naturalWidth > 0 &&
                img.classList.contains(
                'leaflet-tile-loaded'
                )
            )


        if (ready) {
            break
        }


        await new Promise(
            (resolve) =>
            setTimeout(
                resolve,
                150
            )
        )
        }


        const allReady =
        tiles.length > 0 &&
        tiles.every(
            (img) =>
            img.complete &&
            img.naturalWidth > 0
        )


        // ห้ามสร้าง PDF ถ้า
        // Tile ยังไม่พร้อม
        if (!allReady) {

        throw new Error(
            'แผนที่ยังโหลดไม่ครบ กรุณาลองสร้าง PDF ใหม่อีกครั้ง'
        )

        }


        // =========================
        // สำรอง URL เดิม
        // =========================

        const backups =
        tiles.map(
            (img) => ({
            img,
            src: img.src,
            srcset:
                img.getAttribute(
                'srcset'
                ),
            })
        )


        // =========================
        // แปลง Tile เป็น Data URL
        // เพื่อให้ html2canvas จับได้แน่นอน
        // =========================

        await Promise.all(

        backups.map(
            async ({
            img,
            src,
            }) => {

            const response =
                await fetch(
                src,
                {
                    mode: 'cors',
                    credentials:
                    'omit',
                    cache:
                    'force-cache',
                }
                )


            if (!response.ok) {

                throw new Error(
                `โหลดแผนที่ไม่สำเร็จ (${response.status})`
                )

            }


            const blob =
                await response.blob()


            const dataUrl =
                await blobToDataUrl(
                blob
                )


            img.removeAttribute(
                'srcset'
            )

            img.src =
                dataUrl


            if (img.decode) {

                try {

                await img.decode()

                } catch {
                // ไม่ต้องทำอะไร
                }

            }

            }
        )

        )


        // รอ DOM วาด Tile
        // หลังเปลี่ยนเป็น Data URL
        await new Promise(
        (resolve) => {

            requestAnimationFrame(
            () => {

                requestAnimationFrame(
                resolve
                )

            }
            )

        }
        )


        // =========================
        // คืน Tile เดิมหลัง Capture
        // =========================

        return () => {

        backups.forEach(
            ({
            img,
            src,
            srcset,
            }) => {

            img.src =
                src


            if (srcset) {

                img.setAttribute(
                'srcset',
                srcset
                )

            }

            }
        )

        }

    }

    const captureCurrentPage =
        async () => {

            const node =
            pageRef.current


            if (!node) {

            throw new Error(
                'ไม่พบหน้ารายงานสำหรับส่งออก'
            )

            }


            if (
            document.fonts?.ready
            ) {

            await document.fonts.ready

            }


            await waitForPreviewRender()


            const originalTransform =
            node.style.transform

            const originalTransformOrigin =
            node.style.transformOrigin

            node.style.transform =
            'none'

            node.style.transformOrigin =
            'top left'


            let restoreTiles =
            () => {}


            try {

            restoreTiles =
                await prepareLeafletTilesForCapture(
                node
                )


            const canvas =
                await html2canvas(
                node,
                {
                    width: 1120,
                    height: 792,

                    backgroundColor:
                    '#ffffff',

                    scale: 2,

                    useCORS: true,

                    allowTaint: false,

                    logging: false,

                    onclone: (clonedDocument) => {

                      // =========================
                      // FIX DONUT COLOR
                      // =========================

                     


                      // =========================
                      // FIX LEAFLET MAP
                      // =========================

                      const mapNode =
                          clonedDocument.querySelector(
                              '.section02-leaflet-map'
                          )

                      if (mapNode) {

                          mapNode
                              .querySelectorAll(
                                  '.leaflet-tile'
                              )
                              .forEach((tile) => {

                                  tile.style.opacity = '1'
                                  tile.style.visibility = 'visible'
                                  tile.style.filter = 'none'
                                  tile.style.transition = 'none'

                              })

                          const tilePane =
                              mapNode.querySelector(
                                  '.leaflet-tile-pane'
                              )

                          if (tilePane) {
                              tilePane.style.opacity = '1'
                              tilePane.style.filter = 'none'
                          }

                      }

                                   },

                    
                        

                    imageTimeout:
                    15000,

                    scrollX: 0,
                    scrollY: 0,

                    windowWidth:
                    1120,

                    windowHeight:
                    792,
                }
                )


            return canvas.toDataURL(
                'image/png'
            )

            } finally {

                restoreTiles()

                node.style.transform =
                    originalTransform

                node.style.transformOrigin =
                    originalTransformOrigin

            }

        }
    

    // =========================
    // SAVE CURRENT PAGE AS PNG
    // =========================

    const saveCurrentPageAsImage = async () => {
    const node = pageRef.current

    if (!node) {
        setMessage(
        'ไม่พบหน้ารายงานสำหรับบันทึกภาพ'
        )
        setMessageType('error')
        return
    }

    try {
        setMessage('')
        setMessageType('')

        // รอ Font โหลดให้ครบก่อนสร้างภาพ
        if (document.fonts?.ready) {
        await document.fonts.ready
        }

        const dataUrl =
            await captureCurrentPage()

        

        const link =
        document.createElement('a')

        const centerName =
        center?.code ||
        center?.name ||
        'CENTER'

        const pageNumber =
        String(
            previewPage + 1
        ).padStart(2, '0')

        link.download =
        `Monthly_Report_${centerName}_${month}_${year}_Page_${pageNumber}.png`

        link.href = dataUrl

        document.body.appendChild(link)

        link.click()

        document.body.removeChild(link)

        setMessage(
        `บันทึกหน้าที่ ${pageNumber} เป็นภาพเรียบร้อยแล้ว`
        )

        setMessageType('success')

    } catch (error) {
        console.error(
        'Export PNG error:',
        error
        )

        setMessage(
        'ไม่สามารถบันทึกภาพรายงานได้'
        )

        setMessageType('error')
    }
    }

    // =========================
    // PDF EXPORT API
    // =========================

    useImperativeHandle(
    ref,
    () => ({
        isReady: () =>
        !sectionLoading,

        hasData: () =>
        rows.length > 0,

        exportPdfPages: async () => {
        if (
            sectionLoading ||
            rows.length === 0
        ) {
            return []
        }

        const originalPage =
            previewPage

        const pages = []

        try {
            for (
            let pageIndex = 0;
            pageIndex < totalPages;
            pageIndex += 1
            ) {
            setPreviewPage(pageIndex)

            await waitForPreviewRender()

            const dataUrl =
                await captureCurrentPage()

            pages.push({
                sectionNo: 2,
                orientation: 'landscape',
                dataUrl,
            })
            }

            return pages

        } finally {
            setPreviewPage(
            originalPage
            )

            await waitForPreviewRender()
        }
        },
    }),
    [
        sectionLoading,
        rows.length,
        totalPages,
        previewPage,
    ]
    )  

  // =========================
  // RENDER
  // =========================

  return (
    <div
        className={
            canEdit
            ? 'section02-editor is-editing'
            : 'section02-editor is-preview'
        }
    >

      {/* LEFT PANEL */}
       
      {canEdit && ( 
      <aside className="section02-panel">

        <div className="section02-panel-head">
          <span>หัวข้อ 02</span>
          <h3>
            รายงานประจำเดือน
          </h3>
          <p>
            นำเข้าข้อมูลและจัดทำ
            Infographic
          </p>
        </div>


        <div className="section02-panel-block">

          <label>
            ข้อมูล Excel
          </label>

          <button
            type="button"
            className="section02-button"
            onClick={downloadTemplate}
          >
            ↓ ดาวน์โหลดแบบฟอร์ม Excel
          </button>

          <button
            type="button"
            className="section02-button primary"

            disabled={
                !canEdit ||
                sectionLoading ||
                sectionSaving
            }

            onClick={() =>
              fileInputRef.current?.click()
            }
          >
            {sectionSaving
                ? 'กำลังบันทึก...'
                : '↑ อัปโหลดข้อมูล Excel'}
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls"
            hidden
            onChange={handleExcelUpload}
          />

        </div>


        {message && (
            <div
                className={`section02-message ${messageType}`}
            >
                {message}
            </div>
        )}


        <div className="section02-panel-block">

          <label>
            จำนวนรายการ
          </label>

          <strong className="section02-big-value">
            {rows.length}
          </strong>

          <small>
            รายการในเดือนนี้
          </small>

        </div>


        <div className="section02-panel-block">

          <label>
            จำนวนแถวต่อหน้าตาราง
          </label>

          <select
            value={rowsPerPage}

            disabled={
                !canEdit ||
                sectionLoading ||
                sectionSaving
            }

            onChange={async (e) => {
                const nextRowsPerPage =
                    Number(e.target.value)

                setRowsPerPage(
                    nextRowsPerPage
                )

                setPreviewPage(0)

                const saved =
                    await saveSectionData(
                    rows,
                    nextRowsPerPage
                    )

                if (saved) {
                    setMessage(
                    'บันทึกการตั้งค่าหน้าตารางเรียบร้อยแล้ว'
                    )

                    setMessageType('success')
                }
                }}
          >
            <option value={12}>
              12 แถว
            </option>

            <option value={14}>
              14 แถว
            </option>

            <option value={16}>
              16 แถว
            </option>
          </select>

          <small>
            ตารางจะเพิ่ม/ลดหน้า
            อัตโนมัติ
          </small>

        </div>


        <div className="section02-panel-block">

          <label>
            หน้ารายงาน
          </label>

          <button
            className={
              previewPage === 0
                ? 'section02-page-button active'
                : 'section02-page-button'
            }
            onClick={() =>
              setPreviewPage(0)
            }
          >
            01 · หน้าสรุป
          </button>

          {tablePages.map(
            (_, index) => (
              <button
                key={index}
                className={
                  previewPage ===
                  index + 1
                    ? 'section02-page-button active'
                    : 'section02-page-button'
                }
                onClick={() =>
                  setPreviewPage(
                    index + 1
                  )
                }
              >
                {String(
                  index + 2
                ).padStart(2, '0')}
                {' · '}
                ตาราง หน้า {index + 1}
              </button>
            )
          )}

          {hasMapPage && (

            <button
                type="button"

                className={
                previewPage === mapPageIndex
                    ? 'section02-page-button active'
                    : 'section02-page-button'
                }

                onClick={() =>
                setPreviewPage(mapPageIndex)
                }
            >

                {String(
                mapPageIndex + 1
                ).padStart(2, '0')}

                {' · '}

                แผนที่จุดเกิดเหตุ

            </button>

            )}

        </div>

        <div className="section02-panel-block">

            <label>
                ส่งออกรายงาน
            </label>

            <button
                type="button"
                className="section02-button"
                onClick={
                saveCurrentPageAsImage
                }
            >
                ↓ บันทึกหน้าปัจจุบันเป็น PNG
            </button>

            <small>
                บันทึกหน้าที่กำลังเปิดอยู่
                เป็นภาพ A4 แนวนอน
            </small>

            </div>


        <div className="section02-page-summary">
          ทั้งหมด {totalPages} หน้า
          <small>
            หน้าสรุป 1 หน้า +
            ตาราง {tablePages.length} หน้า
            {hasMapPage && (
                <> + แผนที่ 1 หน้า</>
            )}
          </small>
        </div>

      </aside>

      )}

      {/* PREVIEW PAGE NAVIGATION */}

        {!canEdit && (

        <div className="section02-viewer-toolbar">

            <div className="section02-viewer-pages">

            <button
                type="button"
                className={
                previewPage === 0
                    ? 'section02-viewer-page active'
                    : 'section02-viewer-page'
                }
                onClick={() =>
                setPreviewPage(0)
                }
            >
                01 · หน้าสรุป
            </button>


            {tablePages.map(
                (_, index) => (

                <button
                    type="button"
                    key={index}
                    className={
                    previewPage === index + 1
                        ? 'section02-viewer-page active'
                        : 'section02-viewer-page'
                    }
                    onClick={() =>
                    setPreviewPage(
                        index + 1
                    )
                    }
                >
                    {String(
                    index + 2
                    ).padStart(2, '0')}

                    {' · '}

                    ตาราง หน้า {index + 1}
                </button>

                )
            )}


            {hasMapPage && (

                <button
                type="button"
                className={
                    previewPage === mapPageIndex
                    ? 'section02-viewer-page active'
                    : 'section02-viewer-page'
                }
                onClick={() =>
                    setPreviewPage(
                    mapPageIndex
                    )
                }
                >
                {String(
                    mapPageIndex + 1
                ).padStart(2, '0')}

                {' · '}

                แผนที่จุดเกิดเหตุ
                </button>

            )}

            </div>


            <span className="section02-viewer-total">
            ทั้งหมด {totalPages} หน้า
            </span>

        </div>

        )}


      {/* RIGHT PREVIEW */}

      <main
        className="section02-preview"
        ref={previewRef}
        >

        <div
            className="section02-paper-stage"
            style={{
            width:
                1120 * previewScale,
            height:
                792 * previewScale,
            }}
        >

        {previewPage === 0 ? (

          <div
            ref={pageRef}
            className="section02-summary-preview"
            style={{
                transform:
                `scale(${previewScale})`,
            }}
          >

            <span>
              LIVE PREVIEW
            </span>

            <h2>
              รายงานสรุป Heat Map
              ประจำเดือน {THAI_MONTHS[month]} พ.ศ. {year}
            </h2>

            <p>
              {getCenterReportLabel(center)}
              {' · '}
              ประจำเดือน {THAI_MONTHS[month]}
              {' · '}
              พ.ศ. {year}
            </p>

            <div className="section02-infographic">

                <div className="section02-overview-card">

                  <span className="section02-card-label">
                    ภาพรวมเหตุการณ์
                  </span>

                  <div className="section02-overview-total">

                    <div className="section02-overview-main-icon">
                      <Siren />
                    </div>

                    <div className={`section02-overview-total-value${
                        Number(summary.total) >= 10000
                          ? ' is-five-digits'
                          : Number(summary.total) >= 1000
                            ? ' is-four-digits'
                            : Number(summary.total) >= 100
                              ? ' is-three-digits'
                              : ''
                      }`}>
                      <strong className="section02-total-number">
                        {summary.total}
                      </strong>

                      <span className="section02-total-label">
                        เหตุการณ์
                      </span>
                    </div>

                  </div>


                  <div className="section02-overview-mini">

                    <div>
                      <span className="section02-overview-mini-icon">
                        <CalendarDays />
                      </span>

                      <span className="section02-overview-mini-text">
                        <small>เกิดเหตุรวม</small>

                        <strong>
                          {summary.activeDays} วัน
                        </strong>
                      </span>
                    </div>


                    <div>
                      <span className="section02-overview-mini-icon">
                        <Clock3 />
                      </span>

                      <span className="section02-overview-mini-text">
                        <small>ช่วงเวลาสูงสุด</small>

                        <strong>
                          {summary.topTime?.time || '-'}
                        </strong>
                      </span>
                    </div>


                    <div>
                      <span className="section02-overview-mini-icon">
                        <CarFront />
                      </span>

                      <span className="section02-overview-mini-text">
                        <small>ประเภทหลัก</small>

                        <strong>
                          {summary.topCategory?.name || '-'}
                        </strong>
                      </span>
                    </div>

                  </div>

                </div>

                <div className="section02-category-card">

                    <span className="section02-card-label">
                        ประเภทเหตุการณ์
                    </span>

                    <div className="section02-category-chart">

                        <div className="section02-donut">

                            <svg
                              className="section02-donut-svg"
                              viewBox="0 0 100 100"
                            >
                              <circle
                                cx="50"
                                cy="50"
                                r="40"
                                fill="none"
                                stroke="#edf0f3"
                                strokeWidth="20"
                              />

                              {summary.total > 0 &&
                                summary.categories.map(
                                  (item, index) => {

                                    const previousPercent =
                                      summary.categories
                                        .slice(0, index)
                                        .reduce(
                                          (sum, category) =>
                                            sum + category.percent,
                                          0
                                        )

                                    return (
                                      <circle
                                        key={item.code}
                                        cx="50"
                                        cy="50"
                                        r="40"
                                        fill="none"
                                        stroke={item.color}
                                        strokeWidth="20"
                                        pathLength="100"
                                        strokeDasharray={`${item.percent} ${100 - item.percent}`}
                                        strokeDashoffset={-previousPercent}
                                        transform="rotate(-90 50 50)"
                                      />
                                    )
                                  }
                                )}
                            </svg>

                            <div className="section02-donut-center">
                              <strong>{summary.total}</strong>
                              <span>เหตุการณ์</span>
                            </div>

                          </div>


                        <div className="section02-donut-legend">

                        {summary.categories.length > 0 ? (

                            summary.categories.map(
                              (item) => (    

                                <div
                                    className="section02-donut-legend-row"
                                    key={item.name}
                                    >

                                    <span
                                        className="section02-donut-dot"
                                        style={{
                                          background: item.color,
                                        }}
                                    />

                                    <strong className="section02-donut-label">
                                        {item.name}
                                    </strong>

                                    <span className="section02-donut-count">
                                        {item.count} เหตุการณ์
                                    </span>

                                    <strong className="section02-donut-percent">
                                        {item.percent.toFixed(1)}%
                                    </strong>

                                </div>

                            )
                            )

                        ) : (

                            <div className="section02-donut-empty">
                            ยังไม่มีข้อมูล
                            </div>

                        )}

                        </div>

                    </div>

                    </div>


                <div className="section02-time-card">

                    <span className="section02-card-label">
                        ช่วงเวลาที่เกิดเหตุ
                    </span>

                    <div className="section02-time-chart">

                        {summary.timeGroups.map(
                        (item, index) => {

                            const percent =
                            (item.count / maxTimeCount) * 100

                            return (
                            <div
                                className="section02-time-bar-row"
                                key={item.id}
                            >

                                <div className="section02-time-info">

                                <strong>
                                    {item.label}
                                </strong>

                                <small>
                                    {item.time}
                                </small>

                                </div>


                                <div className="section02-time-track">

                                <div
                                    className={`section02-time-fill time-${index + 1}`}
                                    style={{
                                    width:
                                        `${percent}%`,
                                    }}
                                />

                                </div>


                                <strong className="section02-time-count">
                                {item.count}
                                </strong>

                            </div>
                            )
                        }
                        )}

                    </div>


                    {summary.topTime && (
                        <div className="section02-time-highlight">

                        <span>
                            ช่วงเวลาที่พบเหตุสูงสุด
                        </span>

                        <strong>
                            {summary.topTime.time}
                            {' จำนวน '}
                            {summary.topTime.count} เหตุการณ์
                        </strong>

                        </div>
                    )}

                    </div>


                <div className="section02-calendar-card">

                    <span className="section02-card-label">
                        ปฏิทินวันเกิดเหตุ
                        {' '}
                        ({THAI_MONTHS[month]} {year})
                    </span>

                    <div className="section02-calendar-weekdays">

                        {[
                        'อา',
                        'จ',
                        'อ',
                        'พ',
                        'พฤ',
                        'ศ',
                        'ส',
                        ].map((day) => (
                        <span key={day}>
                            {day}
                        </span>
                        ))}

                    </div>


                    <div className="section02-calendar-grid">

                        {calendarData.cells.map(
                        (cell) => {

                            if (cell.empty) {
                            return (
                                <div
                                key={cell.key}
                                className="section02-calendar-cell empty"
                                />
                            )
                            }

                            const alpha =
                            cell.count > 0
                                ? 0.16 +
                                cell.intensity * 0.72
                                : 0

                            return (
                            <div
                                key={cell.key}
                                className={
                                cell.count > 0
                                    ? 'section02-calendar-cell active'
                                    : 'section02-calendar-cell'
                                }
                                style={
                                cell.count > 0
                                    ? {
                                        background:
                                        `rgba(155, 18, 44, ${alpha})`,
                                    }
                                    : undefined
                                }
                            >

                                <span>
                                {cell.day}
                                </span>

                                {cell.count > 0 && (
                                <small>
                                    {cell.count}
                                </small>
                                )}

                            </div>
                            )
                        }
                        )}

                    </div>


                    <div className="section02-calendar-note">

                      <span>
                        สีเข้ม = จำนวนเหตุการณ์มาก
                      </span>

                      {summary.previousMonthCount > 0 && (
                        <span className="section02-previous-month">
                          เหตุจากเดือนก่อน{' '}
                          {summary.previousMonthCount} เหตุการณ์
                        </span>
                      )}

                      {summary.topDate && (
                        <strong>
                          สูงสุด {summary.topDate.date}
                          {' · '}
                          {summary.topDate.count} เหตุการณ์
                        </strong>
                      )}

                    </div>

                    </div>

                    <div className="section02-insight-card">

                        <span className="section02-card-label">
                            สรุปประเด็นสำคัญ
                        </span>

                        <div className="section02-insight-grid">

                            <div className="section02-insight-row">
                            <strong>01</strong>

                            <span className="section02-insight-text">
                                <span className="section02-insight-line1">
                                {summary.topCategory
                                    ? `${summary.topCategory.name} เป็นเหตุการณ์หลักของเดือน`
                                    : 'ยังไม่มีข้อมูล'}
                                </span>

                                {summary.topCategory && (
                                <span className="section02-insight-line2">
                                    จำนวน {summary.topCategory.count} เหตุการณ์
                                </span>
                                )}
                            </span>
                            </div>


                            <div className="section02-insight-row">
                            <strong>02</strong>

                            <span className="section02-insight-text">
                                <span className="section02-insight-line1">
                                {summary.topTime
                                    ? `พบเหตุสูงสุดในช่วง ${summary.topTime.time}`
                                    : 'ยังไม่มีข้อมูล'}
                                </span>

                                {summary.topTime && (
                                <span className="section02-insight-line2">
                                    จำนวน {summary.topTime.count} เหตุการณ์
                                </span>
                                )}
                            </span>
                            </div>


                            <div className="section02-insight-row">
                            <strong>03</strong>

                            <span className="section02-insight-text">
                                <span className="section02-insight-line1">
                                {summary.topDate
                                    ? `วันที่เกิดเหตุสูงสุด ${summary.topDate.date}`
                                    : 'ยังไม่มีข้อมูล'}
                                </span>

                                {summary.topDate && (
                                <span className="section02-insight-line2">
                                    จำนวน {summary.topDate.count} เหตุการณ์
                                </span>
                                )}
                            </span>
                            </div>

                        </div>

                        </div>

                </div>

          </div>

        ) : hasMapPage &&
                previewPage === mapPageIndex ? (

            <div
                ref={pageRef}
                className="section02-map-preview"
                style={{
                transform:
                    `scale(${previewScale})`,
                }}
            >

                <span>
                MAP PREVIEW
                </span>

                <h2>
                แผนที่จุดเกิดเหตุ
                ประจำเดือน {THAI_MONTHS[month]} พ.ศ. {year}
                </h2>

                <p>
                {getCenterReportLabel(center)}
                {' · '}
                ประจำเดือน {THAI_MONTHS[month]}
                {' · '}
                พ.ศ. {year}
                </p>


                <div className="section02-map-content">

                    <div className="section02-map-frame">

                        <EventMap
                        rows={mapRows}
                        />

                    </div>


                    <div className="section02-map-bottom">

                        <div className="section02-map-legend">

                            {summary.categories.map(
                                (item) => (

                                <div
                                className="section02-map-legend-item"
                                key={item.name}
                                >

                                <span
                                    className="section02-map-legend-color"
                                    style={{
                                      background: item.color,
                                    }}
                                />

                                <strong>
                                    {item.name}
                                </strong>

                                <small>
                                    {item.count} เหตุการณ์
                                </small>

                                </div>

                            )
                            )}

                        </div>


                        <div className="section02-map-total">

                            <strong>
                            {mapRows.length}
                            </strong>

                            <span>
                            จุดพิกัด
                            </span>

                        </div>

                        </div>

                    </div>

            </div>

            ) : (

          <div
            ref={pageRef}
            className="section02-table-preview"
            style={{
                transform:
                `scale(${previewScale})`,
            }}
          >

            <div className="section02-table-title">
              <span>
                ตารางสรุป Heat Map
              </span>

              <strong>
                หน้า {previewPage}
              </strong>
            </div>

            <div className="section02-table-wrap">

              <table>
                <thead>
                  <tr>
                    <th>ลำดับ</th>
                    <th>วันที่ข้อมูล</th>
                    <th>เวลา</th>
                    <th>
                      เจ้าหน้าที่ Operator
                    </th>
                    <th>ประเภทเหตุ</th>
                    <th>วันที่เกิดเหตุ</th>
                    <th>เวลาเกิดเหตุ</th>
                    <th>ที่มา alarm</th>
                    <th>IP Address</th>
                    <th>Lat</th>
                    <th>Long</th>
                  </tr>
                </thead>

                <tbody>
                  {tablePages[
                    previewPage - 1
                  ]?.map(
                    (row, index) => (
                      <tr key={index}>
                        <td>{row.no}</td>
                        <td>
                          {row.dataDate}
                        </td>
                        <td>
                          {row.dataTime}
                        </td>
                        <td>
                          {row.operator}
                        </td>
                        <td>
                          {row.eventType}
                        </td>
                        <td>
                          {row.eventDate}
                        </td>
                        <td>
                          {row.eventTime}
                        </td>
                        <td>
                          {row.source}
                        </td>
                        <td>
                          {row.ipAddress}
                        </td>
                        <td>
                          {row.lat}
                        </td>
                        <td>
                          {row.long}
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>

            </div>

          </div>

        )}

        </div>

      </main>

    </div>
  )
})

export default Section02Editor
// SCT_MONTHLY_LAYOUT_FIX_V5: event-count width adapts from 100+

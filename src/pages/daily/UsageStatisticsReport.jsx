import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import liff from '@line/liff'
import './UsageStatisticsReport.css'
import UsageYearlyTable from './UsageYearlyTable'

const usageSections = [
  {
    id: 'daily',
    title: 'บันทึกสถิติรายวัน',
    description: 'บันทึกและแก้ไขข้อมูลรายวัน พร้อมสรุปสถิติเดือนปัจจุบัน และแชร์ LINE Flex',
  },
  {
    id: 'yearly',
    title: 'สถิติการใช้งานรายปี',
    description: 'แสดงสถิติรายเดือนตั้งแต่ พ.ศ. 2566 พร้อมสรุปยอดสะสมทั้งหมด',
  },
]

const incidentTypes = [
  { key: 'unrest', label: 'เหตุก่อความไม่สงบ' },
  { key: 'accident', label: 'อุบัติเหตุทางถนน' },
  { key: 'crime', label: 'อาชญากรรม' },
  { key: 'lpr_ai', label: 'เหตุการณ์จากระบบ LPR / AI' },
]

const UNSAVED_WARNING = 'มีข้อมูลที่ยังไม่ได้บันทึก ต้องการทิ้งข้อมูลที่แก้ไขหรือไม่?'

// Default to yesterday in the user's local timezone (including month/year rollover).
function getYesterdayLocalDate() {
  const today = new Date()
  today.setDate(today.getDate() - 1)
  const year = today.getFullYear()
  const month = String(today.getMonth() + 1).padStart(2, '0')
  const day = String(today.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/* =========================================
   MONTHLY USAGE - LINE FLEX MESSAGE
========================================= */

const usageFlexColors = {
  unrest: '#E05567',
  accident: '#DFA600',
  crime: '#00A88B',
  lpr_ai: '#0EA5E9',
}

function createUsageMonthlyFlex({
  centerName,
  reportMonth,
  totals,
  throughDate, confirmed, legacy,
}) {
  const [year, month] = reportMonth.split('-').map(Number)

  const monthName = new Intl.DateTimeFormat('th-TH', {
    month: 'long',
  }).format(new Date(year, month - 1, 1))

  const periodText = `${monthName} ${year + 543}`

  const formatCount = (value) =>
    Number(value ?? 0).toLocaleString('th-TH')

  const grandTotal = incidentTypes.reduce(
    (sum, item) => sum + Number(totals[item.key] ?? 0),
    0
  )

  return {
    type: 'flex',
    altText: `สรุปสถิติการใช้งาน ${centerName} เดือน${periodText}`,

    contents: {
      type: 'bubble',
      size: 'mega',

      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#6B1B35',
        paddingAll: '18px',
        spacing: 'sm',
        contents: [
          {
            type: 'text',
            text: 'รายงานสถิติการใช้งานระบบ',
            weight: 'bold',
            size: 'md',
            color: '#FFFFFF',
            wrap: true,
          },
          {
            type: 'text',
            text: centerName,
            size: 'sm',
            color: '#FFFFFF',
            wrap: true,
          },
          {
            type: 'text',
            text: `ข้อมูลถึงวันที่ ${throughDate}`,
            size: 'sm',
            color: '#FFE0EA',
          },
          ...(confirmed || legacy ? [{type:'text',text:confirmed?'ยืนยันครบทุกศูนย์ถึงวันที่อ้างอิง':'ข้อมูลย้อนหลังเดิม ยังไม่ยืนยันความครบถ้วน',size:'xs',color:'#FFE0EA',wrap:true}] : []),
        ],
      },

      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '18px',
        spacing: 'lg',

        contents: [
          ...incidentTypes.map((item) => ({
            type: 'box',
            layout: 'horizontal',
            alignItems: 'center',

            contents: [
              {
                type: 'text',
                text: '●',
                color: usageFlexColors[item.key],
                size: 'sm',
                flex: 0,
              },
              {
                type: 'text',
                text: item.label,
                size: 'sm',
                color: '#334155',
                wrap: true,
                flex: 1,
                margin: 'sm',
              },
              {
                type: 'text',
                text: formatCount(totals[item.key]),
                weight: 'bold',
                color: '#0F172A',
                size: 'md',
                align: 'end',
                flex: 0,
              },
            ],
          })),

          {
            type: 'separator',
          },

          {
            type: 'box',
            layout: 'horizontal',
            alignItems: 'center',
            contents: [
              {
                type: 'text',
                text: 'รวมเหตุการณ์ทั้งหมด',
                weight: 'bold',
                size: 'sm',
                color: '#6B1B35',
                flex: 1,
              },
              {
                type: 'text',
                text: formatCount(grandTotal),
                weight: 'bold',
                size: 'xl',
                color: '#6B1B35',
                align: 'end',
                flex: 0,
              },
            ],
          },
        ],
      },
    },
  }
}

function UsageStatisticsReport({ profile }) {
  const [activeSection, setActiveSection] = useState(null)
  const [hasUnsavedYearly, setHasUnsavedYearly] = useState(false)
  const [isImportingYearly, setIsImportingYearly] = useState(false)
  const [yearlyToolbarTarget, setYearlyToolbarTarget] = useState(null)

  const [usageDate, setUsageDate] = useState(getYesterdayLocalDate)

  const yesterdayDate = getYesterdayLocalDate()

  const daysScrollRef = useRef(null)
  const [centers, setCenters] = useState([])
  const [centersError, setCentersError] = useState('')

  // VSS_USAGE_CENTER_V1
  // VSS_USAGE_CENTER_V2_ALL_HISTORY
  // VSS_USAGE_CENTER_V4_ALL_STATUS
  const canWriteOtherCenters = ['admin', 'supervisor'].includes(profile?.role)
  const canManageAllCenters = canWriteOtherCenters || Number(profile?.center_id) === 10
  const [selectedCenterId, setSelectedCenterId] = useState(
    Number(profile?.center_id) === 10 ? '10' : canManageAllCenters ? '' : String(profile?.center_id ?? '')
  )

  const isCenter = Number(selectedCenterId) === 10
  const canWriteSelected = !isCenter && (canWriteOtherCenters || Number(profile?.center_id) === Number(selectedCenterId))
  const [statusRows, setStatusRows] = useState([])
  const [aggregateMode, setAggregateMode] = useState(false)
  const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
  const reportMonth = usageDate.slice(0, 7)
  const [reportYear, reportMonthNumber] = reportMonth.split('-').map(Number)
  const daysInReportMonth = new Date(reportYear, reportMonthNumber, 0).getDate()
  const reportDates = Array.from(
    { length: daysInReportMonth },
    (_, index) => `${reportMonth}-${String(index + 1).padStart(2, '0')}`
  )

  const selectionKey = `${selectedCenterId}|${reportMonth}`
  const isCombined = isCenter && aggregateMode
  const statusesFor = date => statusRows.filter(s => s.usage_date === date)
  const selectedStatuses = statusesFor(usageDate)
  const completeFor = date => { const rows = statusesFor(date); return rows.length > 0 && rows.every(s => s.confirmed) }
  const allCompleteThroughDate = usageDate <= today && reportDates.filter(d => d <= usageDate).every(completeFor)
  const [loadedKey, setLoadedKey] = useState('')
  const [dailyCountsByDate, setDailyCountsByDate] = useState({})
  const [savedCountsByDate, setSavedCountsByDate] = useState({})
  const [editedUsageCells, setEditedUsageCells] = useState({})
  const [isLoadingUsage, setIsLoadingUsage] = useState(false)
  const [usageLoadError, setUsageLoadError] = useState('')
  const [usageSaveError, setUsageSaveError] = useState('')
  const [isSavingUsage, setIsSavingUsage] = useState(false)

  // สถานะกำลังแชร์ LINE Flex
  const [isSharingUsageLine, setIsSharingUsageLine] =
    useState(false)

  const [reloadVersion, setReloadVersion] = useState(0)

  const hasUnsavedUsage = Object.keys(editedUsageCells).length > 0
  const isDataReady = Boolean(
    selectedCenterId &&
      loadedKey === selectionKey &&
      !isLoadingUsage &&
      !usageLoadError
  )

  // Read only active centers; regular users see their own center.
  useEffect(() => {
    let active = true

    const loadCenters = async () => {
      setCentersError('')
      if (!canManageAllCenters && !profile?.center_id) {
        setCenters([])
        return
      }

      let query = supabase
        .from('centers')
        .select('id, name, code, active')
        .eq('active', true)
        .order('name')

      if (!canManageAllCenters) {
        query = query.eq('id', profile.center_id)
      }

      const { data, error } = await query
      if (!active) return

      if (error) {
        console.error('Load usage centers error:', error)
        setCenters([])
        setCentersError(error.message || 'ไม่สามารถโหลดรายชื่อศูนย์ได้')
        return
      }
      setCenters((data || []).map(center => Number(center.id) === 10 ? { ...center, name: 'ศปก.ตร.สน.' } : center))
    }

    loadCenters()
    return () => { active = false }
  }, [canManageAllCenters, profile?.center_id])

  useEffect(() => {
    if (!canManageAllCenters) {
      setSelectedCenterId(String(profile?.center_id ?? ''))
    }
  }, [canManageAllCenters, profile?.center_id])

  // Reload when the selected center/month changes. Ignore late replies.
  useEffect(() => {
    let active = true

    setStatusRows([])
    setAggregateMode(false)
    setDailyCountsByDate({})
    setSavedCountsByDate({})
    setEditedUsageCells({})
    setLoadedKey('')
    setUsageLoadError('')
    setUsageSaveError('')
    setIsLoadingUsage(Boolean(selectedCenterId && reportMonth))

    if (!selectedCenterId || !reportMonth) {
      return () => { active = false }
    }

    const loadDailyUsage = async () => {
      try {
        const { data, error } = await supabase.rpc('vss_usage_month', {
          p_center: Number(selectedCenterId), p_month: `${reportMonth}-01`
        })
        if (!active) return
        if (error) throw error
        const mapped = {}
        for (const row of data.rows || []) {
          if (!mapped[row.usage_date]) mapped[row.usage_date] = {}
          if (row.event_count != null) mapped[row.usage_date][row.incident_type] = Number(row.event_count)
        }
        setStatusRows(data.statuses || [])
        setAggregateMode(Boolean(data.aggregate))

        setDailyCountsByDate(mapped)
        setSavedCountsByDate(mapped)
        setLoadedKey(selectionKey)
        setUsageLoadError('')
      } catch (error) {
        if (!active) return
        console.error('Load daily usage error:', error)
        setUsageLoadError(error.message || 'ไม่สามารถโหลดข้อมูลได้')
      } finally {
        if (active) setIsLoadingUsage(false)
      }
    }

    loadDailyUsage()
    return () => { active = false }
  }, [selectedCenterId, reportMonth, daysInReportMonth, reloadVersion])

  // Warn on refresh/closing the tab when local changes have not been saved.
  useEffect(() => {
    if (!hasUnsavedUsage) return undefined
    const warnBeforeUnload = (event) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [hasUnsavedUsage])

  // Keep the selected day visible when opening the form or choosing another day.
  useEffect(() => {
    if (activeSection !== 'daily') return
    const scroller = daysScrollRef.current
    const selectedHeader = scroller?.querySelector('[data-usage-selected="true"]')
    if (!scroller || !selectedHeader) return

    const scrollRect = scroller.getBoundingClientRect()
    const selectedRect = selectedHeader.getBoundingClientRect()
    const centeredLeft = scroller.scrollLeft + selectedRect.left - scrollRect.left -
      (scroller.clientWidth - selectedRect.width) / 2

    scroller.scrollTo({ left: Math.max(0, centeredLeft), behavior: 'smooth' })
  }, [activeSection, usageDate])

  const discardLocalChanges = () => {
    setDailyCountsByDate(savedCountsByDate)
    setEditedUsageCells({})
  }

  const confirmDiscard = () =>
    !(hasUnsavedUsage || hasUnsavedYearly) ||
    window.confirm(UNSAVED_WARNING)

  const handleBack = () => {
    if (isSavingUsage || isLoadingUsage || isImportingYearly) return
    if (!confirmDiscard()) return
    if (hasUnsavedUsage) discardLocalChanges()
    setActiveSection(null)
  }

  const handleDateChange = (nextDate) => {
    if (!nextDate || nextDate < '2023-01-01' || nextDate > today || isSavingUsage) return
    if (nextDate === usageDate) return
    // A different day becomes the *only* editable column. Don't silently keep
    // unsaved edits in a different day's locked column.
    if (!confirmDiscard()) return
    if (hasUnsavedUsage) discardLocalChanges()
    setUsageDate(nextDate)
  }

  const handleCenterChange = (nextCenterId) => {
    if (
      nextCenterId === selectedCenterId ||
      isSavingUsage ||
      isImportingYearly
    ) return
    if (!confirmDiscard()) return
    setSelectedCenterId(nextCenterId)
  }

  const handleReloadUsage = () => {
    if (isSavingUsage || !confirmDiscard()) return
    setReloadVersion((version) => version + 1)
  }

  const handleDailyCountChange = (date, type, rawValue) => {
    if (!canWriteSelected || !isDataReady || isSavingUsage || date !== usageDate || date > today) return

    const nextValue = Math.max(0, Math.trunc(Number(rawValue) || 0))
    const originalValue = savedCountsByDate[date]?.[type] ?? null
    const cellKey = `${date}|${type}`

    setDailyCountsByDate((previous) => ({
      ...previous,
      [date]: { ...(previous[date] || {}), [type]: nextValue },
    }))

    setEditedUsageCells((previous) => {
      const updated = { ...previous }
      if (nextValue === originalValue) delete updated[cellKey]
      else updated[cellKey] = true
      return updated
    })
  }

  // Save all four values and confirmation atomically. Existing utilized_count is untouched.
  const handleSaveUsage = async () => {
    if (isSavingUsage || !isDataReady || !canWriteSelected || usageDate > today) return
    const values = Object.fromEntries(incidentTypes.map(t => [t.key, Number(dailyCountsByDate[usageDate]?.[t.key] ?? 0)]))
    const expected = Object.fromEntries(incidentTypes.map(t => [t.key, savedCountsByDate[usageDate]?.[t.key] ?? null]))
    if (!Object.values(values).every(n => Number.isSafeInteger(n) && n >= 0 && n <= 2147483647)) {
      window.alert('กรุณากรอกจำนวนเต็มที่ถูกต้อง'); return
    }
    if (!window.confirm('ยืนยันตัวเลขทั้ง 4 ประเภท (ช่องว่างจะบันทึกเป็น 0) สำหรับวันที่ ' + usageDate + '?')) return
    setIsSavingUsage(true)
    setUsageSaveError('')
    try {
      const { error } = await supabase.rpc('vss_usage_save', {p_center:Number(selectedCenterId),p_date:usageDate,p_values:values,p_expected:expected})
      if (error) throw error
      setEditedUsageCells({})
      setLoadedKey('')
      setReloadVersion(v => v + 1)
      window.alert('บันทึกและยืนยันข้อมูลครบ 4 ประเภทแล้ว')
    } catch (error) {
      setUsageSaveError(error.message || 'บันทึกไม่สำเร็จ')
    } finally { setIsSavingUsage(false) }
  }

   /* =========================================
   LOAD MONTHLY TOTALS FOR LINE FLEX
    ========================================= */

    const loadUsageMonthlyTotals = async () => {
    if (!selectedCenterId || !isDataReady) {
        throw new Error('กรุณาเลือกศูนย์และรอโหลดข้อมูลให้เสร็จ')
    }

    if (hasUnsavedUsage) {
        throw new Error('กรุณาบันทึกข้อมูลที่แก้ไขก่อนแชร์ LINE')
    }

    const { data, error } = await supabase.rpc('vss_usage_month', {
      p_center:Number(selectedCenterId),p_month:`${reportMonth}-01`
    })
    if (error) throw error
    if (usageDate > today) throw new Error('ไม่สามารถแชร์วันที่ในอนาคต')
    const totals = Object.fromEntries(
        incidentTypes.map(t => [t.key, 0])
    )

    for (const row of data.rows || []) {
        if (
            row.usage_date <= usageDate &&
            Object.prototype.hasOwnProperty.call(totals, row.incident_type)
        ) {
            totals[row.incident_type] += Number(row.event_count ?? 0)
        }
    }

    const confirmed = Boolean(data.aggregate) &&
        reportDates.filter(d => d <= usageDate).every(d => {
            const rows = (data.statuses || []).filter(
                s => s.usage_date === d
            )

            return rows.length > 0 &&
                rows.every(s => s.confirmed)
        })

    return {
        totals,
        confirmed,
        legacy: isCenter && !data.aggregate
    }
    }

    /* =========================================
    SHARE MONTHLY USAGE VIA LINE FLEX
    ========================================= */

    const handleShareUsageLine = async () => {
    if (isSharingUsageLine || isSavingUsage) return

    if (hasUnsavedUsage) {
        window.alert('กรุณาบันทึกข้อมูลก่อนแชร์ LINE')
        return
    }

    if (!selectedCenterId || !isDataReady) {
        window.alert('กรุณาเลือกศูนย์และรอโหลดข้อมูลให้เสร็จ')
        return
    }

    const liffId = import.meta.env.VITE_LIFF_ID

    if (!liffId) {
        window.alert('ไม่พบการตั้งค่า LIFF ID')
        return
    }

    setIsSharingUsageLine(true)

    try {
        // 1. อ่านยอดรวมจาก Supabase
        const {totals, confirmed, legacy} = await loadUsageMonthlyTotals()

        // 2. หาชื่อศูนย์ที่กำลังเลือก
        const selectedCenter = centers.find(
        (center) =>
            String(center.id) === String(selectedCenterId)
        )

        if (!selectedCenter) {
        throw new Error('ไม่พบข้อมูลศูนย์ที่เลือก')
        }

        const centerName = selectedCenter.code
        ? `${selectedCenter.name} (${selectedCenter.code})`
        : selectedCenter.name

        // 3. สร้าง Flex Message
        const flexMessage = createUsageMonthlyFlex({
        centerName,
        reportMonth,
        totals,
        throughDate: new Intl.DateTimeFormat('th-TH-u-ca-buddhist',{dateStyle:'long',timeZone:'Asia/Bangkok'}).format(new Date(usageDate+'T12:00:00+07:00')),
        confirmed, legacy,
        })

        // 4. เริ่ม LINE LIFF
        await liff.init({ liffId })

        // 5. ตรวจสอบ LINE Login
        if (!liff.isLoggedIn()) {
        liff.login({
            redirectUri: window.location.href,
        })
        return
        }

        // 6. ตรวจสอบความสามารถในการแชร์
        if (!liff.isApiAvailable('shareTargetPicker')) {
        throw new Error(
            'ไม่สามารถเปิดหน้าต่างแชร์ LINE ได้ กรุณาตรวจสอบการตั้งค่า LIFF'
        )
        }

        // 7. เปิดหน้าต่างเลือกเพื่อนหรือกลุ่ม LINE
        await liff.shareTargetPicker(
        [flexMessage],
        {
            isMultiple: true,
        }
        )

    } catch (error) {
        console.error('Usage LINE Flex Error:', error)

        window.alert(
        `แชร์ LINE ไม่สำเร็จ: ${
            error?.message || 'เกิดข้อผิดพลาด'
        }`
        )

    } finally {
        setIsSharingUsageLine(false)
    }
    }

  return (
    <div className="usage-report-page">
      <header className="usage-report-hero">
        <span className="usage-report-eyebrow">USAGE STATISTICS</span>
        <h1>รายงานสถิติการใช้งานระบบ</h1>
        <p>จัดการและสรุปสถิติการใช้งานระบบ ตั้งแต่วันที่ 1 มกราคม 2566</p>
      </header>

      {activeSection === null ? (
        <div className="usage-report-grid">
          {usageSections.map((section) => (
            <button
              key={section.id}
              type="button"
              className="usage-report-section usage-report-section--button"
              onClick={() => setActiveSection(section.id)}
            >
              <h2>{section.title}</h2>
              <p>{section.description}</p>
            </button>
          ))}
        </div>
      ) : (
        <div className="usage-report-section usage-report-section--detail">
          <button
            type="button"
            className="daily-hub-back-button"
            onClick={handleBack}
          >
            ← กลับไปเลือกหมวดสถิติ
          </button>

          <div
            className={`usage-report-center-bar ${
              activeSection === 'yearly'
                ? 'usage-report-center-bar--yearly'
                : ''
            }`}
          >
            <div className="usage-report-center-label">
              <strong>
                {activeSection === 'daily' ? (isCenter ? 'ศูนย์รวมสถิติรายวัน' : 'บันทึกสถิติรายวัน') : 'ศูนย์ที่จัดทำรายงาน'}
              </strong>
              <span>
                {activeSection === 'daily'
                  ? (isCenter ? 'รวมอัตโนมัติย้อนหลังตั้งแต่ พ.ศ. 2566 · อ่านอย่างเดียว' : 'บันทึกข้อมูลแยกตามวันที่และศูนย์ที่เลือก')
                  : canManageAllCenters
                    ? 'เลือกศูนย์ที่ต้องการดูสถิติ'
                    : 'ศูนย์ประจำบัญชีผู้ใช้งาน'}
              </span>
            </div>

            {activeSection === 'daily' && (
              <div className="usage-report-inline-date">
                <label htmlFor="usage-date">วันที่บันทึกสถิติ</label>
                <input
                  id="usage-date"
                  type="date"
                  min="2023-01-01"
                   max={today}
                  value={usageDate}
                  disabled={isSavingUsage}
                  onChange={(event) => handleDateChange(event.target.value)}
                />
              </div>
            )}

            {activeSection === 'yearly' && (
            <>
              <div className="usage-report-yearly-heading">
                <h2>สถิติการใช้งานรายปี</h2>
                <p>สรุปเหตุการณ์รายเดือน ตั้งแต่ พ.ศ. 2566 จนถึงปัจจุบัน</p>
              </div>

              <div
                ref={setYearlyToolbarTarget}
                className="usage-yearly-toolbar-target"
              />
            </>
          )}

            {canManageAllCenters ? (
              <select
                className="usage-report-center-select"
                value={selectedCenterId}
                disabled={isSavingUsage || isImportingYearly}
                onChange={(event) => handleCenterChange(event.target.value)}
              >
                <option value="">-- เลือกศูนย์ --</option>
                {centers.map((center) => (
                  <option key={center.id} value={String(center.id)}>
                    {center.name}{center.code ? ` (${center.code})` : ''}
                  </option>
                ))}
              </select>
            ) : (
              <div className="usage-report-center-locked">
                {centers.find((center) => String(center.id) === String(selectedCenterId))?.name ||
                  profile?.agency ||
                  (profile?.center_id ? `ศูนย์ ID: ${profile.center_id}` : 'บัญชียังไม่ผูกศูนย์')}
              </div>
            )}
          </div>

          {centersError && (
            <div className="usage-daily-error" role="alert">
              โหลดรายชื่อศูนย์ไม่สำเร็จ: {centersError}
            </div>
          )}

          {activeSection === 'daily' ? (
            <div className="usage-daily-form">
              {selectedCenterId && !isDataReady && !usageLoadError && (
                <div className="usage-daily-loading" role="status">
                  กำลังโหลดข้อมูลสถิติรายวัน...
                </div>
              )}

              {usageLoadError && (
                <div className="usage-daily-error" role="alert">
                  โหลดข้อมูลไม่สำเร็จ: {usageLoadError}{' '}
                  <button
                    type="button"
                    onClick={handleReloadUsage}
                    disabled={isSavingUsage}
                    style={{ marginLeft: 8, cursor: 'pointer' }}
                  >
                    ลองอีกครั้ง
                  </button>
                </div>
              )}

              {usageSaveError && (
                <div className="usage-daily-error" role="alert">
                  บันทึกไม่สำเร็จ: {usageSaveError}{' '}
                  <button
                    type="button"
                    onClick={handleReloadUsage}
                    disabled={isSavingUsage}
                    style={{ marginLeft: 8, cursor: 'pointer' }}
                  >
                    โหลดข้อมูลล่าสุด
                  </button>
                </div>
              )}


              {isDataReady && (
                <section className="vss-usage-status">
                  <div className="vss-usage-status-head">
                    <div><strong>สถานะการบันทึกทุกศูนย์</strong>
                      <small>{usageDate} · {isCenter && !aggregateMode ? 'ข้อมูลย้อนหลังเดิม (ก่อนเริ่มรวมอัตโนมัติ)' : 'ตรวจสอบจากการยืนยันบันทึกจริง'}</small></div>
                    <button type="button" onClick={handleReloadUsage} disabled={isSavingUsage}>↻ โหลดล่าสุด</button>
                  </div>
                  {isCenter && !aggregateMode ? <p>แสดงยอดเดิมของศูนย์ 10 · ไม่สามารถยืนยันความครบถ้วนย้อนหลังได้</p> : <>
                    <div className="vss-usage-status-summary">
                      <strong>{selectedStatuses.filter(s => s.confirmed).length}/{selectedStatuses.length} ศูนย์ยืนยันครบ</strong>
                      <span>{selectedStatuses.filter(s => !s.confirmed && s.recorded > 0).length} ยังไม่ยืนยัน / ไม่ครบ</span>
                      <span>{selectedStatuses.filter(s => !s.confirmed && s.recorded === 0).length} ยังไม่บันทึก</span>
                    </div>
                    {!selectedStatuses.length && <p>ไม่พบศูนย์ต้นทางสำหรับวันที่เลือก กรุณาตรวจการตั้งค่า</p>}
                    <div className="vss-usage-status-grid">
                    {selectedStatuses.map(s => <details key={s.center_id} className={`vss-usage-card ${s.confirmed ? 'done' : s.recorded ? 'partial' : 'missing'}`}>
                      <summary><strong>{s.name}</strong><span>{s.confirmed ? '✓ บันทึกครบ' : s.recorded ? '◷ ยังไม่ยืนยัน' : '○ ยังไม่บันทึก'} · {s.recorded}/4</span></summary>
                      {s.values != null ? incidentTypes.map(t => <div key={t.key}>{t.label}: <b>{s.values?.[t.key] ?? '—'}</b></div>) : <small>แสดงเฉพาะสถานะการบันทึกของศูนย์อื่น</small>}
                      {s.confirmed_at && <small>ยืนยัน {new Date(s.confirmed_at).toLocaleString('th-TH', {timeZone:'Asia/Bangkok'})}</small>}
                    </details>)}
                    </div>
                    {isCombined && !allCompleteThroughDate && (
                        <p className="vss-usage-warn">
                            ข้อมูลยังยืนยันไม่ครบทุกศูนย์
                            สามารถแชร์ยอดสะสมที่มีอยู่ได้
                        </p>
                    )}
                  </>}
                </section>
              )}

              <div className="usage-monthly-panels">
                <section className="usage-monthly-overview">
                  <div className="usage-monthly-overview-header">
                    <strong>ยอดสะสมถึงวันที่ {usageDate.slice(-2)}</strong>
                    <button
                        type="button"
                        className="usage-monthly-line-button"
                        onClick={handleShareUsageLine}
                        disabled={
                            !isDataReady ||
                            isSavingUsage ||
                            isSharingUsageLine ||
                            hasUnsavedUsage ||
                            usageDate > today
                        }
                        title={
                            hasUnsavedUsage
                            ? 'กรุณาบันทึกข้อมูลก่อนแชร์ LINE'
                            : 'แชร์สรุปสถิติผ่าน LINE Flex'
                        }
                        >
                        {isSharingUsageLine
                            ? 'กำลังแชร์...'
                            : 'แชร์ LINE'}
                        </button>
                  </div>

                  {incidentTypes.map((item) => {
                    const total = reportDates.reduce(
                      (sum, date) => sum + (date <= usageDate ? Number(dailyCountsByDate[date]?.[item.key] ?? 0) : 0),
                      0
                    )
                    return (
                      <div
                        className={`usage-monthly-overview-row usage-tone-${item.key}`}
                        key={item.key}
                      >
                        <span>{item.label}</span>
                        <strong>{total}</strong>
                      </div>
                    )
                  })}
                  <div className="vss-usage-completion-label">ศูนย์ที่ยืนยันครบ</div>
                </section>

                <section className="usage-monthly-days-panel">
                  <div className="usage-monthly-days-title">รายวันของเดือน</div>
                  <div className="usage-monthly-days-scroll" ref={daysScrollRef}>
                    <div
                      className="usage-monthly-days-inner"
                      style={{ '--usage-days': reportDates.length }}
                    >
                      <div className="usage-monthly-days-header">
                        {reportDates.map((date) => (
                          <span
                            key={date}
                            data-usage-selected={date === usageDate ? 'true' : undefined}
                            title={date === usageDate ? 'วันที่เลือกสำหรับบันทึกสถิติ' : 'ดูข้อมูลย้อนหลัง (แก้ไขไม่ได้)'}
                            style={
                                date === usageDate
                                    ? {
                                        // วันที่เลือก: สีฟ้า
                                        backgroundColor: 'rgba(56, 189, 248, 0.18)',
                                        color: '#eaf7ff',
                                        borderRadius: '6px',
                                        fontWeight: 800,
                                    }
                                    : date === yesterdayDate
                                    ? {
                                        // เมื่อวาน: สีเหลือง
                                        backgroundColor: 'rgba(245, 158, 11, 0.22)',
                                        color: '#fde68a',
                                        borderRadius: '6px',
                                        fontWeight: 800,
                                        }
                                    : date < yesterdayDate
                                        ? {
                                            // วันที่ผ่านมา: สีเขียว
                                            backgroundColor: 'rgba(34, 197, 94, 0.18)',
                                            color: '#86efac',
                                            borderRadius: '6px',
                                            fontWeight: 700,
                                        }
                                        : undefined
                                }
                          >
                            {Number(date.slice(-2))}
                          </span>
                        ))}
                      </div>

                      {incidentTypes.map((item) => (
                        <div className="usage-monthly-day-row" key={item.key}>
                          {reportDates.map((date) => (
                            <div className="usage-monthly-day-cell" key={date}>
                              <input
                                type="number"
                                min="0"
                                step="1"
                                placeholder="—"
                                disabled={!canWriteSelected || !isDataReady || isSavingUsage || date !== usageDate || date > today}
                                aria-label={`${item.label} วันที่ ${Number(date.slice(-2))}`}
                                title={!canWriteSelected ? 'อ่านอย่างเดียว' : date === usageDate ? 'แก้ไขได้: วันที่เลือก' : 'เลือกวันที่เพื่อแก้ไข'}
                                style={
                                    date === usageDate
                                        ? {
                                            // วันที่เลือก: สีฟ้า แก้ไขได้
                                            borderColor: '#38bdf8',
                                            backgroundColor: '#17354c',
                                            color: '#ffffff',
                                            opacity: 1,
                                        }
                                        : date === yesterdayDate
                                        ? {
                                            // เมื่อวาน: สีเหลือง
                                            borderColor: '#d97706',
                                            backgroundColor: '#45351e',
                                            color: '#fde68a',
                                            opacity: 1,
                                            cursor: 'not-allowed',
                                            }
                                        : date < yesterdayDate
                                            ? {
                                                // วันที่ผ่านมา: สีเขียว
                                                borderColor: '#15803d',
                                                backgroundColor: '#173c30',
                                                color: '#86efac',
                                                opacity: 1,
                                                cursor: 'not-allowed',
                                            }
                                            : {
                                                // วันที่ยังมาไม่ถึง
                                                opacity: 0.62,
                                                cursor: 'not-allowed',
                                            }
                                    }
                                value={dailyCountsByDate[date]?.[item.key] ?? ''}
                                onFocus={(event) => {
                                  event.target.select()
                                }}
                                onChange={(event) =>
                                  handleDailyCountChange(date, item.key, event.target.value)
                                }
                              />
                            </div>
                          ))}
                        </div>
                      ))}
                      <div className="vss-usage-completion-row">
                        {reportDates.map(date => { const rows = statusesFor(date); const n = rows.filter(r => r.confirmed).length;
                          const tone = date > today ? '' : completeFor(date) ? 'done' : n ? 'partial' : 'missing';
                          return <button type="button" key={date} className={`${tone} ${date === usageDate ? 'selected' : ''}`} onClick={() => handleDateChange(date)} title={`ยืนยันครบ ${n}/${rows.length} ศูนย์`}>{date > today || !rows.length ? '—' : `${n}/${rows.length}`}</button> })}
                      </div>
                    </div>
                  </div>
                </section>
              </div>

              <div className="usage-daily-save-actions">

                <div className="usage-day-color-legend">

                    <div className="usage-day-color-legend-item">
                    <span className="usage-day-color-swatch usage-day-color-swatch--green" />
                    <span>วันที่ผ่านมาแล้ว</span>
                    </div>

                    <div className="usage-day-color-legend-item">
                    <span className="usage-day-color-swatch usage-day-color-swatch--yellow" />
                    <span>เมื่อวาน</span>
                    </div>

                    <div className="usage-day-color-legend-item">
                    <span className="usage-day-color-swatch usage-day-color-swatch--blue" />
                    <span>{canWriteSelected ? 'วันที่เลือก / แก้ไขได้' : 'วันที่เลือก / อ่านอย่างเดียว'}</span>
                    </div>

                    <div className="usage-day-color-legend-item">
                    <span className="usage-day-color-swatch usage-day-color-swatch--gray" />
                    <span>วันที่ยังไม่ถึง</span>
                    </div>

                </div>

                {canWriteSelected && <button
                    type="button"
                    className="usage-daily-save-button"
                    onClick={handleSaveUsage}
                    disabled={
                    !selectedCenterId ||
                    isLoadingUsage ||
                    isSavingUsage ||
                    Boolean(usageLoadError) ||
                    usageDate > today || !isDataReady
                    }
                >
                    {isSavingUsage
                    ? 'กำลังบันทึก...'
                    : 'บันทึกและยืนยันข้อมูล'}
                </button>}

                </div>

            </div>
          ) : (
            <UsageYearlyTable
              key={selectedCenterId}
              selectedCenterId={selectedCenterId}
              readOnly={!canWriteSelected}
              onDirtyChange={setHasUnsavedYearly}
              onImportingChange={setIsImportingYearly}
              toolbarTarget={yearlyToolbarTarget}
              hideIntro
            />
          )}
        </div>
      )}
    </div>
  )
}

export default UsageStatisticsReport

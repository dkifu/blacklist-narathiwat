
import {useEffect,useMemo,useState} from 'react'
import {Plus,ChevronDown} from 'lucide-react'
import {supabase} from '../../lib/supabase'
import {repairCameras,normalizeRepairIp} from './repairCameraHelpers'
import './ManualRepairPicker.css'

export default function ManualRepairPicker({
  centerId,units,busy,onAdd
}) {
  const [open,setOpen]=useState(false)
  const [rows,setRows]=useState([])
  const [query,setQuery]=useState('')
  const [group,setGroup]=useState('')
  const [selected,setSelected]=useState([])
  const [reason,setReason]=useState('')
  const [loading,setLoading]=useState(false)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')

  useEffect(()=>{
    if(!open)return
    let alive=true
    setLoading(true)
    setError('')
    async function load(){
      const result=[]
      for(let offset=0;;offset+=500){
        const {data,error}=await supabase
          .from('camera_inventory')
          .select('id,name,ip,service_box,network_type')
          .eq('center_id',Number(centerId))
          .eq('is_active',true)
          .in('network_type',['general','checkpoint'])
          .order('id')
          .range(offset,offset+499)
        if(error)throw error
        result.push(...(data||[]))
        if((data||[]).length<500)break
      }
      if(alive)setRows(result)
    }
    load().catch(e=>{
      if(alive)setError(e.message||'โหลดทะเบียนกล้องไม่สำเร็จ')
    }).finally(()=>{
      if(alive)setLoading(false)
    })
    return ()=>{alive=false}
  },[open,centerId])

  const used=useMemo(()=>new Set(
    units.flatMap(repairCameras)
      .map(c=>normalizeRepairIp(c.ip))
  ),[units])

  const groups=useMemo(()=>{
    const map=new Map()
    for(const r of rows){
      const label=String(r.service_box||'').trim()
        || 'IP '+normalizeRepairIp(r.ip)
      const key=r.network_type+':'+label.toUpperCase()
      if(!map.has(key)){
        map.set(key,{key,label,network:r.network_type,cameras:[]})
      }
      map.get(key).cameras.push(r)
    }
    return [...map.values()].sort((a,b)=>
      a.label.localeCompare(b.label,'th',{numeric:true})
    )
  },[rows])

  const q=query.trim().toLowerCase()

  const filtered=groups.filter(g=>
    !q || g.label.toLowerCase().includes(q) ||
    g.cameras.some(c=>
      (String(c.ip)+' '+String(c.name)).toLowerCase().includes(q)
    )
  )

  const current=groups.find(g=>g.key===group)
  const cameras=current?.cameras||[]
  const available=cameras.filter(c=>!used.has(normalizeRepairIp(c.ip)))
  const ids=selected.filter(id=>available.some(c=>c.id===id))
  const disabled=busy||saving||loading

  function toggle(id){
    setSelected(old=>old.includes(id)
      ?old.filter(x=>x!==id):[...old,id])
  }

  async function submit(){
    if(disabled||!ids.length||ids.length>200||!reason.trim())return
    setSaving(true)
    try{
      const ok=await onAdd(ids,reason.trim())
      if(ok){
        setSelected([])
        setReason('')
        setOpen(false)
      }
    }finally{
      setSaving(false)
    }
  }

  return (
    <section className="manual-repair-picker">
      <button type="button"
        className="mr-heading"
        aria-expanded={open}
        disabled={busy||saving}
        onClick={()=>setOpen(v=>!v)}>
        <Plus size={16}/>
        แจ้งซ่อมเพิ่มเติม
        <ChevronDown size={15} style={{
          marginLeft:'auto',
          transform:open?'rotate(180deg)':'none'
        }}/>
      </button>

      {open&&(
        <div className="mr-body">

          {!current&&(
            <>
              <div className="mr-search">
                <input
                  value={query}
                  disabled={disabled}
                  placeholder="ค้นหาตู้ / ด่าน / IP กล้อง"
                  onChange={e=>{
                    setQuery(e.target.value)
                    setSelected([])
                  }}
                />
              </div>

              {loading&&<small>กำลังโหลดทะเบียน...</small>}
              {error&&<small role="alert">{error}</small>}

              <div className="mr-result-list">
                {filtered.map(g=>(
                  <button type="button"
                    className="mr-box-card"
                    key={g.key}
                    disabled={disabled}
                    onClick={()=>{
                      setGroup(g.key)
                      const hit=g.cameras.filter(c=>
                        normalizeRepairIp(c.ip)===query.trim()
                        &&!used.has(normalizeRepairIp(c.ip))
                      )
                      setSelected(hit.map(c=>c.id))
                    }}>
                    <span>
                      <strong>{g.label}</strong>
                      <small>
                        {g.network==='checkpoint'
                          ?'กล้องด่าน':'กล้องทั่วไป'}
                      </small>
                    </span>
                    <span className="mr-count">
                      {g.cameras.length} กล้อง
                    </span>
                  </button>
                ))}

                {!loading&&!filtered.length&&(
                  <small>ไม่พบตู้หรือกล้องที่ค้นหา</small>
                )}
              </div>
            </>
          )}

          {current&&(
            <>
              <div className="mr-selected-head">
                <div>
                  <strong>{current.label}</strong>
                  <small>{cameras.length} กล้องในตู้</small>
                </div>
                <button type="button"
                  disabled={disabled}
                  onClick={()=>{
                    setGroup('')
                    setSelected([])
                  }}>
                  เปลี่ยนตู้
                </button>
              </div>

              <div className="mr-actions">
                <span>เลือกแล้ว {ids.length} กล้อง</span>
                <button type="button"
                  disabled={disabled||!available.length||available.length>200}
                  onClick={()=>setSelected(available.map(c=>c.id))}>
                  เลือกทั้งตู้
                </button>
                <button type="button"
                  disabled={disabled}
                  onClick={()=>setSelected([])}>
                  ล้าง
                </button>
              </div>

              <div className="mr-camera-grid">
                {cameras.map(camera=>{
                  const exists=used.has(normalizeRepairIp(camera.ip))
                  const checked=exists||ids.includes(camera.id)
                  return (
                    <label key={camera.id}
                      className={'mr-camera'+
                        (checked?' is-selected':'')+
                        (exists?' is-existing':'')}>
                      <input type="checkbox"
                        checked={checked}
                        disabled={disabled||exists}
                        onChange={()=>toggle(camera.id)}
                      />
                      <span>
                        <strong>{camera.name||'-'}</strong>
                        <small>{normalizeRepairIp(camera.ip)}</small>
                        {exists&&<small>อยู่ในใบงานแล้ว</small>}
                      </span>
                    </label>
                  )
                })}
              </div>

              <textarea
                rows={2}
                maxLength={500}
                disabled={disabled}
                value={reason}
                placeholder="ระบุอาการเสีย เช่น ภาพเบลอ ไม่มีภาพ"
                onChange={e=>setReason(e.target.value)}
              />

              <button type="button"
                className="mr-submit"
                disabled={disabled||!ids.length||
                  ids.length>200||!reason.trim()}
                onClick={submit}>
                <Plus size={15}/>
                {saving?'กำลังเพิ่ม...':
                  ids.length
                  ?`เพิ่ม ${ids.length} กล้องลงใบงาน`
                  :'เลือกกล้องที่ต้องการแจ้งซ่อม'}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  )
}

// VSS_REPAIR_PHOTOS_V1
// Device/EXIF metadata only. Never substitute the camera inventory coordinates.
export const PHOTO_BUCKET = 'cctv-repair-photos'
export const MAX_ORIGINAL_BYTES = 35 * 1024 * 1024
export const MAX_STAMPED_BYTES = 5 * 1024 * 1024
const MAX_EDGE = 2048

function ascii(v, off, count) {
  let s = ''
  for (let i = 0; i < count && i < 512; i++) {
    const b = v.getUint8(off + i)
    if (!b) break
    s += String.fromCharCode(b)
  }
  return s.trim()
}
function tiff(v, base, end) {
  const bounded = (o, n) => Number.isSafeInteger(o) && Number.isSafeInteger(n) && o >= base && n >= 0 && o + n <= end
  if (!bounded(base, 8)) return {}
  const endian = v.getUint16(base)
  if (endian !== 0x4949 && endian !== 0x4d4d) return {}
  const le = endian === 0x4949
  const u16 = o => v.getUint16(o, le)
  const u32 = o => v.getUint32(o, le)
  if (u16(base + 2) !== 42) return {}
  const readIFD = relative => {
    const o = base + relative
    if (!relative || !bounded(o, 2)) return {}
    const n = u16(o), out = {}
    if (n > 512 || !bounded(o + 2, 12 * n)) return out
    for (let i = 0; i < n; i++) {
      const e = o + 2 + i * 12, tag = u16(e), type = u16(e + 2), count = u32(e + 4)
      const width = ({1:1,2:1,3:2,4:4,5:8,7:1})[type]
      if (!width || count < 1 || count > 512) continue
      const bytes = width * count
      const p = bytes <= 4 ? e + 8 : base + u32(e + 8)
      if (!bounded(p, bytes)) continue
      if (type === 2) out[tag] = ascii(v,p,count)
      else if (type === 3 && count === 1) out[tag] = u16(p)
      else if (type === 4 && count === 1) out[tag] = u32(p)
      else if (type === 5 && count <= 3) {
        out[tag] = Array.from({length:count}, (_, j) => {
          const a = u32(p+j*8), b = u32(p+j*8+4)
          return b ? a/b : NaN
        })
      }
    }
    return out
  }
  const top = readIFD(u32(base+4)), exif = readIFD(top[0x8769]), gps = readIFD(top[0x8825])
  const coord = (parts, ref, axis) => {
    if (!Array.isArray(parts) || parts.length !== 3 || parts.some(x=>!Number.isFinite(x)||x<0) ||
        parts[1]>=60 || parts[2]>=60 || !(axis==='lat'?['N','S']:['E','W']).includes(ref)) return null
    const d = (parts[0] + parts[1]/60 + parts[2]/3600) * (['S','W'].includes(ref)?-1:1)
    return Math.abs(d) <= (axis==='lat'?90:180) ? d : null
  }
  const lat = coord(gps[2],gps[1],'lat'), lon = coord(gps[4],gps[3],'lon')
  return { date: exif[0x9003] || null, offset: exif[0x9011] || null,
    latitude: lat!==null && lon!==null?lat:null, longitude: lat!==null && lon!==null?lon:null }
}
// Bounded parser for normal JPEG, PNG eXIf and WebP EXIF chunks (no dependency).
export function parseRepairExif(buffer) {
  const v = new DataView(buffer), len = v.byteLength
  const str = (o,n) => o+n<=len?ascii(v,o,n):''
  const readTiff = (o,end) => tiff(v, str(o,4)==='Exif'?o+6:o,end)
  try {
    if (len>=4 && v.getUint16(0)===0xffd8) {
      for(let p=2;p+4<=len;) {
        if(v.getUint8(p)!==0xff) break
        let m=v.getUint8(p+1)
        if(m===0xff) {p++;continue}
        if(m===0xda || m===0xd9) break
        if(m===0x01 || (m>=0xd0&&m<=0xd7)) {p+=2;continue}
        const n=v.getUint16(p+2), end=p+2+n
        if(n<2 || end>len) break
        if(m===0xe1 && str(p+4,4)==='Exif' && end>=p+10 && v.getUint16(p+8)===0) return readTiff(p+4,end)
        p=end
      }
    } else if (len>=8 && v.getUint32(0)===0x89504e47 && v.getUint32(4)===0x0d0a1a0a) {
      for(let p=8;p+12<=len;) {
        const n=v.getUint32(p),end=p+12+n
        if(end>len) break
        if(str(p+4,4)==='eXIf') return tiff(v,p+8,p+8+n)
        p=end
      }
    } else if (len>=12 && str(0,4)==='RIFF' && str(8,4)==='WEBP') {
      const limit=Math.min(len,8+v.getUint32(4,true))
      for(let p=12;p+8<=limit;) {
        const n=v.getUint32(p+4,true),end=p+8+n
        if(end>limit) break
        if(str(p,4)==='EXIF') return readTiff(p+8,end)
        p=end+(n%2)
      }
    }
  } catch { /* Invalid/missing metadata must not become a fabricated coordinate. */ }
  return {}
}
const fmt = new Intl.DateTimeFormat('th-TH-u-ca-buddhist',{timeZone:'Asia/Bangkok',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
export const formatRepairTime = iso => fmt.format(new Date(iso))+' น. (ICT)'
export function exifTime(meta) {
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(meta.date||'')
  if (!m) return {capturedAt:null,timeLabel:null}
  const [,y,mo,d,h,mi,s]=m
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}`
  const date = new Date(iso+'Z')
  if(!Number.isFinite(+date)||date.toISOString().slice(0,19)!==iso || +y<1900 || +y>9999) return {capturedAt:null,timeLabel:null}
  if (/^[+-](?:0\d|1[0-4]):[0-5]\d$/.test(meta.offset||'')) {
    const dt=new Date(iso+meta.offset)
    if(Number.isFinite(+dt)) return {capturedAt:dt.toISOString(),timeLabel:formatRepairTime(dt.toISOString())+' (EXIF)'}
  }
  // EXIF without offset: keep the original wall time, don't invent a UTC timestamp.
  return {capturedAt:null,timeLabel:`${d}/${mo}/${Number(y)+543} ${h}:${mi}:${s} น. (EXIF ไม่ระบุเขตเวลา)`}
}
export async function decodeRepairFile(file) {
  if (!file || !file.size || file.size>MAX_ORIGINAL_BYTES) throw new Error('ภาพต้นฉบับต้องไม่เกิน 35 MB')
  const meta=parseRepairExif(await file.arrayBuffer())
  const url=URL.createObjectURL(file)
  try {
    const img=new Image()
    img.src=url
    await img.decode()
    if(!img.naturalWidth||!img.naturalHeight) throw new Error('ภาพไม่มีขนาด')
    return {canvas:drawScaled(img,img.naturalWidth,img.naturalHeight),meta}
  } catch {
    throw new Error('ไม่สามารถเปิดภาพนี้ได้ กรุณาใช้ JPEG, PNG หรือ WebP ที่เบราว์เซอร์รองรับ (HEIC อาจต้องแปลงเป็น JPEG)')
  } finally { URL.revokeObjectURL(url) }
}
export function drawScaled(source,width,height) {
  if(!width||!height) throw new Error('ยังไม่ได้รับภาพจากกล้อง')
  const k=Math.min(1,MAX_EDGE/Math.max(width,height))
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(width*k));canvas.height=Math.max(1,Math.round(height*k))
  const ctx=canvas.getContext('2d',{alpha:false})
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.drawImage(source,0,0,canvas.width,canvas.height)
  return canvas
}
export function currentRepairFix() {
  return new Promise((resolve,reject)=>{
    if (!navigator.geolocation) return reject(new Error('อุปกรณ์นี้ไม่รองรับ GPS'))
    navigator.geolocation.getCurrentPosition(fix=>{
      const {latitude,longitude,accuracy}=fix.coords
      if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180)
        return reject(new Error('GPS ไม่ถูกต้อง'))
      resolve({latitude,longitude,accuracy:Number.isFinite(accuracy)?accuracy:null})
    },err=>reject(new Error('รับ GPS ไม่สำเร็จ: '+err.message)),{enableHighAccuracy:true,maximumAge:0,timeout:18000})
  })
}
const reverseCache=new Map()
let reverseChain=Promise.resolve()
let lastRequest=0
export async function reverseRepairLocation(lat,lon) {
  const endpoint=import.meta.env?.VITE_VSS_REVERSE_GEOCODE_URL?.trim()
  if(!endpoint || lat==null || lon==null) return null
  const key=lat.toFixed(5)+','+lon.toFixed(5)
  if(reverseCache.has(key)) return reverseCache.get(key)
  const action=reverseChain.catch(()=>{}).then(async()=>{
    if(reverseCache.has(key)) return reverseCache.get(key)
    const wait=Math.max(0,1100-(Date.now()-lastRequest))
    if(wait) await new Promise(r=>setTimeout(r,wait))
    const u=new URL(endpoint,window.location.origin)
    if(u.protocol!=='https:' && !(u.origin===window.location.origin && window.location.hostname==='localhost')) throw new Error('Reverse geocoding ต้องใช้ HTTPS')
    u.searchParams.set('lat',String(lat));u.searchParams.set('lon',String(lon))
    u.searchParams.set('format','jsonv2');u.searchParams.set('accept-language','th');u.searchParams.set('addressdetails','1')
    const ctl=new AbortController(), timer=setTimeout(()=>ctl.abort(),9000)
    lastRequest=Date.now()
    try {
      const res=await fetch(u,{signal:ctl.signal,credentials:'omit',referrerPolicy:'no-referrer',headers:{Accept:'application/json'}})
      if(!res.ok) throw new Error('ค้นหาชื่อสถานที่ไม่สำเร็จ')
      const data=await res.json(),a=data.address||{}
      const parts=[a.road,a.neighbourhood||a.suburb||a.quarter||a.village,a.city_district||a.county||a.municipality||a.town||a.city,a.state,a.country].filter(Boolean)
      const name=[...new Set(parts)].join(', ') || data.display_name || data.name
      const clean=typeof name==='string'?name.trim().slice(0,300):''
      if(!clean) return null
      reverseCache.set(key,clean)
      if(reverseCache.size>100) reverseCache.delete(reverseCache.keys().next().value)
      return clean
    } finally {clearTimeout(timer)}
  })
  reverseChain=action.catch(()=>{})
  return action
}
function wrapCanvas(ctx,text,width) {
  const tokens=typeof Intl.Segmenter==='function'
    ? [...new Intl.Segmenter('th',{granularity:'grapheme'}).segment(text)].map(t=>t.segment)
    : Array.from(text)
  let lines=[],line=''
  for(const c of tokens){ if(line&&ctx.measureText(line+c).width>width){lines.push(line);line=c}else line+=c }
  if(line) lines.push(line)
  return lines
}
export async function stampRepairPhoto(original,meta) {
  if(document.fonts?.ready) await document.fonts.ready
  const w=original.width,h=original.height
  // Scale a very small source up modestly to keep the stamp readable; do not crop.
  const targetW=Math.max(420,w), scale=targetW/w, photoH=Math.round(h*scale)
  if(photoH>3300) throw new Error('ภาพมีสัดส่วนแคบหรือยาวเกินกว่ารายงานจะอ่านได้ กรุณาใช้ภาพปกติ')
  const font=Math.max(15,Math.round(targetW*.026)),pad=Math.round(font*.72),lineH=Math.round(font*1.38)
  const c=document.createElement('canvas'), ctx=c.getContext('2d')
  ctx.font=`600 ${font}px "Noto Sans Thai", Sarabun, Tahoma, sans-serif`
  const lines=[meta.timeLabel||'ไม่พบวันเวลาถ่าย (EXIF)',
    meta.latitude!=null&&meta.longitude!=null?`Lat ${meta.latitude.toFixed(6)}  Long ${meta.longitude.toFixed(6)}${meta.accuracy!=null?` (±${Math.round(meta.accuracy)} ม.)`:''}`:'ไม่พบพิกัด GPS ขณะถ่าย',
    meta.locationName?(meta.locationSource==='manual'?'สถานที่ (ระบุเอง): ':'')+meta.locationName:'ไม่พบชื่อสถานที่',
    (meta.source==='camera'?'ถ่ายผ่านระบบ':'อัปโหลดจากไฟล์เดิม')+' | VSS']
    .flatMap(line=>wrapCanvas(ctx,line,targetW-pad*2))
  c.width=targetW;c.height=photoH+pad*2+lineH*lines.length
  if(c.height>4096) throw new Error('ข้อมูลตำแหน่งหรือสัดส่วนภาพยาวเกินไป')
  ctx.fillStyle='#111827';ctx.fillRect(0,0,c.width,c.height)
  ctx.drawImage(original,0,0,targetW,photoH)
  ctx.fillStyle='#fff';ctx.font=`600 ${font}px "Noto Sans Thai", Sarabun, Tahoma, sans-serif`
  ctx.textBaseline='top'
  lines.forEach((line,i)=>ctx.fillText(line,pad,photoH+pad+i*lineH))
  let blob
  for(const q of [.88,.78,.65]){
    blob=await new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error('สร้างภาพไม่สำเร็จ')),'image/jpeg',q))
    if(blob.size<=MAX_STAMPED_BYTES) break
  }
  if(!blob||blob.size>MAX_STAMPED_BYTES) throw new Error('บีบอัดภาพไม่สำเร็จ')
  return {blob,width:c.width,height:c.height}
}
export function fitArea(a,w,h) {
  if(!Number.isFinite(a)||a<=0||w<=0||h<=0) return 0
  const cw=Math.min(w,h*a),ch=cw/a
  return cw*ch
}
// Optimize the two groups on a fixed A4 content area, preserving each aspect.
export function bestRepairLayout(before,after,W=190,H=238) {
  const gaps=2, label=7
  let best=null
  for(const direction of ['row','column']) for(let split=35;split<=65;split+=5){
    const ratio=split/100
    const dimensions=direction==='row'
      ? [[(W-gaps)*ratio,H-label],[(W-gaps)*(1-ratio),H-label]]
      : [[W,(H-gaps)*ratio-label],[W,(H-gaps)*(1-ratio)-label]]
    const choices=[before,after].map((items,index)=>{
      const [w,h]=dimensions[index]
      return ['row','column'].map(orientation=>{
        const n=items.length
        const cellW=orientation==='row'?(w-gaps*(n-1))/n:w
        const cellH=orientation==='column'?(h-gaps*(n-1))/n:h
        const score=items.reduce((sum,p)=>sum+fitArea(Number(p.width)/Number(p.height),cellW,cellH),0)
        return {orientation,score}
      }).sort((a,b)=>b.score-a.score)[0]
    })
    const score=choices[0].score+choices[1].score
    if(!best||score>best.score)best={direction,split,before:choices[0].orientation,after:choices[1].orientation,score}
  }
  return best
}

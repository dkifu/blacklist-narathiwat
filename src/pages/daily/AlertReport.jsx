import {
  useEffect,
  useRef,
  useState,
} from 'react'

import { supabase } from '../../lib/supabase'
import XLSX from 'xlsx-js-style'


import {
  Upload,
  FileSpreadsheet,
  Download,
  RefreshCw,
  Building2,
  UserRound,
  CheckCircle2,
} from 'lucide-react'

import './AlertReport.css'

const CENTER_TO_STATION = {
  'ศูนย์นราธิวาส': 'เมืองนราธิวาส',
  'ศูนย์ตากใบ': 'ตากใบ',
  'ศูนย์สุไหงโกลก': 'สุไหงโกลก',
  'ศูนย์ปัตตานี': 'เมืองปัตตานี',
  'ศูนย์หาดใหญ่': 'หาดใหญ่',
  'ศูนย์เบตง': 'เบตง',
}


const getStationName = (center) => {

  if (!center?.name) {
    return ''
  }

  return (
    CENTER_TO_STATION[center.name] ||
    center.name.replace(/^ศูนย์/, '').trim()
  )
}

const parseAlertDateTime = (value) => {

  if (!value) {
    return null
  }

  const text =
    String(value).trim()

  const match =
    text.match(
      /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})$/
    )

  if (!match) {
    return null
  }

  const [
    ,
    day,
    month,
    year,
    hour,
    minute,
    second,
  ] = match

  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day)
  )

  const time =
    (
      Number(hour) * 3600 +
      Number(minute) * 60 +
      Number(second)
    ) / 86400

  return {
    date,
    time,
  }
}

const normalizePlateForMatch = (value) => {

  const thaiDigits =
    '๐๑๒๓๔๕๖๗๘๙'

  return String(value || '')
    .normalize('NFKC')
    .replace(
      /[๐-๙]/g,
      (digit) =>
        String(
          thaiDigits.indexOf(digit)
        )
    )
    .replace(
      /[\s\u00A0\u200B-\u200D\uFEFF\-–—.]/g,
      ''
    )
    .toUpperCase()
}


const normalizeProvinceForMatch = (value) => {

  return String(value || '')
    .normalize('NFKC')
    .trim()
    .replace(/^จังหวัด\s*/i, '')
    .replace(/^จ\.\s*/i, '')
    .replace(/\s+/g, '')
}


const makePlateMatchKey = (
  plate,
  province
) => {

  return (
    normalizePlateForMatch(plate) +
    '|' +
    normalizeProvinceForMatch(province)
  )
}


const blobToDataUrl = (blob) => {

  return new Promise(
    (resolve, reject) => {

      const reader =
        new FileReader()

      reader.onload =
        () => resolve(reader.result)

      reader.onerror =
        () => reject(reader.error)

      reader.readAsDataURL(blob)
    }
  )
}


const parseTemplateDateTime = (value) => {

  const text =
    String(value || '').trim()

  const match =
    text.match(
      /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/
    )

  if (!match) {
    return {
      date: '',
      time: '',
    }
  }

  const [
    ,
    day,
    month,
    year,
    hour,
    minute,
  ] = match

  const pad =
    (number) =>
      String(number).padStart(2, '0')

  return {
    date:
      `${year}-${pad(month)}-${pad(day)}`,

    time:
      `${pad(hour)}:${pad(minute)}`,
  }
}


// VSS05_VEHICLE_TIMELINE_V1
const TL_CENTERS={1:['นราธิวาส','#2563eb'],2:['ปัตตานี','#9333ea'],4:['หาดใหญ่','#c2410c'],7:['ตากใบ','#15803d'],8:['สุไหง-โกลก','#be185d'],9:['เบตง','#0e7490']}
const TL_PROVINCES='กรุงเทพมหานคร กรุงเทพ กทม กระบี่ กาญจนบุรี กาฬสินธุ์ กำแพงเพชร ขอนแก่น จันทบุรี ฉะเชิงเทรา ชลบุรี ชัยนาท ชัยภูมิ ชุมพร เชียงราย เชียงใหม่ ตรัง ตราด ตาก นครนายก นครปฐม นครพนม นครราชสีมา นครศรีธรรมราช นครสวรรค์ นนทบุรี นราธิวาส น่าน บึงกาฬ บุรีรัมย์ ปทุมธานี ประจวบคีรีขันธ์ ปราจีนบุรี ปัตตานี พระนครศรีอยุธยา พะเยา พังงา พัทลุง พิจิตร พิษณุโลก เพชรบุรี เพชรบูรณ์ แพร่ ภูเก็ต มหาสารคาม มุกดาหาร แม่ฮ่องสอน ยโสธร ยะลา ร้อยเอ็ด ระนอง ระยอง ราชบุรี ลพบุรี ลำปาง ลำพูน เลย ศรีสะเกษ สกลนคร สงขลา สตูล สมุทรปราการ สมุทรสงคราม สมุทรสาคร สระแก้ว สระบุรี สิงห์บุรี สุโขทัย สุพรรณบุรี สุราษฎร์ธานี สุรินทร์ หนองคาย หนองบัวลำภู อ่างทอง อำนาจเจริญ อุดรธานี อุตรดิตถ์ อุทัยธานี อุบลราชธานี'.split(' ').sort((a,b)=>b.length-a.length)
const tlNorm=s=>String(s??'').normalize('NFKC').replace(/[๐-๙]/g,c=>String('๐๑๒๓๔๕๖๗๘๙'.indexOf(c))).replace(/[\s\u200b-\u200d\ufeff.]/g,'').toUpperCase()
const tlProv=s=>{const p=tlNorm(String(s??'').trim().replace(/^(จังหวัด|จ\.)\s*/,''));return ['กรุงเทพ','กทม','กรุงเทพมหานคร'].includes(p)?'กรุงเทพมหานคร':p}
function tlPlate(item){
  let plate=tlNorm(item.plate),prov=tlProv(item.prov)
  const suffix=TL_PROVINCES.find(p=>plate.endsWith(p)&&/\d$/.test(plate.slice(0,-p.length)))
  if(suffix){const inferred=tlProv(suffix);if(prov&&prov!==inferred)return null;prov=inferred;plate=plate.slice(0,-suffix.length)}
  if(!plate||!prov||!TL_PROVINCES.some(p=>tlProv(p)===prov))return null
  return {plate,prov,key:plate+'|'+prov}
}
const tlDateOk=s=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(s||''))return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s}
const tlToday=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Bangkok'})
const tlThaiDate=s=>{const [y,m,d]=s.split('-');return `${d}/${m}/${Number(y)+543}`}
const tlTime=s=>{const m=String(s||'').match(/^(\d{1,2})[:.](\d{2})(?::(\d{2}))?$/);return m&&+m[1]<24&&+m[2]<60&&+(m[3]||0)<60?`${m[1].padStart(2,'0')}:${m[2]}${m[3]?':'+m[3]:''}`:''}
function tlGroup(records,start,end,scope){
  const groups=new Map();let skipped=0
  records.forEach((rec,ri)=>{
    const center=Number(rec.center_id);if(!TL_CENTERS[center]||(scope!==10&&scope!==center))return
    const items=Array.isArray(rec.payload?.lpr)?rec.payload.lpr:[]
    items.forEach((item,ii)=>{
      const hits=(Array.isArray(item.s)?item.s:[]).filter(x=>tlDateOk(x?.d)&&x.d>=start&&x.d<=end)
      if(!hits.length)return
      const id=tlPlate(item)
      if(!id){skipped+=hits.length;return}
      if(!groups.has(id.key))groups.set(id.key,{...id,events:[]})
      const g=groups.get(id.key)
      for(const h of hits)g.events.push({d:h.d,t:tlTime(h.t),place:String(h.place||'ไม่ระบุ'),center,arrest:String(item.arrest||'ไม่ระบุ'),owner:String(item.owner||''),type:String(item.type||''),image:typeof item.image_path==='string'&&item.image_path.startsWith(`${center}/${rec.report_date}/`)?item.image_path:'',source:ri*100000+ii})
    })
  })
  const cars=[...groups.values()];for(const g of cars){g.events.sort((a,b)=>a.d.localeCompare(b.d)||(a.t||'99:99').localeCompare(b.t||'99:99')||a.source-b.source);g.images=[...new Set(g.events.map(e=>e.image).filter(Boolean))]}
  cars.sort((a,b)=>b.events.length-a.events.length||a.key.localeCompare(b.key,'th'))
  return {cars,skipped}
}
// VSS05_VEHICLE_TIMELINE_V2_LAYOUT
// VSS05_VEHICLE_TIMELINE_V3_FIXED_BOX
function tlCanvas(car,page,range,headers,logo){
  const canvas=document.createElement('canvas');canvas.width=1800
  const ctx=canvas.getContext('2d'),W=1800,X=48,COLS=6,G=48,CW=(W-2*X-(COLS-1)*G)/COLS,top=364
  const font=(size,weight=500)=>{ctx.font=`${weight} ${size}px "Noto Sans Thai", Tahoma, sans-serif`}
  const text=(value,x,y,size=24,color='#162840',weight=500,align='left')=>{font(size,weight);ctx.fillStyle=color;ctx.textAlign=align;ctx.fillText(String(value??''),x,y)}
  const fit=(v,x,y,w,size,color,weight=700,align='left')=>{v=String(v??'');font(size,weight);while(size>12&&ctx.measureText(v).width>w)font(--size,weight);ctx.fillStyle=color;ctx.textAlign=align;ctx.fillText(v,x,y,w)}
  const box=(x,y,w,h,color,stroke,r=12)=>{ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fillStyle=color;ctx.fill();if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=1.5;ctx.stroke()}}
  const graphemes=value=>typeof Intl.Segmenter==='function'?[...new Intl.Segmenter('th',{granularity:'grapheme'}).segment(String(value))].map(x=>x.segment):Array.from(String(value))
  const lines=(value,width,size,weight=500)=>{
    font(size,weight);const out=[];let line='';
    const raw=String(value??'').replace(/\s+/g,' ').trim()||'—';
    const tokens=typeof Intl.Segmenter==='function'?[...new Intl.Segmenter('th',{granularity:'word'}).segment(raw)].map(x=>x.segment):raw.split(/(\s+)/);
    for(const token of tokens){
      if(line&&ctx.measureText(line+token).width>width){out.push(line.trimEnd());line=''}
      if(ctx.measureText(token).width<=width){line+=line?token:token.trimStart();continue}
      for(const c of graphemes(token)){if(line&&ctx.measureText(line+c).width>width){out.push(line.trimEnd());line=''}line+=c}
    }
    if(line.trim())out.push(line.trimEnd());return out.length?out:['—']
  }
  // Fixed two-line areas; both fields shrink before truncating extreme text.
  const twoLineBlock=(value,maxSize=20)=>{
    for(let size=maxSize;size>=11;size--){const ls=lines(value,CW-24,size,600);if(ls.length<=2)return {ls,size,shortened:false}}
    const ls=lines(value,CW-24,11,600).slice(0,2);font(11,600);const chars=graphemes(ls[ls.length-1]);while(chars.length&&ctx.measureText(chars.join('')+'…').width>CW-24)chars.pop();ls[ls.length-1]=chars.join('')+'…';return {ls,size:11,shortened:true}
  }
  const events=car.events,blocks=events.map(e=>({place:twoLineBlock(e.place,20),arrest:twoLineBlock(e.arrest,20)}))
  const CH=234,rows=Math.max(1,Math.ceil(events.length/COLS)),H=top+rows*CH+(rows-1)*G+76
  // Guard against allocating an image larger than typical browser canvas limits.
  if(H>16000||W*H>28000000)throw new Error('รายงานหน้าเดียวมีขนาดภาพใหญ่เกินขีดจำกัด กรุณาเลือกช่วงวันที่สั้นลง')
  canvas.height=H;ctx.fillStyle='#ffffff';ctx.fillRect(0,0,W,H)
  ctx.fillStyle='#102343';ctx.fillRect(0,0,W,174);ctx.fillStyle='#80162e';ctx.fillRect(0,174,W,7)
  let hx=48;if(logo){const r=Math.min(130/logo.width,130/logo.height);ctx.drawImage(logo,48+(130-logo.width*r)/2,20+(130-logo.height*r)/2,logo.width*r,logo.height*r);hx=200}
  fit(headers[0],hx,46,W-hx-48,30,'#e4ebf7');fit(headers[1],hx,107,W-hx-48,54,'#ffffff',800);fit(headers[2],hx,150,W-hx-48,24,'#b8c9e1')
  box(X,195,W-2*X,113,'#f1f4f8','#d6dce6');fit(`${car.plate} ${car.prov}`,70,246,840,40,'#80162e',800);text(`${tlThaiDate(range.start)} – ${tlThaiDate(range.end)}`,70,283,25)
  const metrics=[[events.length,'ครั้งที่พบ'],[new Set(events.map(e=>e.d)).size,'วันที่พบ'],[new Set(events.map(e=>e.center)).size,'ศูนย์']];metrics.forEach(([n,l],i)=>{const x=1060+i*260;text(n,x,246,40,'#80162e',800,'center');text(l,x,281,23,'#43546a',500,'center')})
  let lx=X;for(const id of [1,2,4,7,8,9]){const [name,color]=TL_CENTERS[id];ctx.beginPath();ctx.arc(lx+8,333,7,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();text(name,lx+21,340,20,color,700);font(20,700);lx+=ctx.measureText(name).width+54}
  const pos=i=>{const row=Math.floor(i/COLS),col=i%COLS;return {x:X+(row%2?COLS-1-col:col)*(CW+G),y:top+row*(CH+G),row}}
  // Pale capsule, colored circular arrow at destination end, like monthly report.
  const arrow=(x1,y1,x2,y2,color)=>{
    const a=Math.atan2(y2-y1,x2-x1),length=Math.hypot(x2-x1,y2-y1),r=11;
    ctx.save();ctx.translate(x1,y1);ctx.rotate(a);
    box(0,-13,length,26,color+'20',null,13);
    ctx.strokeStyle=color;ctx.lineWidth=2.5;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(5,0);ctx.lineTo(length-r,0);ctx.stroke();
    ctx.beginPath();ctx.arc(length-r,0,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
    ctx.strokeStyle='#ffffff';ctx.lineWidth=2.2;ctx.lineJoin='round';ctx.beginPath();ctx.moveTo(length-r-6,0);ctx.lineTo(length-r+5,0);ctx.moveTo(length-r+1,-4);ctx.lineTo(length-r+5,0);ctx.lineTo(length-r+1,4);ctx.stroke();ctx.restore()
  }
  events.forEach((e,i)=>{
    const {x,y,row}=pos(i),[name,color]=TL_CENTERS[e.center],b=blocks[i],mid=x+CW/2;
    box(x,y,CW,CH,'#f7f8fb','#d9dfe8');box(x,y,CW,CH,color+'12');box(x,y,CW,38,color,null,9);
    const label=`${i+1}  ${name}`;font(19,700);const labelW=Math.min(CW-24,ctx.measureText(label).width+12);const labelX=mid-labelW/2;ctx.beginPath();ctx.arc(labelX+11,y+19,11,0,Math.PI*2);ctx.fillStyle='#fff';ctx.fill();fit(String(i+1),labelX+11,y+24,20,13,color,800,'center');fit(name,labelX+29,y+26,CW-45,20,'#ffffff',800);
    fit(tlThaiDate(e.d),mid,y+68,CW-20,24,'#162840',800,'center');fit(e.t?e.t+' น.':'ไม่ระบุเวลา',mid,y+91,CW-20,18,'#65748a',500,'center');
    b.place.ls.forEach((l,j)=>fit(l,mid,y+116+j*24,CW-24,b.place.size,'#26374c',600,'center'));
    ctx.strokeStyle='#d9dfe8';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x+12,y+148);ctx.lineTo(x+CW-12,y+148);ctx.stroke();
    // Fixed baselines: two lines for checkpoint and two for operation result.
    fit('ผลการจับกุม / ปฏิบัติงาน',mid,y+166,CW-24,15,'#65748a',600,'center');
    b.arrest.ls.forEach((l,j)=>fit(l,mid,y+190+j*27,CW-24,b.arrest.size,'#80162e',600,'center'));
    if(i+1<events.length){const q=pos(i+1),dest=TL_CENTERS[events[i+1].center][1];if(q.row!==row)arrow(mid,y+CH+4,q.x+CW/2,q.y-4,dest);else if(row%2===0)arrow(x+CW+4,y+CH/2,q.x-4,q.y+CH/2,dest);else arrow(x-4,y+CH/2,q.x+CW+4,q.y+CH/2,dest)}
  })
  const note='ข้อมูลตามรายงานต้นฉบับ • ข้อความสีแดง: ผลการจับกุม / ปฏิบัติงาน'+(blocks.some(b=>b.place.shortened||b.arrest.shortened)?' • ข้อความที่ยาวมากแสดงแบบย่อ (…)':'');
  fit(note,X,H-28,W-2*X-190,20,'#65748a',500);text('หน้า 1 / 1',W-X,H-28,22,'#65748a',600,'right');return canvas
}
const tlBlob=cv=>new Promise((resolve,reject)=>cv.toBlob(b=>b?resolve(b):reject(new Error('สร้าง PNG ไม่สำเร็จ')),'image/png'))
function tlDownload(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
function tlRead(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}}
function tlStore(key,val){try{localStorage.setItem(key,JSON.stringify(val));return true}catch{return false}}
const tlCrcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++) n=(n&1)?(0xedb88320^(n>>>1)):(n>>>1);
  return n>>>0;
});
function tlCrc32(bytes){
  let c=0xffffffff;
  for(const b of bytes)c=tlCrcTable[(c^b)&255]^(c>>>8);
  return (c^0xffffffff)>>>0;
}
function tlZipWriter(){
  const parts=[],directory=[];let offset=0,dirSize=0,count=0;
  const now=new Date(), dt=((Math.max(1980,Math.min(2107,now.getFullYear()))-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
  const tm=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1);
  const head=n=>{const bytes=new Uint8Array(n);return [bytes,new DataView(bytes.buffer)];};
  return {
    async add(name,blob){
      if(!blob||!blob.size)throw new Error('ไม่สามารถสร้างภาพ PNG ได้');
      if(count>=65535||offset+blob.size>512*1024*1024)throw new Error('ไฟล์ ZIP มีขนาดใหญ่เกิน 512 MB กรุณาเลือกช่วงวันที่สั้นลง');
      const filename=new TextEncoder().encode(name);
      const crc=tlCrc32(new Uint8Array(await blob.arrayBuffer()));
      const [l,lv]=head(30);lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x800,true);lv.setUint16(10,tm,true);lv.setUint16(12,dt,true);lv.setUint32(14,crc,true);lv.setUint32(18,blob.size,true);lv.setUint32(22,blob.size,true);lv.setUint16(26,filename.length,true);
      const [c,cv]=head(46);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);cv.setUint16(12,tm,true);cv.setUint16(14,dt,true);cv.setUint32(16,crc,true);cv.setUint32(20,blob.size,true);cv.setUint32(24,blob.size,true);cv.setUint16(28,filename.length,true);cv.setUint32(42,offset,true);
      parts.push(l,filename,blob);directory.push(c,filename);offset+=l.length+filename.length+blob.size;dirSize+=c.length+filename.length;count++;
    },
    finish(){
      const [e,v]=head(22);v.setUint32(0,0x06054b50,true);v.setUint16(8,count,true);v.setUint16(10,count,true);v.setUint32(12,dirSize,true);v.setUint32(16,offset,true);
      return new Blob([...parts,...directory,e],{type:'application/zip'});
    }
  };
}

function Vss05VehicleTimeline({profile}){
  const central=['admin','supervisor'].includes(profile?.role)||(profile?.role==='center'&&Number(profile.center_id)===10)
  const scope=central?10:profile?.role==='center'&&TL_CENTERS[Number(profile.center_id)]?Number(profile.center_id):null
  const today=tlToday(),[mode,setMode]=useState('month'),[day,setDay]=useState(today),[month,setMonth]=useState(today.slice(0,7)),[year,setYear]=useState(today.slice(0,4)),[start,setStart]=useState(today.slice(0,7)+'-01'),[end,setEnd]=useState(today)
  const [data,setData]=useState(null),[selected,setSelected]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(0),[busy,setBusy]=useState(false),[exporting,setExporting]=useState(false),[status,setStatus]=useState('เลือกช่วงวันที่แล้วกดค้นหา'),[photo,setPhoto]=useState(''),[photoStatus,setPhotoStatus]=useState(''),[preview,setPreview]=useState(''),[renderError,setRenderError]=useState('')
  const [headers,setHeaders]=useState(()=>{const d=tlRead('vss05-timeline-header-v1',null);return Array.isArray(d)&&d.length===3?d.map(String):['รายงานสถิติการแจ้งเตือน','เส้นทางความเคลื่อนไหว','VEHICLE TIMELINE']})
  const [logoData,setLogoData]=useState(()=>tlRead('vss05-timeline-logo-v1','')),[logo,setLogo]=useState(null),[fontReady,setFontReady]=useState(false)
  const req=useRef(0),exportLock=useRef(false),alive=useRef(true)
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;req.current++}},[])
  useEffect(()=>{let ok=true;const fontLink=document.createElement('link');fontLink.rel='stylesheet';fontLink.href='https://fonts.googleapis.com/css2?family=Noto+Sans+Thai:wght@400;500;600;700;800&display=swap';document.head.appendChild(fontLink);const loadFonts=()=>Promise.all([document.fonts?.load('500 24px "Noto Sans Thai"'),document.fonts?.load('800 54px "Noto Sans Thai"')]).catch(()=>{}).finally(()=>{if(ok)setFontReady(true)});fontLink.onload=loadFonts;fontLink.onerror=loadFonts;const timeout=setTimeout(loadFonts,2500);return()=>{ok=false;clearTimeout(timeout);fontLink.remove()}},[])
  useEffect(()=>{let ok=true;setLogo(null);if(logoData){const img=new Image();img.onload=()=>{if(ok)setLogo(img)};img.src=logoData}return()=>{ok=false}},[logoData])
  const car=data?.cars.find(c=>c.key===selected),pages=car?1:0
  const range=()=>{if(mode==='day')return {start:day,end:day};if(mode==='year')return {start:year+'-01-01',end:year+'-12-31'};if(mode==='month'){if(!/^\d{4}-\d{2}$/.test(month))return {};const [y,m]=month.split('-').map(Number);if(m<1||m>12)return {};return {start:month+'-01',end:month+'-'+String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0')}}return {start,end}}
  const invalidate=()=>{req.current++;setBusy(false);setData(null);setSelected('');setQuery('');setPage(0);setStatus('กดค้นหาเพื่อแสดงข้อมูลช่วงใหม่')}
  const change=setter=>e=>{setter(e.target.value);invalidate()}
  async function search(){const r=range(),id=++req.current;setData(null);setSelected('');setQuery('');setPage(0);if(!scope||!tlDateOk(r.start)||!tlDateOk(r.end)||r.start>r.end||r.start<'1900-01-01'){setStatus('ช่วงวันที่หรือสิทธิ์ไม่ถูกต้อง');return}setBusy(true);setStatus('กำลังค้นหาข้อมูล…');try{const {data:res,error}=await supabase.rpc('vss05_history_get',{p_center_id:scope,p_start:r.start,p_end:r.end});if(error)throw error;if(!Array.isArray(res?.records))throw new Error('รูปแบบข้อมูลไม่ถูกต้อง');if(id!==req.current||!alive.current)return;const result=tlGroup(res.records,r.start,r.end,scope);setData({...result,range:r});setStatus(`พบรถ ${result.cars.length} คัน${result.skipped?` • ข้าม ${result.skipped} เหตุการณ์ที่ทะเบียน/จังหวัดไม่ชัดเจน`:''}`)}catch(e){if(id===req.current&&alive.current)setStatus('ค้นหาไม่สำเร็จ: '+(e.message||e))}finally{if(id===req.current&&alive.current)setBusy(false)}}
  useEffect(()=>{let ok=true;setPhoto('');setPhotoStatus(car?'กำลังโหลดภาพ…':'');if(!car)return; (async()=>{for(const path of car.images){if(!ok)return;try{const {data,error}=await supabase.storage.from('vss05-daily-assets').download(path);if(error||!data)continue;const img=await blobToDataUrl(data);if(ok){setPhoto(img);setPhotoStatus('ภาพประกอบจากรายงานต้นฉบับ')}return}catch{}}if(ok)setPhotoStatus(car.images.length?'ไม่สามารถโหลดภาพประกอบได้':'ไม่มีภาพประกอบ')})();return()=>{ok=false}},[car])
  useEffect(()=>{setPreview('');setRenderError('');if(!car||!fontReady)return;try{const url=tlCanvas(car,page,data.range,headers,logo).toDataURL('image/png');if(url==='data:,')throw new Error('เบราว์เซอร์ไม่รองรับขนาดภาพนี้ กรุณาเลือกช่วงวันที่สั้นลง');setPreview(url)}catch(e){setRenderError(e.message||String(e))}},[car,page,data,headers,logo,fontReady])
  async function upload(e){const f=e.target.files?.[0];e.target.value='';if(!f)return;if(!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>2*1024*1024){setStatus('โลโก้ต้องเป็น PNG/JPEG/WebP ไม่เกิน 2 MB');return}try{const s=await blobToDataUrl(f);const img=new Image();img.src=s;await img.decode();if(!alive.current)return;setLogoData(s);if(!tlStore('vss05-timeline-logo-v1',s))setStatus('ใช้โลโก้ได้ แต่เบราว์เซอร์ไม่สามารถจำค่าได้')}catch{setStatus('เปิดไฟล์โลโก้ไม่ได้')}}
  async function exportFile(kind){if(!car||!preview||exportLock.current)return;exportLock.current=true;setExporting(true);try{const name=`VSS05_Timeline_${data.range.start}_${data.range.end}`;if(kind==='zip'){const zip=tlZipWriter();for(let i=0;i<pages;i++){if(!alive.current)return;setStatus(`กำลังสร้าง ZIP ${i+1}/${pages}`);await zip.add(`หน้า_${String(i+1).padStart(Math.max(2,String(pages).length),'0')}.png`,await tlBlob(tlCanvas(car,i,data.range,headers,logo)))}if(alive.current)tlDownload(zip.finish(),name+'.zip')}else{const png=await tlBlob(tlCanvas(car,page,data.range,headers,logo));if(!alive.current)return;if(kind==='copy')await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);else tlDownload(png,`${name}_${String(page+1).padStart(2,'0')}.png`)}if(alive.current)setStatus('สร้างไฟล์สำเร็จ')}catch(e){if(alive.current)setStatus('ส่งออกไม่สำเร็จ: '+(e.message||e))}finally{exportLock.current=false;if(alive.current)setExporting(false)}}
  if(!scope)return <section className="vss05-toolbar">บัญชีนี้ไม่มีสิทธิ์ดูข้อมูลรายงาน</section>
  const options=(data?.cars||[]).filter(c=>!query||tlNorm(c.plate+c.prov).includes(tlNorm(query))||c.key===selected)
  return <section className="vss05-timeline">
    <div className="vss05-toolbar"><div className="vss05-toolbar-head"><div><span className="vss05-toolbar-code">VEHICLE TIMELINE</span><h2>เส้นทางความเคลื่อนไหว</h2><p>{central?'รวม 6 ศูนย์':'เฉพาะศูนย์ '+TL_CENTERS[scope][0]} • อ่านอย่างเดียว • วันที่พบเหตุจริง</p></div></div>
    <fieldset disabled={exporting} className="tl-filter"><label>ช่วงเวลา<select value={mode} onChange={change(setMode)}><option value="day">รายวัน</option><option value="month">รายเดือน</option><option value="year">รายปี</option><option value="custom">กำหนดเอง</option></select></label>
    {mode==='day'?<label>วันที่<input type="date" value={day} onChange={change(setDay)}/></label>:mode==='month'?<label>เดือน<input type="month" value={month} onChange={change(setMonth)}/></label>:mode==='year'?<label>ปี ค.ศ.<input type="number" min="1900" max="9999" value={year} onChange={change(setYear)}/></label>:<><label>ตั้งแต่<input type="date" value={start} onChange={change(setStart)}/></label><label>ถึง<input type="date" value={end} onChange={change(setEnd)}/></label></>}
    <button type="button" className="tl-primary" disabled={busy} onClick={search}>{busy?'กำลังค้นหา…':'ค้นหาข้อมูล'}</button></fieldset>
    <fieldset disabled={!data||exporting} className="tl-filter tl-vehicles"><label>ค้นหาทะเบียน / จังหวัด<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="พิมพ์เพื่อกรองรายการ"/></label><label>เลือกรถ<select value={selected} onChange={e=>{setSelected(e.target.value);setPage(0)}}><option value="">-- เลือกรถ --</option>{options.map(c=><option key={c.key} value={c.key}>{c.plate} {c.prov} ({c.events.length} ครั้ง)</option>)}</select></label></fieldset><div className="tl-status" role="status">{status}</div></div>
    {car&&<><div className="vss05-toolbar tl-summary"><div className="tl-photo">{photo?<img src={photo} alt="ภาพประกอบจากรายงาน"/>:<span>{photoStatus}</span>}</div><div><h2>{car.plate} {car.prov}</h2><p>{photoStatus}</p><p>เจ้าของเรื่อง: {[...new Set(car.events.map(e=>e.owner).filter(Boolean))].join(' / ')||'—'}</p><p>ประเภทคดี: {[...new Set(car.events.map(e=>e.type).filter(Boolean))].join(' / ')||'—'}</p></div><div className="tl-metrics">{[[car.events.length,'ครั้งที่พบ'],[new Set(car.events.map(e=>e.d)).size,'วันที่พบ'],[new Set(car.events.map(e=>e.center)).size,'ศูนย์']].map(([n,l])=><div key={l}><strong>{n}</strong>{l}</div>)}</div></div>
    <div className="vss05-toolbar"><fieldset disabled={exporting} className="tl-heads">{headers.map((h,i)=><label key={i}>หัวรายงาน {i+1}<input maxLength={180} value={h} onChange={e=>{const next=headers.map((v,j)=>i===j?e.target.value:v);setHeaders(next);tlStore('vss05-timeline-header-v1',next)}}/></label>)}</fieldset><div className="tl-actions"><button type="button" disabled={!preview||exporting} onClick={()=>exportFile('png')}>บันทึก PNG</button><button type="button" disabled={!preview||exporting} onClick={()=>exportFile('copy')}>คัดลอกรูป</button><label className="tl-upload">อัปโหลดโลโก้<input type="file" disabled={exporting} accept="image/png,image/jpeg,image/webp" onChange={upload}/></label><button type="button" disabled={!preview||exporting} onClick={()=>exportFile('zip')}>โหลด ZIP</button></div><div className="tl-pages"><span>แสดงทั้งหมด {car.events.length} ครั้ง • 6 กล่องต่อแถว • หน้า 1 / 1</span></div>{renderError&&<p role="alert">{renderError}</p>}{preview&&<img className="tl-preview" src={preview} alt="พรีวิวลำดับเหตุการณ์แบบเส้นเชื่อมกล่อง"/>}</div></>}
  </section>
}

function AlertReport({ profile }) {

  // VSS05_TEMP_TAB_20261108 — แยกข้อมูลจริงกับแบบฟอร์มชั่วคราว
  const [activeReportTab, setActiveReportTab] = useState('official')

  const fileInputRef = useRef(null)

  const reportFrameRef = useRef(null)
  const tempReportFrameRef = useRef(null)
  const historyFrameRef = useRef(null)

  const [selectedFile, setSelectedFile] =
    useState(null)

  const [centers, setCenters] =
    useState([])

  const [
    selectedCenterId,
    setSelectedCenterId,
  ] = useState(
    profile?.role === 'center' &&
    profile?.center_id
      ? String(profile.center_id)
      : ''
  )

  const [inspectors, setInspectors] =
    useState([])

  const [
    selectedInspector,
    setSelectedInspector,
  ] = useState('')

  const [
    centersLoading,
    setCentersLoading,
  ] = useState(false)

  const [
    inspectorsLoading,
    setInspectorsLoading,
  ] = useState(false)

  const [convertedFile, setConvertedFile] =
    useState(null)

  const [isVss05Confirmed, setIsVss05Confirmed] =
    useState(false)  


  const isAdmin =
    profile?.role === 'admin'

  const isSupervisor =
    profile?.role === 'supervisor'

  const isCenter =
    profile?.role === 'center'

  const canChooseCenter =
    isAdmin || isSupervisor

  useEffect(() => {

    const loadCenters = async () => {

      setCentersLoading(true)

      const { data, error } =
        await supabase
          .from('centers')
          .select(
            'id, name, code, active'
          )
          .eq('active', true)
          .order('name')

      if (error) {

        console.error(
          'Load centers error:',
          error
        )

        setCenters([])
        setCentersLoading(false)

        return
      }

      setCenters(data || [])
      setCentersLoading(false)
    }

    loadCenters()

  }, [])  

  useEffect(() => {

    if (
      isCenter &&
      profile?.center_id
    ) {

      setSelectedCenterId(
        String(profile.center_id)
      )
    }

  }, [
    isCenter,
    profile?.center_id,
  ])

  const selectedCenter =
    centers.find(
      (center) =>
        String(center.id) ===
        String(selectedCenterId)
    )

  useEffect(() => {

    const loadInspectors = async () => {

      setSelectedInspector('')
      setInspectors([])
      setConvertedFile(null)
      setIsVss05Confirmed(false)

      if (!selectedCenterId) {
        setInspectorsLoading(false)
        return
      }

      setInspectorsLoading(true)

      const { data, error } =
        await supabase
          .from('center_members')
          .select(
            'id, name, rank, position, center_id, active'
          )
          .eq(
            'center_id',
            selectedCenterId
          )
          .eq('active', true)
          .order('name')

      if (error) {

        console.error(
          'Load inspectors error:',
          error
        )

        setInspectors([])
        setInspectorsLoading(false)

        return
      }

      setInspectors(data || [])
      setInspectorsLoading(false)
    }

    loadInspectors()

  }, [selectedCenterId])  


  const reportUrl =
    `${import.meta.env.BASE_URL}templates/VSS05_AlertReport.html`


  const handleFileChange = (event) => {

    const file =
      event.target.files?.[0]

    if (!file) {
      return
    }

    setSelectedFile(file)

    /*
      เมื่อมีการเลือกไฟล์ใหม่
      ให้ยกเลิกไฟล์ VSS05 เดิม
    */
    setConvertedFile(null)
    setIsVss05Confirmed(false)
  }


  const handleResetFile = () => {

    setSelectedFile(null)
    setConvertedFile(null)
    setIsVss05Confirmed(false)

    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const buildPhuketEyesPayload =
  async (sourceRows) => {

    /*
     * โหลดทะเบียนรถในระบบ
     */
    const {
      data: vehicleRows,
      error: vehicleError,
    } = await supabase
      .from('vehicles')
      .select(`
        id,
        plate_letters,
        plate_number,
        province,
        thumbnail_path,
        case_status,
        created_at
      `)
      .order(
        'created_at',
        {
          ascending: false,
        }
      )

    if (vehicleError) {
      throw vehicleError
    }


    /*
     * ทำ Index ทะเบียนในระบบ
     *
     * ถ้ามีทะเบียนซ้ำ
     * เลือกรถ open ก่อน
     * และเลือกรายการใหม่กว่า
     */
    const sortedVehicles =
      [...(vehicleRows || [])]
        .sort((a, b) => {

          const aOpen =
            a.case_status === 'open'

          const bOpen =
            b.case_status === 'open'

          if (aOpen !== bOpen) {
            return aOpen ? -1 : 1
          }

          return (
            new Date(
              b.created_at || 0
            ) -
            new Date(
              a.created_at || 0
            )
          )
        })


    const vehicleMap =
      new Map()


    sortedVehicles.forEach(
      (vehicle) => {

        const plate =
          [
            vehicle.plate_letters,
            vehicle.plate_number,
          ]
            .filter(Boolean)
            .join('')

        const key =
          makePlateMatchKey(
            plate,
            vehicle.province
          )

        if (
          key &&
          vehicle.thumbnail_path &&
          !vehicleMap.has(key)
        ) {
          vehicleMap.set(
            key,
            vehicle
          )
        }
      }
    )


    /*
     * รวมข้อมูล Excel
     * ทะเบียนเดียวกัน = รถ 1 คัน
     * แต่มีหลายจุดพบเหตุ
     */
    const groupedVehicles =
      new Map()

    const allDateTimes = []


    sourceRows.forEach((row) => {

      const plate =
        String(
          row['ทะเบียนรถ'] || ''
        ).trim()

      const province =
        String(
          row['จังหวัด'] || ''
        ).trim()


      if (!plate) {
        return
      }


      const key =
        makePlateMatchKey(
          plate,
          province
        )


      const dateTime =
        parseTemplateDateTime(
          row['วันที่-เวลา']
        )


      if (dateTime.date) {

        allDateTimes.push(
          `${dateTime.date}T${
            dateTime.time ||
            '00:00'
          }`
        )
      }


      if (
        !groupedVehicles.has(key)
      ) {

        groupedVehicles.set(
          key,
          {
            vss05Key: key,

            plate,
            prov: province,

            owner:
              String(
                row['เจ้าของเรื่อง'] ||
                ''
              ).trim(),

            type:
              String(
                row['รายละเอียดคดี'] ||
                ''
              ).trim(),

             

            s: [],

            imageDataUrl: '',
          }
        )
      }


      const vehicle =
        groupedVehicles.get(key)


      /*
       * ถ้าแถวแรกไม่มีข้อมูล
       * แต่แถวถัดไปมี
       */
      if (
        !vehicle.owner &&
        row['เจ้าของเรื่อง']
      ) {
        vehicle.owner =
          String(
            row['เจ้าของเรื่อง']
          ).trim()
      }


      if (
        !vehicle.type &&
        row['รายละเอียดคดี']
      ) {
        vehicle.type =
          String(
            row['รายละเอียดคดี']
          ).trim()
      }


      


      vehicle.s.push({
        place:
          String(
            row['จุดที่พบ'] || ''
          ).trim(),

        d: dateTime.date,

        t: dateTime.time,
      })
    })


    /*
     * ดึง Thumbnail
     * เฉพาะรถที่ทะเบียนตรงกัน
     */
    await Promise.all(

      [...groupedVehicles.entries()]
        .map(
          async ([key, item]) => {

            const vehicle =
              vehicleMap.get(key)

            if (
              !vehicle?.thumbnail_path
            ) {
              return
            }


            const {
              data: thumbnailBlob,
              error: thumbnailError,
            } =
              await supabase.storage
                .from(
                  'vehicle-images'
                )
                .download(
                  vehicle.thumbnail_path
                )


            if (
              thumbnailError ||
              !thumbnailBlob
            ) {

              console.warn(
                'โหลด Thumbnail ไม่สำเร็จ:',
                key,
                thumbnailError
              )

              return
            }


            try {

              item.imageDataUrl =
                await blobToDataUrl(
                  thumbnailBlob
                )

            } catch (error) {

              console.warn(
                'แปลง Thumbnail ไม่สำเร็จ:',
                key,
                error
              )
            }
          }
        )
    )


    /*
     * หาวันเริ่ม / วันจบ
     */
    
        
    /* =========================================
      ค่าเริ่มต้นของวันที่รายงานประจำวัน
      วันที่รายงาน = วันนี้
      ช่วงสถิติ = เมื่อวาน 00:00 - 23:59
    ========================================= */

    const now = new Date()

    const pad = (number) =>
      String(number).padStart(2, '0')

    const toLocalISO = (date) =>
      `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

    const yesterday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 1
    )

    const reportDate = toLocalISO(now)
    const statisticsDate = toLocalISO(yesterday)

    return {
      reportDate,

      start: {
        d: statisticsDate,
        t: '00:00',
      },

      end: {
        d: statisticsDate,
        t: '23:59',
      },

      face: [],
      lpr: [...groupedVehicles.values()],
    }


    
  }

  const sendToPhuketEyes =
  (payload) => {

    const frame =
      (activeReportTab === 'temporary' ? tempReportFrameRef.current : reportFrameRef.current)
    if (!frame) {
      return
    }

    const send = () => {

      frame.contentWindow
        ?.postMessage(
          {
            type:
              'LOAD_VSS05_DATA',

            payload,
          },

          window.location.origin
        )
    }


    try {

      if (
        frame.contentDocument
          ?.readyState === 'complete'
      ) {
        send()
      } else {

        frame.addEventListener(
          'load',
          send,
          {
            once: true,
          }
        )
      }

    } catch {
      send()
    }
  }


  const handleConvert = async () => {

  if (
    !selectedFile ||
    !selectedCenterId ||
    !selectedInspector
  ) {
    return
  }


  try {

    setConvertedFile(null)
    setIsVss05Confirmed(false)


    /*
     * ผู้ตรวจสอบ
     */
    const inspector =
      inspectors.find(
        (person) =>
          String(person.id) ===
          String(selectedInspector)
      )


    if (!inspector) {

      window.alert(
        'ไม่พบข้อมูลผู้ตรวจสอบ'
      )

      return
    }


    /*
     * อ่าน alert_export.xlsx
     */
    const arrayBuffer =
      await selectedFile.arrayBuffer()


    const workbook =
      XLSX.read(
        arrayBuffer,
        {
          type: 'array',
        }
      )


    const sourceSheetName =
      workbook.SheetNames[0]


    const sourceSheet =
      workbook.Sheets[
        sourceSheetName
      ]


    const sourceRows =
      XLSX.utils.sheet_to_json(
        sourceSheet,
        {
          defval: '',
          raw: false,
        }
      )


    /*
     * ตรวจโครงสร้างไฟล์
     */
    const requiredColumns = [
      'วันที่-เวลา',
      'ทะเบียนรถ',
      'จังหวัด',
      'จุดที่พบ',
      'เจ้าของเรื่อง',
      'รายละเอียดคดี',
      'แผนเผชิญเหตุ',
    ]


    const firstRow =
      sourceRows[0]


    if (!firstRow) {

      window.alert(
        'ไม่พบข้อมูลในไฟล์ alert_export'
      )

      return
    }


    const missingColumns =
      requiredColumns.filter(
        (column) =>
          !Object.prototype.hasOwnProperty.call(
            firstRow,
            column
          )
      )


    if (missingColumns.length > 0) {

      window.alert(
        'รูปแบบไฟล์ไม่ถูกต้อง\n\n' +
        'ไม่พบคอลัมน์: ' +
        missingColumns.join(', ')
      )

      return
    }


    /*
     * สภ ตามศูนย์
     */
    const stationName =
      getStationName(
        selectedCenter
      )


    /*
     * Mapping alert_export → VSS05
     */
    // แถวข้อมูลที่ใช้สร้าง VSS05
          const reportSourceRows = sourceRows.filter(
            (row) =>
              String(row['วันที่-เวลา'] || '').trim()
          )

          // สร้าง Key ตามลำดับแถวจริงใน Excel
          const rowKeys = reportSourceRows.map(
            (row) =>
              makePlateMatchKey(
                row['ทะเบียนรถ'],
                row['จังหวัด']
              )
          )

          // ตรวจสอบทะเบียนก่อนสร้างรายงาน
          if (
            reportSourceRows.some(
              (row) =>
                !String(row['ทะเบียนรถ'] || '').trim()
            )
          ) {
            window.alert(
              'พบรายการที่มีวันที่แจ้งเตือน แต่ไม่มีทะเบียนรถ\n' +
              'กรุณาตรวจสอบไฟล์ Excel ก่อนแปลง'
            )
            return
          }

          // สร้างข้อมูล Excel
          const outputRows = reportSourceRows.map(
            (row) => {

          const dateTime =
            parseAlertDateTime(
              row['วันที่-เวลา']
            )


          return {

            'วัน Alert':
              dateTime?.date || '',

            'เวลา Alert':
              dateTime?.time ?? '',

            'สภ':
              stationName,

            'ด่านตรวจ':
              row['จุดที่พบ'] || '',

            'ป้ายทะเบียน':
              [
                row['ทะเบียนรถ'],
                row['จังหวัด'],
              ]
                .filter(Boolean)
                .join(' '),

            'ผลการตรวจสอบข้อมูล':
              '',

            'หน่วยงานรับผิดชอบ':
              row['เจ้าของเรื่อง'] || '',

            'รายละเอียดคดี':
              row['รายละเอียดคดี'] || '',

            'การปฎิบัติงาน':
              row['แผนเผชิญเหตุ'] || '',

            'ผลการปฎิบัติงาน':
              '',

            'ข้อมูลที่ผิด':
              '-',

            'ชื่อ-นามสกุล ผู้ตรวจสอบ':
              inspector.name || '',
          }

        })


    /*
     * สร้าง Worksheet VSS05
     */
    
    const outputSheet =
      XLSX.utils.json_to_sheet(
        outputRows,
        {
          header: [
            'วัน Alert',
            'เวลา Alert',
            'สภ',
            'ด่านตรวจ',
            'ป้ายทะเบียน',
            'ผลการตรวจสอบข้อมูล',
            'หน่วยงานรับผิดชอบ',
            'รายละเอียดคดี',
            'การปฎิบัติงาน',
            'ผลการปฎิบัติงาน',
            'ข้อมูลที่ผิด',
            'ชื่อ-นามสกุล ผู้ตรวจสอบ',
          ],

          cellDates: true,
        }
      )


    /*
    * จัดข้อความให้อยู่กึ่งกลาง
    */
    const range =
      XLSX.utils.decode_range(
        outputSheet['!ref']
      )

    for (
      let row = range.s.r;
      row <= range.e.r;
      row += 1
    ) {

      for (
        let col = range.s.c;
        col <= range.e.c;
        col += 1
      ) {

        const cellAddress =
          XLSX.utils.encode_cell({
            r: row,
            c: col,
          })

        const cell =
          outputSheet[cellAddress]

        if (!cell) {
          continue
        }

        cell.s = {
          alignment: {
            horizontal: 'center',
            vertical: 'center',
            wrapText: true,
          },
        }
      }
    }


    
    /*
     * Format วันที่ / เวลา
     */
    for (
      let rowNumber = 2;
      rowNumber <=
        outputRows.length + 1;
      rowNumber += 1
    ) {

      const dateCell =
        outputSheet[
          `A${rowNumber}`
        ]

      const timeCell =
        outputSheet[
          `B${rowNumber}`
        ]


      if (dateCell) {
        dateCell.z =
          'dd/mm/yyyy'
      }


      if (timeCell) {
        timeCell.z =
          'hh:mm:ss'
      }

    }


    /*
     * ความกว้าง Column
     */
    outputSheet['!cols'] = [

      { wch: 14 }, // วัน
      { wch: 12 }, // เวลา
      { wch: 20 }, // สภ
      { wch: 42 }, // ด่าน
      { wch: 24 }, // ป้ายทะเบียน
      { wch: 22 }, // ตรวจสอบ
      { wch: 30 }, // หน่วยงาน
      { wch: 40 }, // คดี
      { wch: 55 }, // การปฏิบัติ
      { wch: 22 },
      { wch: 22 },
      { wch: 30 }, // ผู้ตรวจสอบ

    ]


    /*
     * สร้าง Workbook ใหม่
     */
    const outputWorkbook =
      XLSX.utils.book_new()


    XLSX.utils.book_append_sheet(
      outputWorkbook,
      outputSheet,
      'รายละเอียดรถแจ้งเตือน'
    )


    /*
     * แปลงเป็นไฟล์ XLSX
     * แต่ยังไม่ Download
     */
    const outputBuffer =
      XLSX.write(
        outputWorkbook,
        {
          bookType: 'xlsx',
          type: 'array',
          cellDates: true,
        }
      )


    const blob =
      new Blob(
        [outputBuffer],
        {
          type:
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }
      )


    setConvertedFile({
      blob,

      // เก็บ Workbook สำหรับแก้ข้อมูลหลังยืนยัน
      workbook: outputWorkbook,

      // Key ที่ตรงกับแถวใน Excel
      rowKeys,

      fileName:
        `VSS05_${new Date()
          .toISOString()
          .slice(0, 10)}.xlsx`,

      rowCount: outputRows.length,
    })

    /*
    * ส่งข้อมูลเข้า Phuket Eyes
    */
    try {

      const phuketEyesPayload =
        await buildPhuketEyesPayload(
          reportSourceRows
        )

      sendToPhuketEyes(
        phuketEyesPayload
      )

    } catch (templateError) {

      console.error(
        'Load Phuket Eyes error:',
        templateError
      )

      window.alert(
        'สร้าง Excel VSS05 สำเร็จแล้ว\n' +
        'แต่ไม่สามารถเติมข้อมูลเข้า Phuket Eyes ได้'
      )
    }


  } catch (error) {

    console.error(
      'Convert VSS05 error:',
      error
    )


    window.alert(
      'ไม่สามารถแปลงไฟล์ VSS05 ได้'
    )
  }

}


const handleVss05Confirm = () => {
  if (!convertedFile) return

  (activeReportTab === 'temporary' ? tempReportFrameRef.current : reportFrameRef.current)?.contentWindow?.postMessage(
    {
      type: 'REQUEST_VSS05_CONFIRMATION',
    },
    window.location.origin
  )
}


/* ==================================================
   VSS05 - รับข้อมูลที่ยืนยันแล้วจาก Phuket Eyes
================================================== */

useEffect(() => {

  const handleVss05Message = (event) => {

    // รับเฉพาะ iframe รายงานในเว็บไซต์เดียวกัน
    if (
      event.origin !== window.location.origin ||
      event.source !== (activeReportTab === 'temporary' ? tempReportFrameRef.current : reportFrameRef.current)?.contentWindow
    ) {
      return
    }

    const message = event.data

    if (!message || typeof message !== 'object') {
      return
    }

    // เมื่อผู้ใช้แก้ข้อมูลหลังยืนยัน
    if (message.type === 'VSS05_CONFIRMATION_RESET') {
      setIsVss05Confirmed(false)
      return
    }

    if (message.type !== 'VSS05_DATA_CONFIRMED') {
      return
    }

    // ตรวจสอบไฟล์ต้นฉบับที่แปลงไว้
    if (
      !convertedFile?.workbook ||
      !Array.isArray(convertedFile.rowKeys) ||
      !Array.isArray(message.lpr)
    ) {
      setIsVss05Confirmed(false)
      return
    }

    try {

      const resultMap = new Map()

      // รับค่าล่าสุดที่ผู้ใช้ตรวจสอบแล้ว
      for (const item of message.lpr) {

        const key = String(
          item.vss05Key || ''
        ).trim()

        // รถที่เพิ่มเองและไม่มีแถวใน Excel
        if (!key) continue

        if (resultMap.has(key)) {
          throw new Error(
            `พบรหัสทะเบียนซ้ำในข้อมูลยืนยัน: ${key}`
          )
        }

        resultMap.set(key, {
          result: String(item.result || '').trim(),
          arrest: String(item.arrest || '').trim(),
        })
      }

      // ตรวจสอบว่ารถจาก Excel ทุกคันได้รับผล
      const missingKeys = [
        ...new Set(convertedFile.rowKeys)
      ].filter(
        (key) => !resultMap.has(key)
      )

      if (missingKeys.length > 0) {
        throw new Error(
          `ไม่พบผลตรวจสอบของรถ ${missingKeys.length} ทะเบียน\n` +
          'กรุณาตรวจสอบรายการรถใน Phuket Eyes'
        )
      }

      const workbook = convertedFile.workbook

      const sheet =
        workbook.Sheets['รายละเอียดรถแจ้งเตือน']

      if (!sheet) {
        throw new Error(
          'ไม่พบ Worksheet รายละเอียดรถแจ้งเตือน'
        )
      }

      // เขียนค่าลง Excel ตามลำดับแถวต้นฉบับ
      convertedFile.rowKeys.forEach((key, index) => {

        const values = resultMap.get(key)

        // Excel แถวแรกเป็น Header
        const excelRow = index + 2

        const updates = [
          // F = ผลการตรวจสอบข้อมูล
          [`F${excelRow}`, values.result],

          // J = ผลการปฎิบัติงาน
          [`J${excelRow}`, values.arrest],
        ]

        for (const [address, value] of updates) {

          const cell = sheet[address] || {}

          // อัปเดตค่าโดยรักษา Style เดิม
          sheet[address] = {
            ...cell,
            t: 's',
            v: value,
            s: cell.s || {
              alignment: {
                horizontal: 'center',
                vertical: 'center',
                wrapText: true,
              },
            },
          }
        }
      })

      // สร้าง XLSX ใหม่จากข้อมูลที่ยืนยันแล้ว
      const outputBuffer = XLSX.write(
        workbook,
        {
          bookType: 'xlsx',
          type: 'array',
          cellDates: true,
        }
      )

      const blob = new Blob(
        [outputBuffer],
        {
          type:
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }
      )

      // เปลี่ยนไฟล์ดาวน์โหลดเป็นฉบับล่าสุด
      setConvertedFile((previous) => {

        if (
          !previous ||
          previous.workbook !== workbook
        ) {
          return previous
        }

        return {
          ...previous,
          blob,
        }
      })

      // ปลดล็อกปุ่มดาวน์โหลด
      setIsVss05Confirmed(true)

    } catch (error) {

      console.error(
        'VSS05 confirmation error:',
        error
      )

      setIsVss05Confirmed(false)

      window.alert(
        'ยืนยันข้อมูล VSS05 ไม่สำเร็จ\n\n' +
        (error.message || 'เกิดข้อผิดพลาด')
      )
    }
  }

  window.addEventListener(
    'message',
    handleVss05Message
  )

  return () => {
    window.removeEventListener(
      'message',
      handleVss05Message
    )
  }

}, [convertedFile, activeReportTab])




    /* VSS05_DAILY_V1_20261106 — separate from existing XLSX conversion. */
  const vss05LiveRef = useRef({selectedInspector,inspectors,centers})
  vss05LiveRef.current = {selectedInspector,inspectors,centers}
  useEffect(() => {
    let alive = true
    const frame = () => reportFrameRef.current?.contentWindow
    const isCentral = String(selectedCenterId) === '10'
    const center = isCentral ? null : Number(selectedCenterId)
    const validCenter = isCentral || [1,2,4,7,8,9].includes(center)
    const dateOk = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d||'')) &&
      !Number.isNaN(new Date(`${d}T12:00:00`).getTime())
    const context = () => {
      const current=vss05LiveRef.current
      frame()?.postMessage({
        type: 'VSS05_DAILY_CONTEXT', central: isCentral,
        centerId: validCenter ? center : null,
        inspectorId: current.selectedInspector || '',
        inspectorName: current.inspectors.find(
          p=>String(p.id)===String(current.selectedInspector)
        )?.name || ''
      }, window.location.origin)
    }
    const blobOf = async data => {
      if (typeof data !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(data))
        throw new Error('ภาพต้องเป็น JPEG, PNG หรือ WebP เท่านั้น')
      const blob=await fetch(data).then(r=>r.blob())
      if(!blob.size || blob.size>1048576) throw new Error('รูปต้องมีขนาดไม่เกิน 1MB')
      return blob
    }
    // VSS05_IMAGE_CLEANUP_V2_20261106
    const imageRefs = payload => {
      const paths = new Set()
      for (const kind of ['face','lpr']) {
        const entries = Array.isArray(payload?.[kind]) ? payload[kind] : []
        for (const item of entries) {
          const value = item?.image_path
          if (typeof value === 'string' && value) paths.add(value)
        }
      }
      return paths
    }
    const safeScopedImage = (path, centerId, reportDate) => {
      const prefix = `${centerId}/${reportDate}/`
      return typeof path === 'string' && path.startsWith(prefix) &&
        /^[0-9a-f-]{36}\.(?:jpg|jpeg|png|webp)$/i.test(path.slice(prefix.length))
    }
    const loadImages = async reports => {
      const copy=JSON.parse(JSON.stringify(reports||[]))
      const todo=[]
      for(const rec of copy) for(const kind of ['face','lpr'])
        for(const item of rec.payload?.[kind]||[]) if(item.image_path) todo.push(item)
      let failures=0
      for(let i=0;i<todo.length;i+=6){
        await Promise.all(todo.slice(i,i+6).map(async item=>{
          const {data,error}=await supabase.storage.from('vss05-daily-assets').download(item.image_path)
          if(error || !data){failures+=1;return}
          try{item.imageDataUrl=await blobToDataUrl(data)}catch{failures+=1}
        }))
      }
      return {records:copy,imageError:failures>0}
    }
    const onDailyMessage=async event=>{
      if(!alive || event.origin!==window.location.origin || event.source!==frame()) return
      const msg=event.data
      if(!msg || !String(msg.type||'').startsWith('VSS05_DAILY_')) return
      if(msg.type==='VSS05_DAILY_READY'){context();return}
      if(msg.type==='VSS05_DAILY_GET_REQUEST'){
        if(!validCenter || !dateOk(msg.reportDate)){
          frame()?.postMessage({type:'VSS05_DAILY_LOAD_RESULT',
            requestId:msg.requestId,reportDate:msg.reportDate,
            error:'กรุณาเลือกศูนย์และวันที่รายงานให้ถูกต้อง'},event.origin)
          return
        }
        const requestId=msg.requestId,reportDate=msg.reportDate
        try{
          const {data,error}=await supabase.rpc(
            isCentral ? 'vss05_daily_central' : 'vss05_daily_get',
            isCentral ? {p_report_date:reportDate} :
              {p_center_id:center,p_report_date:reportDate}
          )
          if(error) throw error
          const rawRecords=isCentral
            ? (Array.isArray(data?.reports) ? data.reports : [])
            : (data?.record ? [data.record] : [])
          const namedRecords=rawRecords.map(rec=>({
            ...rec,
            center_name: vss05LiveRef.current.centers.find(
              c=>Number(c.id)===Number(rec.center_id))?.name ||
              `ศูนย์ ${rec.center_id}`
          }))
          const images=await loadImages(namedRecords)
          if(!alive || event.source!==frame()) return
          frame()?.postMessage({
            type:'VSS05_DAILY_LOAD_RESULT',requestId,reportDate,
            result:{
              records:images.records,
              saved_count:isCentral ? Number(data?.saved_count || 0) : (data?.found ? 1 : 0),
              expected_count:isCentral ? 6 : 1,
              complete:isCentral ? data?.complete===true : data?.found===true
            },imageError:images.imageError
          },event.origin)
        }catch(err){
          if(alive && event.source===frame()) frame()?.postMessage({
            type:'VSS05_DAILY_LOAD_RESULT',requestId,reportDate,
            error:err?.message||'โหลดข้อมูลไม่สำเร็จ'
          },event.origin)
        }
        return
      }
      if(msg.type==='VSS05_DAILY_SAVE_REQUEST'){
        if(!validCenter || isCentral || !dateOk(msg.reportDate)){
          frame()?.postMessage({type:'VSS05_DAILY_SAVE_RESULT',
            requestId:msg.requestId,reportDate:msg.reportDate,
            error:'ไม่มีสิทธิ์บันทึก หรือศูนย์/วันที่ไม่ถูกต้อง'},event.origin)
          return
        }
        const requestId=msg.requestId,reportDate=msg.reportDate
        const freshUploads=[]
        let saveRpcStarted=false
        try{
          // Read current saved revision BEFORE uploading. If another editor changed
          // this day, stop early rather than leaving unnecessary files in Storage.
          const {data:oldData,error:oldError}=await supabase.rpc('vss05_daily_get',{
            p_center_id:center,p_report_date:reportDate
          })
          if(oldError) throw oldError
          const oldRecord=oldData?.record || null
          if(Number(oldRecord?.revision||0)!==Number(msg.expectedRevision||0))
            throw new Error('ข้อมูลรายงานถูกแก้ไขจากหน้าจออื่น กรุณาโหลดใหม่ก่อนบันทึก')
          const oldImageRefs=imageRefs(oldRecord?.payload)
          if(!msg.payload || !Array.isArray(msg.payload.face) || !Array.isArray(msg.payload.lpr))
            throw new Error('รูปแบบรายงานไม่ถูกต้อง')
          const clean={...msg.payload}
          for(const kind of ['face','lpr']){
            clean[kind]=[]
            for(const entry of msg.payload[kind]){
              const item={...entry}
              delete item.image_data
              if(entry.image_data){
                const blob=await blobOf(entry.image_data)
                const ext=blob.type==='image/png'?'png':blob.type==='image/webp'?'webp':'jpg'
                const filePath=`${center}/${reportDate}/${crypto.randomUUID()}.${ext}`
                const {error:uploadError}=await supabase.storage.from('vss05-daily-assets')
                  .upload(filePath,blob,{contentType:blob.type,upsert:false})
                if(uploadError) throw uploadError
                freshUploads.push(filePath)
                item.image_path=filePath
              }
              item.image_path=String(item.image_path||'')
              clean[kind].push(item)
            }
          }
          // Once the save RPC starts, do not roll back new files based on a
          // network error: the DB might have committed despite a lost response.
          saveRpcStarted=true
          const {data,error}=await supabase.rpc('vss05_daily_save',{
            p_center_id:center,p_report_date:reportDate,p_payload:clean,
            p_expected_revision:Number(msg.expectedRevision||0)
          })
          if(error) throw error

          // DB save confirmed. Re-read the persisted payload before removing
          // anything, and NEVER delete a still-referenced or out-of-scope path.
          // A cleanup failure is nonfatal: the new report is already saved.
          let cleanupWarning=''
          const obsoleteCandidates=[...oldImageRefs].filter(
            path=>safeScopedImage(path,center,reportDate) && !imageRefs(clean).has(path)
          )
          if(obsoleteCandidates.length){
            try{
              const {data:verified,error:verifyError}=await supabase.rpc(
                'vss05_daily_get',{p_center_id:center,p_report_date:reportDate}
              )
              if(verifyError || Number(verified?.record?.revision)!==Number(data.revision)){
                cleanupWarning='ไม่สามารถตรวจยืนยันรุ่นข้อมูลเพื่อเก็บกวาดรูปเก่าได้'
              }else{
                const persistedRefs=imageRefs(verified.record?.payload)
                const obsolete=obsoleteCandidates.filter(path=>!persistedRefs.has(path))
                for(let i=0;i<obsolete.length;i+=50){
                  const {error:removeError}=await supabase.storage
                    .from('vss05-daily-assets').remove(obsolete.slice(i,i+50))
                  if(removeError) throw removeError
                }
              }
            }catch(e){
              console.warn('VSS05 old image cleanup failed:',e)
              cleanupWarning='บันทึกสำเร็จ แต่ยังลบไฟล์รูปเก่าบางรายการไม่ได้'
            }
          }
          if(!alive || event.source!==frame()) return
          frame()?.postMessage({type:'VSS05_DAILY_SAVE_RESULT',requestId,reportDate,
            revision:data.revision,payload:clean,cleanupWarning},event.origin)
        }catch(err){
          // Safe rollback only when the save RPC was NEVER attempted.
          // On an ambiguous network failure after RPC start, leave uploads
          // in place and reconcile later instead of risking broken images.
          if(!saveRpcStarted && freshUploads.length){
            try{
              const {error:cleanupError}=await supabase.storage
                .from('vss05-daily-assets').remove(freshUploads)
              if(cleanupError) console.warn('VSS05 upload rollback:',cleanupError)
            }catch(cleanupError){console.warn('VSS05 upload rollback:',cleanupError)}
          }
          if(alive && event.source===frame()) frame()?.postMessage({
            type:'VSS05_DAILY_SAVE_RESULT',requestId,reportDate,
            error:err?.message||'บันทึกไม่สำเร็จ'
          },event.origin)
        }
      }
    }
    window.addEventListener('message',onDailyMessage)
    context()
    return ()=>{alive=false;window.removeEventListener('message',onDailyMessage)}
  },[selectedCenterId])


  useEffect(() => {
    const frame=reportFrameRef.current?.contentWindow
    if(!frame) return
    const isCentral=String(selectedCenterId)==='10'
    frame.postMessage({
      type:'VSS05_DAILY_CONTEXT', central:isCentral,
      centerId:isCentral ? null : Number(selectedCenterId)||null,
      inspectorId:selectedInspector||'',
      inspectorName:inspectors.find(p=>String(p.id)===String(selectedInspector))?.name||''
    },window.location.origin)
  },[selectedCenterId,selectedInspector,inspectors])

  // VSS05_HISTORY_V1_20261127 — separate read-only iframe and RPC.
  useEffect(() => {
    if (activeReportTab !== 'history') return
    let alive = true, seq = 0, dataset = null
    const frame = () => historyFrameRef.current?.contentWindow
    const center = Number(selectedCenterId)
    const isCentral = center === 10
    const valid = [1,2,4,7,8,9,10].includes(center)
    const dateOk = value => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false
      const d = new Date(value + 'T00:00:00Z')
      return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === value
    }
    const partition = items => {
      const pages = []; let page = [], used = 0
      for (const item of items) {
        let rest = item.s.slice()
        while (rest.length) {
          const take = rest.splice(0, 8-used)
          page.push({...item, s:take}); used += take.length
          if (used === 8) { pages.push(page); page=[]; used=0 }
        }
      }
      if (page.length) pages.push(page)
      return pages
    }
    const onMessage = async event => {
      if (!alive || event.origin !== window.location.origin || event.source !== frame()) return
      const msg = event.data || {}
      if (!['VSS05_HISTORY_GET','VSS05_HISTORY_PAGE'].includes(msg.type)) return
      const current = ++seq
      const send = result => {
        if (alive && current === seq && event.source === frame()) {
          frame()?.postMessage({type:'VSS05_HISTORY_RESULT',requestId:msg.requestId,...result},event.origin)
        }
      }
      try {
        if (!valid) throw new Error('กรุณาเลือกศูนย์ก่อนเรียกดูข้อมูล')
        if (msg.type === 'VSS05_HISTORY_GET') {
          dataset=null
          if (!dateOk(msg.start) || !dateOk(msg.end) || msg.start > msg.end) throw new Error('ช่วงวันที่ไม่ถูกต้อง')
          const {data,error}=await supabase.rpc('vss05_history_get',{
            p_center_id:center,p_start:msg.start,p_end:msg.end
          })
          if (error) throw error
          if (!alive || current !== seq) return
          if (!Array.isArray(data?.records)) throw new Error('รูปแบบข้อมูลย้อนหลังไม่ถูกต้อง')
          const lists={face:[],lpr:[]}
          for (const rec of data.records) {
            const name=vss05LiveRef.current.centers.find(c=>Number(c.id)===Number(rec.center_id))?.name || `ศูนย์ ${rec.center_id}`
            for (const kind of ['face','lpr']) for (const item of rec.payload?.[kind] || []) {
              const s=(Array.isArray(item.s)?item.s:[]).filter(x=>dateOk(x.d)&&x.d>=msg.start&&x.d<=msg.end)
                .sort((a,b)=>(a.d+'T'+(a.t||'')).localeCompare(b.d+'T'+(b.t||'')))
              if(s.length) lists[kind].push({...item,s,originCenterName:isCentral?name:'',sourceReportDate:rec.report_date})
            }
          }
          for (const kind of ['face','lpr']) lists[kind].sort((a,b)=>(a.s[0].d+'T'+(a.s[0].t||'')).localeCompare(b.s[0].d+'T'+(b.s[0].t||'')))
          const totals={face:lists.face.reduce((n,i)=>n+i.s.length,0),lpr:lists.lpr.reduce((n,i)=>n+i.s.length,0)}
          const faces=partition(lists.face), cars=partition(lists.lpr)
          dataset={start:msg.start,end:msg.end,totals,faces,cars,pages:Math.max(1,faces.length,cars.length)}
        }
        if(!dataset) throw new Error('กรุณาโหลดช่วงข้อมูลก่อน')
        const page=msg.type==='VSS05_HISTORY_GET'?0:Number(msg.page)
        if(!Number.isInteger(page)||page<0||page>=dataset.pages) throw new Error('หน้ารายงานไม่ถูกต้อง')
        const face=structuredClone(dataset.faces[page]||[]),lpr=structuredClone(dataset.cars[page]||[])
        let imageError=false
        const items=[...face,...lpr].filter(i=>i.image_path)
        const cache=new Map()
        for(let i=0;i<items.length;i+=6){
          if(!alive||current!==seq) return
          await Promise.all(items.slice(i,i+6).map(async item=>{
            try {
              if(!cache.has(item.image_path)) cache.set(item.image_path,(async()=>{
                const {data,error}=await supabase.storage.from('vss05-daily-assets').download(item.image_path)
                if(error||!data) throw error||new Error('image unavailable')
                return blobToDataUrl(data)
              })())
              item.imageDataUrl=await cache.get(item.image_path)
            }catch{imageError=true}
          }))
        }
        send({start:dataset.start,end:dataset.end,totals:dataset.totals,page,pages:dataset.pages,face,lpr,imageError})
      }catch(error){send({error:error?.message||'โหลดข้อมูลย้อนหลังไม่สำเร็จ'})}
    }
    window.addEventListener('message',onMessage)
    return ()=>{alive=false;seq++;window.removeEventListener('message',onMessage)}
  },[activeReportTab,selectedCenterId])

const handleDownload = () => {

    if (!convertedFile?.blob || !isVss05Confirmed) {
      return
    }


    const url =
      URL.createObjectURL(
        convertedFile.blob
      )


    const link =
      document.createElement('a')


    link.href = url

    link.download =
      convertedFile.fileName ||
      'VSS05.xlsx'


    document.body.appendChild(
      link
    )


    link.click()


    document.body.removeChild(
      link
    )


    URL.revokeObjectURL(url)

  }


  return (

    <div className="alert-report-page">

      {/* VSS05_TEMP_TAB_20261108: เมนูสลับโหมดภายในหน้าเดิม */}
      <div className="vss05-report-tabs" role="tablist" aria-label="เลือกโหมดรายงาน">
        <button
          type="button"
          role="tab"
          aria-selected={activeReportTab === 'official'}
          className={activeReportTab === 'official' ? 'active' : ''}
          onClick={() => { setActiveReportTab('official'); setConvertedFile(null); setIsVss05Confirmed(false) }}
        >
          รายงานประจำวัน (บันทึกข้อมูล)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeReportTab === 'temporary'}
          className={activeReportTab === 'temporary' ? 'active' : ''}
          onClick={() => { setActiveReportTab('temporary'); setConvertedFile(null); setIsVss05Confirmed(false) }}
        >
          รายงานชั่วคราว (สภ. / ไม่บันทึก)
        </button>
        <button type="button" role="tab" aria-selected={activeReportTab === 'history'}
          className={activeReportTab === 'history' ? 'active' : ''}
          onClick={()=>{setActiveReportTab('history');setConvertedFile(null);setIsVss05Confirmed(false)}}>
          รายงานย้อนหลัง (อ่านอย่างเดียว)
        </button>
        <button type="button" role="tab" aria-selected={activeReportTab === 'timeline'}
          className={activeReportTab === 'timeline' ? 'active' : ''}
          onClick={()=>{setActiveReportTab('timeline');setConvertedFile(null);setIsVss05Confirmed(false)}}>
          เส้นทางความเคลื่อนไหว
        </button>
      </div>

      {/* VSS05_SHARED_UPLOAD_V6_20261108: บาร์อัปโหลดใช้ร่วมกัน แต่แปลงลง iframe ของแท็บที่เลือก */}
      {/* =========================================
          VSS05 TOOLBAR
      ========================================== */}
      {activeReportTab !== 'history' && activeReportTab !== 'timeline' && (
      <section className="vss05-toolbar">

        <div className="vss05-toolbar-head">

          <div>

            <span className="vss05-toolbar-code">
              VSS05
            </span>

            <h2>
              เครื่องมือแปลงรายงานการแจ้งเตือน
            </h2>

            <p>
              อัปโหลดไฟล์ alert_export
              แล้วแปลงเป็นรูปแบบ VSS05
            </p>

          </div>

        </div>


        <div className="vss05-toolbar-grid">


          {/* ===============================
              FILE
          ================================ */}

          <div className="vss05-tool-block">

            <div className="vss05-tool-label">

              <FileSpreadsheet size={17} />

              <span>
                ไฟล์ Alert Export
              </span>

            </div>


            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
              onChange={handleFileChange}
              hidden
            />


            {!selectedFile ? (

              <button
                type="button"
                className="vss05-upload-button"
                onClick={() =>
                  fileInputRef.current?.click()
                }
              >

                <Upload size={18} />

                อัปโหลด alert_export

              </button>

            ) : (

              <div className="vss05-file-selected">

                <div>

                  <strong>
                    {selectedFile.name}
                  </strong>

                  <span>
                    {(
                      selectedFile.size /
                      1024
                    ).toFixed(1)} KB
                  </span>

                </div>


                <button
                  type="button"
                  className="vss05-file-reset"
                  onClick={handleResetFile}
                  title="เลือกไฟล์ใหม่"
                >

                  <RefreshCw size={16} />

                </button>

              </div>

            )}

          </div>


          {/* ===============================
              CENTER
          ================================ */}

          <div className="vss05-tool-block">

            <div className="vss05-tool-label">

              <Building2 size={17} />

              <span>
                ศูนย์ที่จัดทำรายงาน
              </span>

            </div>


            {canChooseCenter ? (

              <select
                className="vss05-select"
                value={selectedCenterId}
                disabled={centersLoading}
                onChange={(event) => {

                  setSelectedCenterId(
                    event.target.value
                  )

                  setSelectedInspector('')
                  setConvertedFile(null)
                  setIsVss05Confirmed(false)
                }}
              >

                <option value="">
                  {centersLoading
                    ? 'กำลังโหลดศูนย์...'
                    : '-- เลือกศูนย์ --'}
                </option>

                {centers.map((center) => (

                  <option
                    key={center.id}
                    value={String(center.id)}
                  >
                    {center.name}
                  </option>

                ))}

              </select>

            ) : (

              <div className="vss05-fixed-value">

                <Building2 size={16} />

                <span>
                  {selectedCenter?.name ||
                    profile?.agency ||
                    '-'}
                </span>

              </div>

            )}

          </div>


          {/* ===============================
              INSPECTOR
          ================================ */}

          <div className="vss05-tool-block">

            <div className="vss05-tool-label">

              <UserRound size={17} />

              <span>
                ผู้ตรวจสอบ
              </span>

            </div>


            <select
              className="vss05-select"
              value={selectedInspector}
              disabled={
                !selectedCenterId ||
                inspectorsLoading
              }
              onChange={(event) => {

                setSelectedInspector(
                  event.target.value
                )

                setConvertedFile(null)
                setIsVss05Confirmed(false)
              }}
            >

              <option value="">

                {!selectedCenterId
                  ? '-- เลือกศูนย์ก่อน --'
                  : inspectorsLoading
                    ? 'กำลังโหลดผู้ตรวจสอบ...'
                    : '-- เลือกผู้ตรวจสอบ --'}

              </option>

              {inspectors.map((person) => (

                <option
                  key={person.id}
                  value={person.id}
                >
                  {[
                    person.rank,
                    person.name,
                  ].filter(Boolean).join(' ') ||
                    'ไม่ระบุชื่อ'}
                </option>

              ))}

            </select>

          </div>


          {/* ===============================
              ACTIONS
          ================================ */}

          <div className="vss05-tool-block vss05-tool-actions">

            <div className="vss05-tool-label">

              <span>
                การทำงาน
              </span>

            </div>


            <div className="vss05-action-buttons">

              <button
                type="button"
                className="vss05-convert-button"
                disabled={
                  !selectedFile ||
                  !selectedCenterId ||
                  !selectedInspector
                }
                onClick={handleConvert}
              >

                <FileSpreadsheet size={18} />

                แปลงเป็น VSS05

              </button>

              
              <button
                type="button"
                className="vss05-confirm-button"
                disabled={!convertedFile}
                onClick={handleVss05Confirm}
              >
                <CheckCircle2 size={18} />
                ยืนยันความถูกต้อง
              </button>



              <button
                type="button"
                className="vss05-download-button"
                disabled={!convertedFile || !isVss05Confirmed}
                onClick={handleDownload}
              >

                <Download size={18} />

                ดาวน์โหลด VSS05

              </button>

            </div>

          </div>

        </div>


        {/* ===============================
            STATUS
        ================================ */}

        <div className="vss05-status-row">

          <span
            className={
              selectedFile
                ? 'vss05-status-dot ready'
                : 'vss05-status-dot'
            }
          />

          {convertedFile ? (

            <span>
              แปลง VSS05 สำเร็จ
              {' '}
              {convertedFile.rowCount}
              {' '}
              รายการ
              {isVss05Confirmed
                ? 'พร้อมดาวน์โหลด'
                : 'รอการยืนยันความถูกต้อง'}
            </span>

          ) : selectedFile ? (

            <span>
              โหลดไฟล์แล้ว
              พร้อมตั้งค่าก่อนแปลง
            </span>

          ) : (

            <span>
              กรุณาอัปโหลดไฟล์
              alert_export.xlsx
            </span>

          )}

        </div>

      </section>
      )}

      {activeReportTab === 'timeline' && <Vss05VehicleTimeline key={String(profile?.id||'')+'-'+String(profile?.role)+'-'+String(profile?.center_id)} profile={profile}/>}
      {activeReportTab === 'history' && (
        <>
          <section className="vss05-toolbar vss05-history-toolbar">
            <div className="vss05-tool-block">
              <div className="vss05-tool-label"><Building2 size={17}/> ศูนย์ที่แสดงข้อมูล</div>
              {canChooseCenter ? (
                <select className="vss05-select" value={selectedCenterId} disabled={centersLoading}
                  onChange={e=>setSelectedCenterId(e.target.value)}>
                  <option value="">-- เลือกศูนย์ --</option>
                  {centers.filter(c=>[1,2,4,7,8,9,10].includes(Number(c.id))).map(c=><option key={c.id} value={String(c.id)}>{c.name}</option>)}
                </select>
              ) : <div className="vss05-fixed-value">{selectedCenter?.name || profile?.agency || '-'}</div>}
            </div>
            <div className="vss05-history-note">รายงานย้อนหลัง • อ่านอย่างเดียว • ยึดวันที่พบเหตุจริง ไม่ใช่วันที่จัดทำรายงาน</div>
          </section>
          <iframe key={'history-'+selectedCenterId} ref={historyFrameRef}
            className="alert-report-frame" src={`${reportUrl}?mode=history`}
            title="VSS05 รายงานย้อนหลัง — อ่านอย่างเดียว"/>
        </>
      )}


      {/* รายงานจริงยังคง iframe เดิมไว้ ไม่สลับทิ้งเมื่อกดแท็บชั่วคราว */}
      <div style={{ display: activeReportTab === 'official' ? 'block' : 'none' }}>
      {/* =========================================
          PHUKET EYES เดิม
      ========================================== */}

      <iframe
        ref={reportFrameRef}
        className="alert-report-frame"
        src={reportUrl}
        title="VSS05 รายงานการแจ้งเตือน"
      />

      </div>

      {/* โหมดชั่วคราวใช้ไฟล์ HTML ตัวเดิม แต่เปิดด้วย query mode=temp */}
      <div style={{ display: activeReportTab === 'temporary' ? 'block' : 'none' }}>
        <div className="vss05-temp-notice" role="status">
          <strong>แบบฟอร์มชั่วคราวสำหรับ สภ.</strong>
          <span>แก้ไขข้อมูลและคัดลอกรูปเพื่อส่งต่อได้ทันที ไม่มีการบันทึกลงฐานข้อมูลหรือเก็บแบบร่างในเครื่อง รีเฟรชหน้าแล้วข้อมูลจะหาย</span>
        </div>
        <iframe
          className="alert-report-frame"
          ref={tempReportFrameRef}
          src={`${reportUrl}?mode=temp`}
          title="รายงานชั่วคราวสำหรับ สภ. — ไม่บันทึกข้อมูล"
        />
      </div>

    </div>

  )
}


export default AlertReport
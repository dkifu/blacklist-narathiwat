// VSS_REPAIR_SHARE_V11: desktop LINE, JPEG only.
import liff from '@line/liff'
import { buildRepairOrderLink } from '../../lib/repairOrderLink' // VSS_REPAIR_WORKFLOW_V13
import {supabase} from '../../lib/supabase'
import {SHARE_BUCKET,validateSignedUrl,revokeShare,fmtShareDate} from './repairReportShare'

const MAX=50*1024*1024
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const kindsOkay=k=>Array.isArray(k)&&['order','order,technician','order,center','order,technician,center'].includes(k.join(','))
const value=(s,n=80)=>Array.from(String(s??'').trim()||'-').slice(0,n).join('')
const team=code=>code==='takbai'?'ทีมช่างตากใบ':code==='pattani'?'ทีมช่างปัตตานี':'ทีมช่างผู้ดำเนินการ'
const rpc=async(method,params)=>{
 const {data,error}=await supabase.rpc('vss_repair_share_'+method,params)
 if(error)throw error
 return data
}
const getLiffId=()=>{
 const id=import.meta.env.VITE_LIFF_ID
 if(!id||!/^\d+-[A-Za-z0-9_-]+$/.test(id))throw new Error('ไม่พบ LIFF ID ที่ถูกต้อง')
 return id
}
function checkPicker(){
 if(!liff.isApiAvailable('shareTargetPicker'))throw new Error('บัญชี LIFF ยังไม่รองรับ shareTargetPicker')
}
// Text and immutable selected picture identities instead of device-dependent PNG bytes.
// A template revision constant prevents reuse after a visual report redesign.
export async function repairFingerprint({order,kinds,papers,pictureIds}){
 if(!kindsOkay(kinds)||papers.length!==kinds.length||!crypto.subtle)throw new Error('ไม่สามารถตรวจสอบรายงาน')
 const input=JSON.stringify(['repair-v11',String(order.id),kinds,papers.map(p=>p.textContent),pictureIds])
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))
 return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
async function jpegPreview(blob){
 const src=URL.createObjectURL(blob)
 try{
  const image=new Image();image.src=src;await image.decode()
  const longest=Math.max(image.naturalWidth,image.naturalHeight)
  if(!longest)throw new Error('ไม่สามารถอ่านภาพรายงาน')
  const scale=Math.min(1,1024/image.naturalWidth,2048/longest)
  const c=document.createElement('canvas')
  c.width=Math.max(1,Math.round(image.naturalWidth*scale));c.height=Math.max(1,Math.round(image.naturalHeight*scale))
  const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(image,0,0,c.width,c.height)
  for(const q of [.86,.76,.66,.56,.46]){
   const b=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',q))
   if(b?.size&&b.size<=1024*1024&&b.type==='image/jpeg')return b
  }
  throw new Error('สร้างภาพ JPEG สำหรับ LINE ไม่สำเร็จ')
 }finally{URL.revokeObjectURL(src)}
}
async function upload(id,name,blob){
 if(!(blob instanceof Blob)||!blob.size||blob.size>MAX)throw new Error('ไฟล์รายงานใหญ่เกินกำหนด')
 const {error}=await supabase.storage.from(SHARE_BUCKET).upload(id+'/'+name,blob,{contentType:blob.type,cacheControl:name.endsWith('.jpg')?'3600':'0',upsert:false})
 if(error)throw error
}
async function sign(id,name,ttl){
 if(ttl<=0)throw new Error('รายงานหมดอายุ')
 const {data,error}=await supabase.storage.from(SHARE_BUCKET).createSignedUrl(id+'/'+name,ttl)
 if(error)throw error
 return validateSignedUrl(data?.signedUrl,id,name)
}
export async function prepareRepairShareV11(args){
 const {order,kinds,papers,render,onProgress}=args
 const hash=await repairFingerprint(args)
 onProgress?.('กำลังตรวจภาพรายงาน...')
 const r=await rpc('prepare_v11',{p_order_id:order.id,p_page_count:kinds.length,p_content_hash:hash})
 if(!r||!UUID.test(r.id)||typeof r.reused!=='boolean'||r.page_count!==kinds.length)throw new Error('ฐานข้อมูลไม่ยืนยันชุดภาพรายงาน')
 const id=r.id,start=performance.now()
 const ttl=()=>Math.floor((Date.parse(r.expires_at)-Date.parse(r.server_now))/1000-(performance.now()-start)/1000)-15
 const signedPages=async()=>{
  const images=[]
  for(let i=0;i<kinds.length;i++)images.push({url:await sign(id,'page-'+(i+1)+'.jpg',ttl()),kind:kinds[i]})
  return {id,reused:r.reused,expires_at:r.expires_at,images}
 }
 if(r.reused)return signedPages()
 try{
  for(let i=0;i<papers.length;i++){
   onProgress?.('กำลังสร้างภาพ '+(i+1)+'/'+papers.length)
   const full=await render(papers[i])
   if(full.type!=='image/png'||!full.size||full.size>MAX)throw new Error('ไฟล์ภาพรายงานไม่ถูกต้อง')
   await upload(id,'page-'+(i+1)+'.jpg',await jpegPreview(full))
  }
  if(await repairFingerprint(args)!==hash)throw new Error('รายงานเปลี่ยนระหว่างจัดเตรียม กรุณาเปิดพรีวิวใหม่')
  if(await rpc('finish_v11',{p_id:id})!==true)throw new Error('ฐานข้อมูลไม่ยืนยันชุดภาพ')
 }catch(e){
  try{await revokeShare(id)}catch{}
  throw e
 }
 // A ready revision remains reusable if sign/picker fails.
 return signedPages()
}

// VSS_REPAIR_SHARE_LAYOUT_V12: presentation only; V11 transport and image cache unchanged.
function shortSummary(v,limit=140){
 const chars=Array.from(String(v??'').replace(/\s+/g,' ').trim())
 return chars.length>limit?chars.slice(0,limit-1).join('')+'…':chars.join('')||'-'
}
function summaryCount(v){
 return v==null||v===''||!Number.isFinite(Number(v))||Number(v)<0?null:Number(v)
}
function equipmentSummary(order,kind){
 const items=Array.isArray(order.equipment_items)?order.equipment_items:[]
 const counts=items.map(item=>({
  name:shortSummary(item?.name,45),
  count:summaryCount(kind==='failed'?(item?.failed_count??item?.damaged_count??item?.quantity):item?.reset_count)
 }))
 const positive=counts.filter(x=>x.count>0)
 if(!positive.length)return counts.some(x=>x.count!==null)?'ไม่มีรายการ':'ไม่ระบุ'
 return shortSummary(positive.map(x=>x.name+' × '+x.count).join(' · '),175)
}
function repairDoneTime(raw){
 if(!raw)return 'ยังไม่ระบุ'
 const date=new Date(raw)
 if(Number.isNaN(date.getTime()))return 'ยังไม่ระบุ'
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{
  timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
 }).formatToParts(date).map(x=>[x.type,x.value]))
 return parts.day+'/'+parts.month+'/'+(Number(parts.year)+543)+' เวลา '+parts.hour+':'+parts.minute+' น.'
}
export function buildRepairFlexV11(order,snapshot){
 const tx=(v,extra={})=>({type:'text',text:String(v),wrap:true,...extra})
 const ticket=value(order.ticket_no,50),center=value(order.center_name_snapshot,50)
 const label=team(order.team_code)
 const statuses={draft:'ฉบับร่าง',submitted:'แจ้งซ่อมแล้ว',accepted:'รับงานแล้ว',in_progress:'กำลังดำเนินการ',completed:'ซ่อมเสร็จ',closed:'ปิดงานแล้ว',cancelled:'ยกเลิก'}
 const status=statuses[order.status]||'ไม่ระบุสถานะ'
 const finished=['closed','completed'].includes(order.status)
 const statusColor=finished?'#087443':order.status==='cancelled'?'#B91C1C':'#9A580B'
 const statusBg=finished?'#E4F6EC':order.status==='cancelled'?'#FEECEC':'#FFF4DF'
 const count=v=>summaryCount(v)??'–'
 const unresolved=summaryCount(order.repair_unusable_count)
 const reason=shortSummary(order.repair_unusable_reason,120)
 const row=(k,v,color='#172C45')=>({type:'box',layout:'horizontal',spacing:'sm',contents:[
  tx(k,{size:'xs',color:'#64748B',flex:4}),tx(v,{size:'sm',color,flex:7})
 ]})
 const body=[
  {type:'box',layout:'vertical',backgroundColor:statusBg,cornerRadius:'6px',paddingAll:'9px',contents:[
   tx(status,{size:'lg',color:statusColor,weight:'bold',align:'center'})
  ]},
  tx('สรุปผลการซ่อม',{size:'sm',weight:'bold',color:'#172C45',margin:'md'}),
  row('ปัญหาที่พบ',shortSummary(order.repair_problem_found||order.repair_cause)),
  row('อุปกรณ์เสีย',equipmentSummary(order,'failed')),
  row('ค้าง / Reset',equipmentSummary(order,'reset')),
  row('การแก้ไข',shortSummary(order.repair_fix_method||order.repair_result,120)),
  {type:'box',layout:'horizontal',spacing:'xs',backgroundColor:'#F1F5F9',cornerRadius:'5px',paddingAll:'6px',contents:[
   tx('ดับ '+count(order.repair_down_count),{size:'xs',weight:'bold',color:'#475569',align:'center',flex:1}),
   tx('ใช้ได้ '+count(order.repair_usable_count),{size:'xs',weight:'bold',color:'#087443',align:'center',flex:1}),
   tx('ค้างซ่อม '+count(order.repair_unusable_count),{size:'xs',weight:'bold',color:unresolved===0?'#087443':'#B45309',align:'center',flex:1})
  ]},
  ...(unresolved!==0&&reason!=='-'?[row('สาเหตุที่ค้าง',reason,'#B45309')]:[]),
  row('ซ่อมเสร็จ',repairDoneTime(order.repair_completed_at),finished?'#087443':'#475569'),
  {type:'separator',margin:'md'},tx('เอกสารแจ้งซ่อม '+snapshot.images.length+' หน้า',{size:'sm',weight:'bold',margin:'md'})
 ]
 // One row at all page counts; A4 proportions and white background keep the complete page.
 body.push({type:'box',layout:'horizontal',spacing:'xs',margin:'sm',contents:snapshot.images.map(p=>({
  type:'image',url:p.url,size:'full',aspectRatio:'210:297',aspectMode:'fit',backgroundColor:'#FFFFFF',flex:1,
  action:{type:'uri',label:'ดูภาพใหญ่',uri:p.url}
 }))})
 body.push(tx('แตะภาพเพื่อดูภาพใหญ่ · เปิดดูได้ถึง '+fmtShareDate(snapshot.expires_at),{size:'xxs',color:'#64748B',margin:'md'}))
 return {type:'flex',altText:status+' · ใบแจ้งซ่อม '+ticket+' · '+center,contents:{type:'bubble',size:'mega',
  header:{type:'box',layout:'horizontal',backgroundColor:'#172C45',paddingAll:'16px',spacing:'md',contents:[
   {type:'box',layout:'vertical',flex:6,spacing:'xs',contents:[tx(label,{color:'#A5C9EE',size:'xs'}),tx('ใบแจ้งซ่อม CCTV',{color:'#FFFFFF',weight:'bold',size:'sm'})]},
   {type:'box',layout:'vertical',flex:4,spacing:'xs',contents:[tx(ticket,{size:'xs',color:'#FFFFFF',align:'end',weight:'bold'}),tx(center,{size:'xs',color:'#FFFFFF',align:'end',weight:'bold'})]}
  ]},body:{type:'box',layout:'vertical',spacing:'sm',contents:body},
  footer:{type:'box',layout:'vertical',spacing:'sm',contents:[
   {type:'button',style:'primary',color:'#235D9B',height:'sm',action:{type:'uri',label:'เปิดใบงานในระบบ',uri:buildRepairOrderLink(order.id)}},
   tx('เข้าสู่ระบบตามสิทธิ์ของบัญชี',{size:'xxs',color:'#64748B',align:'center'})
  ]}
 }}
}

export async function shareRepairDesktopV11(args){
 // Follow the existing case share flow, including per-click LIFF init.
 await liff.init({liffId:getLiffId()})
 if(!liff.isLoggedIn()){liff.login({redirectUri:window.location.href});return 'login'}
 checkPicker()
 const snapshot=await prepareRepairShareV11(args)
 args.onProgress?.('กำลังเปิด LINE...')
 const outcome=await liff.shareTargetPicker([buildRepairFlexV11(args.order,snapshot)],{isMultiple:true})
 return outcome?.status==='success'?'accepted':'not-confirmed'
}
// VSS_REPAIR_MOBILE_V14: the LIFF entry initialized the SDK; reuse V11 JPEG preparation and Flex.
export async function shareRepairMobileV14(args){
 if(!liff.isInClient()||!liff.isLoggedIn())throw new Error('กรุณาเปิดใบงานในแอป LINE ด้วยปุ่มแชร์ LINE มือถือ')
 checkPicker()
 const snapshot=await prepareRepairShareV11(args)
 args.onProgress?.('กำลังเปิด LINE...')
 const outcome=await liff.shareTargetPicker([buildRepairFlexV11(args.order,snapshot)],{isMultiple:true})
 return outcome?.status==='success'?'accepted':'not-confirmed'
}


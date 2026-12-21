// VSS_REPAIR_SHARE_V10: one cached revision per repair; same Flex in both clients.
import liff from '@line/liff'
import {supabase} from '../../lib/supabase'
import {SHARE_BUCKET,validateSignedUrl,revokeShare,fmtShareDate,pageLabel,downloadUrl} from './repairReportShare'

const MAX=50*1024*1024
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const kindsOkay=k=>Array.isArray(k)&&['order','order,technician','order,center','order,technician,center'].includes(k.join(','))
const value=(s,n=80)=>Array.from(String(s??'').trim()||'-').slice(0,n).join('')
const team=code=>code==='takbai'?'ทีมช่างตากใบ':code==='pattani'?'ทีมช่างปัตตานี':'ทีมช่างผู้ดำเนินการ'
const filename=(ticket,suffix)=>'CCTV-Repair-'+String(ticket||'CCTV').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,80)+'-'+suffix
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
let initPromise
export function initRepairLiff(){
 if(!initPromise)initPromise=liff.init({liffId:getLiffId()}).catch(e=>{initPromise=null;throw e})
 return initPromise
}
export const isRepairLiffClient=()=>liff.isInClient()&&liff.isLoggedIn()
function checkPicker(){
 if(!liff.isApiAvailable('shareTargetPicker'))throw new Error('บัญชี LIFF ยังไม่รองรับ shareTargetPicker')
}
// Text and immutable selected picture identities instead of device-dependent PNG bytes.
// A template revision constant prevents reuse after a visual report redesign.
export async function repairFingerprint({order,kinds,papers,pictureIds}){
 if(!kindsOkay(kinds)||papers.length!==kinds.length||!crypto.subtle)throw new Error('ไม่สามารถตรวจสอบรายงาน')
 const input=JSON.stringify(['repair-v10',String(order.id),kinds,papers.map(p=>p.textContent),pictureIds])
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))
 return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
async function jpegPreview(blob){
 const src=URL.createObjectURL(blob)
 try{
  const image=new Image();image.src=src;await image.decode()
  const longest=Math.max(image.naturalWidth,image.naturalHeight)
  if(!longest)throw new Error('ไม่สามารถอ่านภาพรายงาน')
  const scale=Math.min(1,1024/longest)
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
function checkedManifest(m,id){
 if(!UUID.test(id)||m?.version!==2||m.id!==id||!Array.isArray(m.pages)||!kindsOkay(m.pages.map(p=>p.kind))||
  !Number.isFinite(Date.parse(m.expires_at))||Date.parse(m.expires_at)<=Date.now())throw new Error('รายงานไม่ถูกต้องหรือหมดอายุ')
 const pages=m.pages.map((p,i)=>{
  if(p.number!==i+1)throw new Error('ลำดับหน้าไม่ถูกต้อง')
  return {number:p.number,kind:p.kind,url:validateSignedUrl(p.url,id,'page-'+p.number+'.jpg')}
 })
 return {version:2,id,ticket:value(m.ticket),team:value(m.team),center:value(m.center),expires_at:m.expires_at,pages,
  pdf:validateSignedUrl(m.pdf,id,'report.pdf'),zip:validateSignedUrl(m.zip,id,'report.zip')}
}
async function makeManifest(order,kinds,id,expires_at,ttl){
 const pages=[]
 for(let i=0;i<kinds.length;i++)pages.push({number:i+1,kind:kinds[i],url:await sign(id,'page-'+(i+1)+'.jpg',ttl())})
 return checkedManifest({version:2,id,ticket:order.ticket_no,team:team(order.team_code),center:order.center_name_snapshot,expires_at,pages,
  pdf:await sign(id,'report.pdf',ttl()),zip:await sign(id,'report.zip',ttl())},id)
}

export async function prepareRepairShareV10(args){
 const {order,kinds,papers,render,onProgress}=args
 const hash=await repairFingerprint(args)
 onProgress?.('กำลังตรวจชุดรายงาน...')
 const r=await rpc('prepare_v10',{p_order_id:order.id,p_page_count:kinds.length,p_content_hash:hash})
 if(!r||!UUID.test(r.id)||typeof r.reused!=='boolean'||r.page_count!==kinds.length)throw new Error('ฐานข้อมูลไม่ยืนยันชุดรายงาน')
 const id=r.id,start=performance.now()
 const ttl=()=>Math.floor((Date.parse(r.expires_at)-Date.parse(r.server_now))/1000-(performance.now()-start)/1000)-15
 if(r.reused){
  // Re-sign the same files; expiry remains the original revision expiry.
  return {id,reused:true,manifest:await makeManifest(order,kinds,id,r.expires_at,ttl),ttl}
 }
 try{
  const [{jsPDF},{default:JSZip}]=await Promise.all([import('jspdf'),import('jszip')])
  const pdf=new jsPDF({orientation:'portrait',unit:'mm',format:'a4',compress:true}),zip=new JSZip()
  for(let i=0;i<papers.length;i++){
   onProgress?.('กำลังสร้างภาพ '+(i+1)+'/'+papers.length)
   const full=await render(papers[i])
   if(full.type!=='image/png'||!full.size||full.size>MAX)throw new Error('ไฟล์ภาพรายงานไม่ถูกต้อง')
   if(i)pdf.addPage('a4','portrait')
   pdf.addImage(new Uint8Array(await full.arrayBuffer()),'PNG',0,0,210,297,undefined,'FAST')
   zip.file(filename(order.ticket_no,'page-'+(i+1)+'.png'),full)
   await upload(id,'page-'+(i+1)+'.jpg',await jpegPreview(full))
  }
  if(await repairFingerprint(args)!==hash)throw new Error('รายงานเปลี่ยนระหว่างจัดเตรียม กรุณาเปิดพรีวิวใหม่')
  onProgress?.('กำลังบันทึก PDF / ZIP...')
  await upload(id,'report.pdf',pdf.output('blob'))
  await upload(id,'report.zip',await zip.generateAsync({type:'blob',compression:'STORE',mimeType:'application/zip'}))
  const manifest=await makeManifest(order,kinds,id,r.expires_at,ttl)
  await upload(id,'manifest.json',new Blob([JSON.stringify(manifest)],{type:'application/json'}))
  if(await rpc('finish_v10',{p_id:id})!==true)throw new Error('ฐานข้อมูลไม่ยืนยันรายงาน')
  return {id,reused:false,manifest,ttl}
 }catch(e){
  try{await revokeShare(id)}catch{}
  throw e
 }
}
const uri=(label,url)=>{
 if(typeof url!=='string'||url.length>1000||new URL(url).protocol!=='https:')throw new Error('LINE URL ไม่ถูกต้อง')
 return {type:'uri',label,uri:url}
}
export function buildRepairFlexV10(m){
 const tx=(v,extra={})=>({type:'text',text:String(v),wrap:true,...extra})
 const body=[tx(m.ticket,{weight:'bold',size:'lg',color:'#172C45'}),tx(m.center,{size:'sm',color:'#475569'}),{type:'separator'}]
 // Match the proven case layout: at most two images in each row, JPEG URLs, URI actions.
 for(let i=0;i<m.pages.length;i+=2){
  const row=m.pages.slice(i,i+2)
  body.push({type:'box',layout:'horizontal',spacing:'sm',margin:'sm',contents:row.map(p=>({
   type:'image',url:p.url,size:'full',aspectRatio:'2:3',aspectMode:'fit',backgroundColor:'#E5E7EB',flex:1,action:uri('ดูภาพใหญ่',p.url)
  }))})
  body.push({type:'box',layout:'horizontal',spacing:'sm',contents:row.map(p=>tx('หน้า '+p.number+' · '+pageLabel(p.kind),
    {size:'xs',weight:'bold',align:'center',color:'#172C45',flex:1}))})
 }
 body.push(tx('แตะภาพเพื่อดูภาพใหญ่',{size:'xs',color:'#64748B',align:'center'}),tx('เปิดดูได้ถึง '+fmtShareDate(m.expires_at),{size:'xxs',color:'#64748B',align:'center'}))
 const button=(label,url,color)=>({type:'button',style:'primary',color,height:'sm',action:uri(label,url)})
 return {type:'flex',altText:'ใบแจ้งซ่อม '+m.ticket+' · '+m.team,contents:{type:'bubble',size:'mega',
  header:{type:'box',layout:'vertical',backgroundColor:'#172C45',paddingAll:'16px',spacing:'xs',contents:[tx(m.team,{color:'#FFFFFF',weight:'bold',size:'lg'}),tx('รายงานผลการซ่อม CCTV',{color:'#A5C9EE',size:'sm'})]},
  body:{type:'box',layout:'vertical',spacing:'sm',contents:body},
  footer:{type:'box',layout:'vertical',spacing:'sm',contents:[
    button('ดาวน์โหลด PDF',downloadUrl(m.pdf,filename(m.ticket,'report.pdf')),'#168B55'),
    button('ดาวน์โหลด ZIP',downloadUrl(m.zip,filename(m.ticket,'images.zip')),'#2563EB')
  ]}
 }}
}

export async function sendRepairFlexV10(m){
 checkPicker()
 // Anonymous fetch verifies the exact optimized image the recipient will receive.
 for(const page of m.pages){
  const response=await fetch(page.url,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'})
  if(!response.ok)throw new Error('LINE เปิดภาพหน้า '+page.number+' ไม่ได้ (HTTP '+response.status+')')
  const blob=await response.blob()
  if(blob.type!=='image/jpeg'||!blob.size||blob.size>1024*1024)throw new Error('ไฟล์ JPEG หน้า '+page.number+' ไม่ถูกต้อง')
 }
 const result=await liff.shareTargetPicker([buildRepairFlexV10(m)],{isMultiple:true})
 return result?.status==='success'?'accepted':'not-confirmed'
}
export async function shareRepairDesktopV10(args){
 await initRepairLiff()
 if(!liff.isLoggedIn()){liff.login({redirectUri:window.location.href});return 'login'}
 checkPicker()
 const snapshot=await prepareRepairShareV10(args)
 args.onProgress?.('กำลังเปิด LINE...')
 return sendRepairFlexV10(snapshot.manifest)
}

// Only a five-minute, snapshot-scoped signed manifest is handed to the LIFF browser.
// No session JWT, VSS credentials, or long-lived signed URLs are passed in LIFF URL.
export async function prepareRepairMobileV10(args){
 const snapshot=await prepareRepairShareV10(args)
 const manifestUrl=await sign(snapshot.id,'manifest.json',Math.min(300,snapshot.ttl()))
 const u=new URL('https://liff.line.me/'+getLiffId()+'/')
 u.searchParams.set('repairLineHandoff',manifestUrl)
 return {url:u.href,deadline:Date.now()+270000}
}
export function getRepairHandoff(search=window.location.search){
 const p=new URLSearchParams(search)
 const direct=p.get('repairLineHandoff')
 if(direct)return direct
 const state=p.get('liff.state')
 if(!state)return ''
 try{return new URL(state,'https://placeholder.invalid').searchParams.get('repairLineHandoff')||''}catch{return ''}
}
export async function readRepairHandoff(url,signal){
 const u=new URL(url)
 const match=u.pathname.match(/\/([0-9a-f-]{36})\/manifest\.json$/i)
 if(!match)throw new Error('ข้อมูลแชร์ไม่ถูกต้อง')
 const id=match[1]
 const verified=validateSignedUrl(url,id,'manifest.json')
 const r=await fetch(verified,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal})
 if(!r.ok)throw new Error('หมดเวลาส่งรายงาน กรุณากลับไปกดแชร์ใหม่')
 const raw=await r.text()
 if(raw.length>65536)throw new Error('ข้อมูลแชร์ไม่ถูกต้อง')
 return checkedManifest(JSON.parse(raw),id)
}

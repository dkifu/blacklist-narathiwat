// VSS_REPAIR_SHARE_V7
import {supabase} from '../../lib/supabase'
import liff from '@line/liff' // VSS_REPAIR_SHARE_V8
export const SHARE_BUCKET='vss-repair-report-shares'
const LIMIT=50*1024*1024
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const teamName=code=>code==='takbai'?'ทีมช่างตากใบ':code==='pattani'?'ทีมช่างปัตตานี':'ทีมช่างผู้ดำเนินการ'
const labels={order:'ใบแจ้งซ่อม',technician:'ภาพจากช่าง',center:'ภาพจาก สภ.'}
export const pageLabel=k=>labels[k]||'ภาพรายงาน'
export const fmtShareDate=v=>new Intl.DateTimeFormat('th-TH-u-ca-buddhist',{timeZone:'Asia/Bangkok',dateStyle:'medium',timeStyle:'short'}).format(new Date(v))
const safeTicket=v=>String(v||'CCTV').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,80)||'CCTV'
const txt=(v,max=80)=>Array.from(String(v||'-')).slice(0,max).join('')
const rpc=async(name,args={})=>{
  const {data,error}=await supabase.rpc('vss_repair_share_'+name,args)
  if(error)throw error
  return data
}
const validKinds=ks=>Array.isArray(ks)&&ks.length>=1&&ks.length<=3&&ks[0]==='order'&&
  new Set(ks).size===ks.length&&ks.every((k,i)=>Object.hasOwn(labels,k)&&(i===0||k!=='order'))&&
  !(ks.includes('center')&&ks.includes('technician')&&ks.indexOf('center')<ks.indexOf('technician'))
export function validateSignedUrl(raw,id,name){
  if(!UUID.test(id)||typeof raw!=='string'||raw.length>2000)throw new Error('ลิงก์ไม่ถูกต้อง')
  const u=new URL(raw),base=new URL(import.meta.env.VITE_SUPABASE_URL)
  const prefix=base.pathname.replace(/\/$/,'')+'/storage/v1/object/sign/'+SHARE_BUCKET+'/'
  if(u.protocol!=='https:'||u.origin!==base.origin||u.username||u.password||u.hash||
      u.pathname!==prefix+id+'/'+name||!u.searchParams.get('token'))
    throw new Error('ลิงก์ไฟล์ไม่ตรงกับระบบ VSS')
  return u.toString()
}
const manifestId=raw=>{
  const u=new URL(raw)
  const m=u.pathname.match(/\/([0-9a-f-]{36})\/manifest\.json$/i)
  if(!m)throw new Error('ลิงก์รายงานไม่ถูกต้อง')
  validateSignedUrl(raw,m[1],'manifest.json');return m[1]
}
export function validateManifest(m,id){
  if(!m||m.version!==1||m.id!==id||!UUID.test(id)||!Array.isArray(m.pages)||
    !validKinds(m.pages.map(p=>p.kind))||!Number.isFinite(Date.parse(m.expires_at))||Date.parse(m.expires_at)<=Date.now())
    throw new Error('ลิงก์รายงานหมดอายุหรือข้อมูลไม่ถูกต้อง')
  const pages=m.pages.map((p,i)=>{
    if(p.number!==i+1)throw new Error('ลำดับหน้าไม่ถูกต้อง')
    return {number:i+1,kind:p.kind,url:validateSignedUrl(p.url,id,'page-'+(i+1)+'.png')}
  })
  return {version:1,id,ticket:txt(m.ticket,80),center:txt(m.center,80),team:txt(m.team,80),expires_at:m.expires_at,pages,
    pdf:validateSignedUrl(m.pdf,id,'report.pdf'),zip:validateSignedUrl(m.zip,id,'report.zip')}
}
export async function readShareManifest(url,signal){
  const id=manifestId(url)
  const res=await fetch(url,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal})
  if(!res.ok)throw new Error('ไม่สามารถเปิดรายงานได้ ลิงก์อาจหมดอายุหรือถูกยกเลิกแล้ว')
  const text=await res.text()
  if(text.length>65536)throw new Error('ข้อมูลรายงานไม่ถูกต้อง')
  return validateManifest(JSON.parse(text),id)
}
const viewerBase=()=>new URL(import.meta.env.BASE_URL||'./',window.location.href)
export function viewerLink(manifestUrl,page=0){
  manifestId(manifestUrl)
  const u=viewerBase();u.search='?repairShare=1';u.hash=new URLSearchParams({manifest:manifestUrl,...(page?{page:String(page)}:{})}).toString()
  if(u.protocol!=='https:'||u.href.length>1000)throw new Error('URL หน้าเปิดรายงานต้องเป็น HTTPS และไม่เกิน 1000 ตัวอักษร')
  return u.href
}
export function getViewerInput(){
  const h=new URLSearchParams(window.location.hash.slice(1))
  const manifest=h.get('manifest')||''
  const page=Number(h.get('page')||0)
  return {manifest,page:Number.isInteger(page)&&page>=1&&page<=3?page:0}
}
export function downloadUrl(url,filename){
  const u=new URL(url);u.searchParams.set('download',filename);return u.href
}
const fileName=(ticket,suffix)=>'CCTV-Repair-'+safeTicket(ticket)+'-'+suffix
export async function signedFile(id,name,ttl){
  const {data,error}=await supabase.storage.from(SHARE_BUCKET).createSignedUrl(id+'/'+name,ttl)
  if(error)throw error
  return validateSignedUrl(data?.signedUrl,id,name)
}
export async function revokeShare(id){
  const paths=await rpc('revoke',{p_id:id})
  if(!Array.isArray(paths))throw new Error('ฐานข้อมูลไม่ยืนยันรายการไฟล์')
  let removalError
  if(paths.length){
    try{const {error}=await supabase.storage.from(SHARE_BUCKET).remove(paths);removalError=error}
    catch(e){removalError=e}
  }
  try{
    if(await rpc('revoke_done',{p_id:id})!==true)throw new Error('การลบยังไม่เสร็จ')
  }catch(e){throw new Error('ยังลบไฟล์ไม่ครบ กรุณาลองใหม่: '+(removalError?.message||e.message))}
}
export async function listRepairShares(orderId){
  const {data,error}=await supabase.from('vss_repair_report_shares').select('id,order_id,created_at,expires_at,status,page_count,created_by')
   .eq('order_id',orderId).order('created_at',{ascending:false}).limit(40)
  if(error)throw error
  return data||[]
}
const upload=async(id,name,blob)=>{
  if(!(blob instanceof Blob)||!blob.size||blob.size>LIMIT)throw new Error('ไฟล์ '+name+' ต้องไม่เกิน 50 MB')
  const {error}=await supabase.storage.from(SHARE_BUCKET).upload(id+'/'+name,blob,{contentType:blob.type,cacheControl:'0',upsert:false})
  if(error)throw error
}
// Keep Flex images within LINE's 1024 x 1024 limit; PDF/ZIP keep original A4 render.
async function repairLinePreview(blob){
  const url=URL.createObjectURL(blob)
  try{
    const image=new Image()
    image.src=url
    await image.decode()
    if(!image.naturalWidth||!image.naturalHeight)throw new Error('ไม่สามารถอ่านภาพรายงาน')
    const canvas=document.createElement('canvas')
    const scale=Math.min(1,1024/Math.max(image.naturalWidth,image.naturalHeight))
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale))
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale))
    const ctx=canvas.getContext('2d')
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(image,0,0,canvas.width,canvas.height)
    const output=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
    if(!output?.size||output.size>10*1024*1024)throw new Error('ภาพสำหรับ LINE มีขนาดเกินกำหนด')
    return output
  }finally{URL.revokeObjectURL(url)}
}

export async function createRepairSnapshot({order,kinds,papers,render,onProgress,forLine=false}){
  if(!validKinds(kinds)||papers.length!==kinds.length)throw new Error('จำนวนหน้ารายงานไม่ถูกต้อง')
  const pages=[]
  for(let i=0;i<papers.length;i++){
    onProgress?.('กำลังสร้างภาพหน้า '+(i+1)+'/'+papers.length)
    const blob=await render(papers[i])
    if(blob.type!=='image/png'||blob.size>LIMIT)throw new Error('ขนาดหรือชนิดไฟล์ภาพไม่รองรับ')
    pages.push(blob)
  }
  onProgress?.('กำลังสร้าง PDF และ ZIP')
  const [{jsPDF},{default:JSZip}]=await Promise.all([import('jspdf'),import('jszip')])
  const pdf=new jsPDF({orientation:'portrait',unit:'mm',format:'a4',compress:true}),zip=new JSZip()
  for(let i=0;i<pages.length;i++){
    if(i)pdf.addPage('a4','portrait')
    const bytes=new Uint8Array(await pages[i].arrayBuffer())
    pdf.addImage(bytes,'PNG',0,0,210,297,undefined,'FAST')
    zip.file(fileName(order.ticket_no,'page-'+(i+1)+'.png'),pages[i])
  }
  const pdfBlob=pdf.output('blob'),zipBlob=await zip.generateAsync({type:'blob',compression:'STORE',mimeType:'application/zip'})
  if(pdfBlob.size>LIMIT||zipBlob.size>LIMIT)throw new Error('PDF หรือ ZIP เกิน 50 MB กรุณาลดขนาดภาพ')
  const r=await rpc('begin',{p_order_id:order.id,p_page_count:pages.length})
  if(!r||!UUID.test(r.id))throw new Error('ฐานข้อมูลไม่ได้สร้างชุดรายงาน')
  const id=r.id,start=performance.now()
  // Conservative TTL using server clock rather than the phone clock.
  const ttl=()=>Math.max(1,Math.floor((Date.parse(r.expires_at)-Date.parse(r.server_now))/1000-(performance.now()-start)/1000)-15)
  try{
    for(let i=0;i<pages.length;i++){
      onProgress?.('กำลังบันทึกภาพหน้า '+(i+1)+'/'+pages.length)
      await upload(id,'page-'+(i+1)+'.png',forLine?await repairLinePreview(pages[i]):pages[i])
    }
    onProgress?.('กำลังบันทึก PDF และ ZIP')
    await upload(id,'report.pdf',pdfBlob);await upload(id,'report.zip',zipBlob)
    const manifest={version:1,id,ticket:txt(order.ticket_no),center:txt(order.center_name_snapshot),team:teamName(order.team_code),expires_at:r.expires_at,
      pages:[],pdf:'',zip:''}
    for(let i=0;i<pages.length;i++)manifest.pages.push({number:i+1,kind:kinds[i],url:await signedFile(id,'page-'+(i+1)+'.png',ttl())})
    manifest.pdf=await signedFile(id,'report.pdf',ttl());manifest.zip=await signedFile(id,'report.zip',ttl())
    // JSON manifest itself contains only time-limited URLs; it is stored in the same private snapshot bucket.
    await upload(id,'manifest.json',new Blob([JSON.stringify(manifest)],{type:'application/json'}))
    // V8: no recipient-facing manifest URL; old V7 viewer remains compatible.
    const manifestUrl=forLine?null:await signedFile(id,'manifest.json',ttl())
    const link=forLine?null:viewerLink(manifestUrl)
    if(await rpc('finish',{p_id:id})!==true)throw new Error('ฐานข้อมูลไม่ยืนยันชุดรายงาน')
    return {id,manifest:validateManifest(manifest,id),manifestUrl,link}
  }catch(e){
    let cleanupError
    try{await revokeShare(id)}catch(err){cleanupError=err}
    if(cleanupError)throw new Error((e.message||String(e))+' · ระบบจะล้างไฟล์ค้างอัตโนมัติ')
    throw e
  }
}
export async function openExistingShare(row){
  if(row.status!=='ready'||Date.parse(row.expires_at)<=Date.now())throw new Error('ลิงก์หมดอายุหรือถูกยกเลิก')
  const ttl=Number(await rpc('remaining',{p_id:row.id}))
  if(!Number.isFinite(ttl)||ttl<=0)throw new Error('ลิงก์กำลังหมดอายุ')
  const manifestUrl=await signedFile(row.id,'manifest.json',ttl)
  return {id:row.id,manifestUrl,manifest:await readShareManifest(manifestUrl),link:viewerLink(manifestUrl)}
}
const uri=(label,url)=>{
  if(new URL(url).protocol!=='https:'||url.length>1000)throw new Error('LINE URL ไม่ถูกต้องหรือยาวเกิน 1000 ตัวอักษร')
  return {type:'uri',label,uri:url}
}
export function buildRepairFlex(s){
  const m=s.manifest
  const tx=(text,extra={})=>({type:'text',text:String(text),wrap:true,...extra})
  const cards=m.pages.map(p=>({
    type:'box',layout:'vertical',flex:1,spacing:'xs',contents:[
      {type:'image',url:p.url,size:'full',aspectRatio:'70:99',aspectMode:'fit',backgroundColor:'#F1F5F9',
        action:uri('ดูภาพหน้า '+p.number,p.url)},
      tx('หน้า '+p.number,{size:'xs',align:'center',weight:'bold',color:'#172C45'}),
      tx(pageLabel(p.kind),{size:'xxs',align:'center',color:'#526479'})
    ]
  }))
  const button=(label,url,color)=>({type:'button',style:'primary',height:'sm',color,action:uri(label,url)})
  return {type:'flex',altText:'ใบแจ้งซ่อม '+m.ticket+' · '+m.team+' · '+m.pages.length+' หน้า',contents:{
    type:'bubble',size:'mega',
    header:{type:'box',layout:'vertical',backgroundColor:'#172C45',paddingAll:'16px',spacing:'xs',contents:[
      tx(m.team,{weight:'bold',size:'lg',color:'#FFFFFF'}),
      tx('รายงานผลการซ่อม CCTV',{size:'sm',weight:'bold',color:'#A5C9EE'}),
      tx(m.ticket+' · '+m.center,{size:'xs',color:'#FFFFFF'})
    ]},
    body:{type:'box',layout:'vertical',spacing:'md',contents:[
      {type:'box',layout:'horizontal',spacing:'sm',contents:cards},
      tx('แตะภาพเพื่อดูขนาดใหญ่',{size:'xs',align:'center',color:'#64748B'}),
      tx('เปิดดูได้ถึง '+fmtShareDate(m.expires_at),{size:'xxs',align:'center',color:'#64748B'})
    ]},
    footer:{type:'box',layout:'vertical',spacing:'sm',contents:[
      button('ดาวน์โหลด PDF',downloadUrl(m.pdf,fileName(m.ticket,'report.pdf')),'#168B55'),
      button('ดาวน์โหลด ZIP',downloadUrl(m.zip,fileName(m.ticket,'images.zip')),'#2563EB')
    ]}
  }}
}

// Same LIFF flow as CctvRequestLineShare.jsx: init/login/check, then render
// and upload automatically, then recipient picker, all from the one button.
export async function shareRepairReportLine({order,kinds,papers,render,onProgress}){
  let snapshot=null,pickerStarted=false
  try{
    const liffId=import.meta.env.VITE_LIFF_ID
    if(!liffId)throw new Error('ไม่พบ VITE_LIFF_ID')
    await liff.init({liffId})
    if(!liff.isLoggedIn()){
      liff.login({redirectUri:window.location.href})
      return 'login'
    }
    if(!liff.isApiAvailable('shareTargetPicker'))throw new Error('บัญชี LIFF ยังไม่รองรับ shareTargetPicker')
    snapshot=await createRepairSnapshot({order,kinds,papers,render,onProgress,forLine:true})
    const flex=buildRepairFlex(snapshot)
    onProgress?.('กำลังเปิด LINE...')
    pickerStarted=true
    const outcome=await liff.shareTargetPicker([flex],{isMultiple:true})
    return outcome?.status==='success'?'success':'not-confirmed'
  }catch(e){
    if(snapshot&&!pickerStarted){try{await revokeShare(snapshot.id)}catch{}}
    // Never delete if picker may have delivered the card.
    throw e
  }
}

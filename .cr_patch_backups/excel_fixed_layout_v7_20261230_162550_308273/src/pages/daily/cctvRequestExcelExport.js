// CCTV_REQUEST_EXCEL_FULL_WIDTH_V6
// CCTV_REQUEST_EXCEL_ROW_HEIGHT_V5
// CCTV_REQUEST_EXCEL_12_PER_PAGE_V4
// CCTV_REQUEST_EXCEL_LAYOUT_V3
// CCTV_REQUEST_EXCEL_LAYOUT_V2
// CCTV_REQUEST_EXPORT_LOCATION_V1
const MONTHS=['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม']
const EVENT={1:'เหตุการณ์ความไม่สงบ',2:'อุบัติเหตุ',3:'อาชญากรรม',4:'LPR/AI'}
const STATION={1:'สภ.เมืองนราธิวาส'}
const str=v=>String(v??'')
const dateTH=v=>{
  const m=str(v).match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? m[3]+'/'+m[2]+'/'+(Number(m[1])+543) : str(v)
}
const timeTH=v=>str(v).slice(0,5).replace(':','.')
const dateTime=(date,time)=>[dateTH(date),timeTH(time)?'เวลา '+timeTH(time)+' น.':''].filter(Boolean).join(' ')
export const effectiveLocation=c=>c.event_location??c.camera_name??''
export const submittedForExcel=items=>items.filter(c=>c.status==='submitted')
const caseNumber=c=>str(c.case_reference||(c.case_number!=null?'CR-'+str(c.case_number).padStart(6,'0'):''))
const numericPart=(c,k)=>{try{return BigInt(caseNumber(c).split('/')[k]||0)}catch{return 0n}}
const compareRef=(a,b)=>str(a.record_date).slice(0,7).localeCompare(str(b.record_date).slice(0,7))||
  (numericPart(a,0)<numericPart(b,0)?-1:numericPart(a,0)>numericPart(b,0)?1:0)||
  (numericPart(a,1)<numericPart(b,1)?-1:numericPart(a,1)>numericPart(b,1)?1:0)||
  str(a.record_date).localeCompare(str(b.record_date))||str(a.id).localeCompare(str(b.id))
const periodLabel=f=>{
  if(f.linkId)return 'เฉพาะใบคำร้องที่เลือก'
  if(f.mode==='month'){const [y,m]=str(f.month).split('-').map(Number);return 'ประจำเดือน '+(MONTHS[m-1]||'')+' พ.ศ. '+(y+543)}
  if(f.mode==='year')return 'ประจำปี พ.ศ. '+str(f.year)
  if(f.mode==='day')return 'ประจำวันที่ '+dateTH(f.day)
  return 'ระหว่างวันที่ '+dateTH(f.from)+' ถึง '+dateTH(f.to)
}
const name=o=>[o?.rank_name,o?.full_name].filter(Boolean).join(' ').trim()
async function readByIds(supabase,table,columns,key,ids,orderKey=key){
  const rows=[]
  for(let i=0;i<ids.length;i+=100){
    const batch=ids.slice(i,i+100)
    let offset=0
    for(;;){
      const {data,error}=await supabase.from(table).select(columns).in(key,batch).order(orderKey).range(offset,offset+99)
      if(error)throw error
      if(!data?.length)break
      rows.push(...data);offset+=data.length
    }
  }
  return rows
}
export async function loadExportRows(supabase,items){
  const ids=[...new Set(items.map(c=>c.id))]
  const fresh=await readByIds(supabase,'cctv_request_cases','id,center_id,status,event_location,officers_snapshot,camera_name,camera_ip,record_date,record_time,event_date,event_time,event_description,operator_name,case_reference,case_number,event_type_code,national_cctv_unit,alarm_source,latitude,longitude','id',ids)
  const byId=new Map(fresh.map(c=>[c.id,c]))
  if(ids.some(id=>!byId.has(id)||byId.get(id).status!=='submitted'))throw new Error('รายการเปลี่ยนแปลงหรืออ่านข้อมูลไม่ครบ กรุณาโหลดเคสใหม่')
  const rows=items.map(c=>({...c,...byId.get(c.id),requester:(byId.get(c.id).officers_snapshot||[]).map(name).filter(Boolean).join(', ')}))
  const missing=rows.filter(c=>!c.requester)
  if(missing.length){
    const links=await readByIds(supabase,'cctv_request_case_officers','case_id,officer_id','case_id',missing.map(c=>c.id),'officer_id')
    const officers=await readByIds(supabase,'cctv_request_officers','id,rank_name,full_name','id',[...new Set(links.map(l=>l.officer_id))])
    const people=new Map(officers.map(o=>[o.id,name(o)]))
    const names=new Map()
    for(const l of links){if(people.get(l.officer_id))names.set(l.case_id,[...(names.get(l.case_id)||[]),people.get(l.officer_id)])}
    for(const c of missing)c.requester=(names.get(c.id)||[]).join(', ')
  }
  return rows
}
const border={style:'thin',color:{argb:'FF555555'}}
const fill=argb=>({type:'pattern',pattern:'solid',fgColor:{argb}})
function formatCell(cell,{bold=false,size=16,bg=null,align='center',box=true,shrink=false}={}){
  cell.font={name:'Angsana New',size,bold,color:{argb:'FF111111'}}
  cell.alignment={horizontal:align,vertical:'middle',wrapText:!shrink,...(shrink?{shrinkToFit:true}:{})}
  if(box)cell.border={top:border,bottom:border,left:border,right:border}
  if(bg)cell.fill=fill(bg)
}
function merged(ws,r1,c1,r2,c2,value,style){
  if(r1!==r2||c1!==c2)ws.mergeCells(r1,c1,r2,c2)
  const cell=ws.getCell(r1,c1);cell.value=str(value);formatCell(cell,style)
}
const lineCount=(s,max)=>str(s).split('\n').reduce((n,x)=>n+Math.max(1,Math.ceil(Array.from(x).length/max)),0)
const CASES_PER_REPORT_PAGE=12
const REPORT_ROW_HEIGHT=40
const REPORT_HEADER_HEIGHT=18
// Measure every exported Operator name, then fix one width for all report sheets.
// Thai combining marks do not consume a separate horizontal character position.
const operatorWidthFor=rows=>{
  let width=30
  let ctx=null
  try{
    if(typeof document!=='undefined'){
      ctx=document.createElement('canvas').getContext('2d')
      if(ctx)ctx.font='16pt "Angsana New"'
    }
  }catch{}
  for(const c of rows){
    const value=str(c.operator_name).replace(/\s+/g,' ').trim()
    const units=Array.from(value.replace(/\p{M}/gu,'')).length
    const estimate=Math.ceil(units*1.45+5)
    const measured=ctx?Math.ceil(ctx.measureText(value).width/7)+4:0
    width=Math.max(width,estimate,measured)
  }
  return width
}
// Physical header blocks + manual page breaks. Do not also repeat printTitlesRow,
// because Excel would then print both the physical header and the repeated title.
function reportHeader(ws,start,filters,centerName,center){
  merged(ws,start,1,start+2,5,'สรุปรายการขอดูภาพย้อนหลัง'+periodLabel(filters),{bold:true,size:22,box:false})
  merged(ws,start+3,1,start+3,5,STATION[center]||('ศูนย์ '+centerName),{bold:true,size:18,align:'left',box:false})
  for(const [i,v] of ['ประเภทเกิดเหตุ CCTV แห่งชาติ','เชิงป้องกันปราบปราม','สืบสวนสอบสวน','จราจร'].entries())
    merged(ws,start+i,6,start+i,8,v,{bg:['FFFFFF00','FFFCE4D6','FFDDEBF7','FFE2F0D9'][i]})
  const headers=['No.','รายการแจ้งขอดูภาพ','รายละเอียดเหตุการณ์','ผลการดำเนินงาน','เหตุการณ์','CCTV แห่งชาติ','เจ้าหน้าที่ Operator','หมายเหตุ']
  const sub={2:'วันที่-เวลา ผู้แจ้งขอดูภาพ',3:'สถานที่/จากวันที่-เวลา/ถึงวันที่-เวลา/อื่น',4:'ได้/ไม่ได้'}
  headers.forEach((h,i)=>{
    const c=i+1,style={bold:true,bg:'FFD9E2F3',size:15}
    if(sub[c]){merged(ws,start+4,c,start+4,c,h,style);merged(ws,start+5,c,start+5,c,sub[c],style)}
    else merged(ws,start+4,c,start+5,c,h,style)
  })
  for(let r=start;r<start+6;r++)ws.getRow(r).height=REPORT_HEADER_HEIGHT
}
export function buildReportSheet(wb,rows,filters,centerNames,center,operatorWidth=operatorWidthFor(rows)){
  const centerName=centerNames[center]||str(center)
  // 12 cases x 2 rows x 40pt plus six 18pt header rows: retain V5 vertical scaling.
  // A4 landscape is 841.89pt wide; allow 0.25in margins on both sides and
  // about 11pt of extra rounding/printer tolerance. Excel width is estimated
  // in units of the default-font digit width, then adjusted by print scale.
  const printWidthPt=795
  const excelWidthUnitPt=5.625
  const maxScale=49
  const widths=[12,25,108,17,14,18,operatorWidth,26]
  const targetWidthUnits=Math.floor(printWidthPt/(excelWidthUnitPt*maxScale/100))
  const usedWidthUnits=widths.reduce((a,b)=>a+b,0)
  // First widen Notes (12 -> 26), then allocate remaining printable space to Details.
  widths[2]+=Math.max(0,targetWidthUnits-usedWidthUnits)
  const widthPoints=widths.reduce((a,b)=>a+b,0)*excelWidthUnitPt
  const scale=Math.min(maxScale,Math.floor(printWidthPt/widthPoints*100))
  const ws=wb.addWorksheet(centerName.slice(0,31),{
    pageSetup:{
      paperSize:9,orientation:'landscape',fitToPage:false,scale,horizontalCentered:true,
      margins:{left:0.25,right:0.25,top:0.35,bottom:0.35,header:0.15,footer:0.15}
    },
    views:[{state:'frozen',ySplit:6}]
  })
  ws.columns=widths.map(width=>({width}))
  const ordered=rows.slice().sort(compareRef)
  const pages=Math.max(1,Math.ceil(ordered.length/CASES_PER_REPORT_PAGE))
  let lastRow=6
  for(let page=0;page<pages;page++){
    const start=page*(6+CASES_PER_REPORT_PAGE*2)+1
    if(page>0)ws.getRow(start-1).addPageBreak()
    reportHeader(ws,start,filters,centerName,center)
    const batch=ordered.slice(page*CASES_PER_REPORT_PAGE,(page+1)*CASES_PER_REPORT_PAGE)
    batch.forEach((c,i)=>{
      const r=start+6+i*2,loc=effectiveLocation(c)
      const detail=[str(c.event_description),loc?'บริเวณ '+loc:''].filter(Boolean).join(' · ')
      // Equal data row heights; the event detail wraps instead of shrinking.
      const compact={size:16,shrink:true}
      merged(ws,r,1,r+1,1,caseNumber(c),{})
      merged(ws,r,2,r,2,dateTime(c.record_date,c.record_time),compact)
      merged(ws,r+1,2,r+1,2,c.requester,compact)
      merged(ws,r,3,r,3,detail,{size:15,align:'left',shrink:false})
      merged(ws,r+1,3,r+1,3,'เหตุเกิด '+dateTime(c.event_date,c.event_time),{...compact,align:'left'})
      merged(ws,r,4,r,4,'ได้ภาพ',compact)
      merged(ws,r+1,4,r+1,4,c.camera_ip,compact)
      merged(ws,r,5,r+1,5,EVENT[c.event_type_code]||'',{})
      merged(ws,r,6,r+1,6,c.national_cctv_unit,{})
      merged(ws,r,7,r+1,7,str(c.operator_name).replace(/\s+/g,' ').trim(),{size:16,shrink:true})
      merged(ws,r,8,r+1,8,'',{})
      ws.getRow(r).height=REPORT_ROW_HEIGHT
      ws.getRow(r+1).height=REPORT_ROW_HEIGHT
    })
    lastRow=start+5+batch.length*2
  }
  ws.pageSetup.printArea='A1:H'+lastRow
  return ws
}
function appendDetail(wb,rows,centerNames){
  const ws=wb.addWorksheet('ข้อมูลเพิ่มเติม',{views:[{state:'frozen',ySplit:1}]})
  const headers=['ศูนย์','เลขใบคำร้อง','วันที่เขียนคำร้อง','เวลา','ผู้ขอดูภาพ','บริเวณที่เกิดเหตุ','รายละเอียดเหตุการณ์','วันที่เกิดเหตุ','เวลาเกิดเหตุ','ประเภทเหตุ','CCTV แห่งชาติ','ที่มาเคส','IP','ชื่อกล้อง','Latitude','Longitude','Operator','สถานะเคส','คดีพิเศษ','คดีสำคัญ','คดีน่าสนใจประจำเดือน','ผลการดำเนินงาน','หมายเหตุ']
  ws.columns=headers.map((h,i)=>({width:[5,6,13].includes(i)?40:22}))
  ws.addRow(headers).eachCell(cell=>formatCell(cell,{bold:true,bg:'FFD9E2F3'}))
  const flag=v=>v===true?'ใช่':v===false?'ไม่ใช่':''
  for(const c of rows.slice().sort((a,b)=>Number(a.center_id)-Number(b.center_id)||compareRef(a,b))){
    const row=ws.addRow([centerNames[c.center_id]||str(c.center_id),caseNumber(c),dateTH(c.record_date),str(c.record_time),c.requester,effectiveLocation(c),str(c.event_description),dateTH(c.event_date),str(c.event_time),EVENT[c.event_type_code]||'',str(c.national_cctv_unit),str(c.alarm_source),str(c.camera_ip),str(c.camera_name),c.latitude??'',c.longitude??'',str(c.operator_name),'ส่งแล้ว',flag(c.is_special),flag(c.is_important),flag(c.is_monthly_pick),'ได้ภาพ',''])
    row.eachCell({includeEmpty:true},cell=>formatCell(cell,{size:14,align:'left'}))
    row.height=Math.max(24,Math.min(400,18*lineCount(c.event_description,35)))
  }
  ws.autoFilter={from:{row:1,column:1},to:{row:1,column:headers.length}}
}
export async function downloadCctvExcel({supabase,items,filters,centerNames,filename,saveBlob}){
  const rows=await loadExportRows(supabase,submittedForExcel(items))
  if(!rows.length)throw new Error('ไม่มีเคสที่ส่งแล้วตามตัวกรอง')
  const mod=await import('exceljs-community')
  const ExcelJS=mod.default||mod,wb=new ExcelJS.Workbook()
  wb.creator='VSS'
  const centers=[...new Set(rows.map(c=>Number(c.center_id)))].sort((a,b)=>a-b)
  const reportOperatorWidth=operatorWidthFor(rows)
  for(const center of centers)buildReportSheet(wb,rows.filter(c=>Number(c.center_id)===center),filters,centerNames,center,reportOperatorWidth)
  appendDetail(wb,rows,centerNames)
  const buffer=await wb.xlsx.writeBuffer()
  saveBlob(new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),filename)
  return {count:rows.length,missingRequester:rows.filter(c=>!c.requester).length}
}

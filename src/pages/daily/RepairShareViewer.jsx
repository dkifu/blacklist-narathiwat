import {useEffect,useState} from 'react'
import {Download,FileText,Archive,ExternalLink} from 'lucide-react'
import {getViewerInput,readShareManifest,pageLabel,fmtShareDate,downloadUrl} from './repairReportShare'
import './RepairReportShare.css'

export default function RepairShareViewer(){
  const [input]=useState(getViewerInput),[page,setPage]=useState(input.page)
  const [report,setReport]=useState(null),[error,setError]=useState('')
  useEffect(()=>{
    let live=true
    const meta=document.querySelector('meta[name="referrer"]')||document.createElement('meta')
    meta.name='referrer';meta.content='no-referrer';if(!meta.parentNode)document.head.append(meta)
    document.title='VISION · รายงานผลการซ่อม CCTV'
    const controller=new AbortController()
    readShareManifest(input.manifest,controller.signal).then(r=>{if(live){setReport(r);if(input.page>r.pages.length)setPage(0)}})
      .catch(()=>{if(live)setError('ไม่สามารถเปิดรายงานได้ ลิงก์อาจหมดอายุ ถูกยกเลิก หรือไม่ถูกต้อง')})
    return()=>{live=false;controller.abort()}
  },[input])
  const filename=suffix=>'CCTV-Repair-'+String(report?.ticket||'CCTV').replace(/[^a-zA-Z0-9_-]/g,'_')+'-'+suffix
  return <main className="vss-share-viewer">
    <header className="vss-view-head"><div className="vss-view-brand">VISION <span>AND SECURITY SYSTEM</span></div><div><strong>รายงานผลการซ่อม CCTV</strong>{report&&<div className="vss-view-team">{report.team}</div>}</div></header>
    {error?<div className="vss-view-message" role="alert">{error}</div>:!report?<div className="vss-view-message" role="status">กำลังโหลดรายงาน...</div>:<>
      <section className="vss-view-summary"><div><h1>{report.ticket}</h1><p>{report.center} · {report.pages.length} หน้า</p><small>เปิดดูได้ถึง {fmtShareDate(report.expires_at)} น.</small></div>
        <div className="vss-view-actions"><a href={downloadUrl(report.pdf,filename('report.pdf'))} referrerPolicy="no-referrer"><FileText size={18}/> ดาวน์โหลด PDF</a><a href={downloadUrl(report.zip,filename('images.zip'))} referrerPolicy="no-referrer"><Archive size={18}/> ดาวน์โหลด ZIP</a></div></section>
      <nav className="vss-view-tabs" aria-label="หน้ารายงาน"><button className={!page?'active':''} onClick={()=>setPage(0)}>ทั้งหมด</button>{report.pages.map(p=><button key={p.number} className={page===p.number?'active':''} onClick={()=>setPage(p.number)}>หน้า {p.number} · {pageLabel(p.kind)}</button>)}</nav>
      <div className="vss-view-papers">{report.pages.filter(p=>!page||page===p.number).map(p=><article key={p.number} className="vss-view-paper">
        <div className="vss-view-pagebar"><strong>หน้า {p.number} · {pageLabel(p.kind)}</strong><a href={downloadUrl(p.url,filename('page-'+p.number+'.png'))} referrerPolicy="no-referrer"><Download size={16}/> PNG</a></div>
        <a className="vss-view-image" href={p.url} target="_blank" rel="noopener noreferrer" aria-label={'เปิดภาพเต็มหน้า '+p.number}><img src={p.url} alt={'รายงาน '+pageLabel(p.kind)} referrerPolicy="no-referrer" onError={e=>{e.currentTarget.style.minHeight='100px';e.currentTarget.alt='เปิดภาพไม่ได้ ลิงก์อาจถูกยกเลิกแล้ว'}}/></a>
        <a className="vss-view-full" href={p.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15}/> เปิดภาพเต็ม / ซูม</a>
      </article>)}</div>
    </>}
  </main>
}

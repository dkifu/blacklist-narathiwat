const collator = new Intl.Collator('th', {numeric:true,sensitivity:'base'})
const compare = (a,b) => collator.compare(String(a??''),String(b??''))
export function buildBoxSections(rows, getState, centerName) {
 const sections = new Map()
 for (const r of rows) {
  const network = ['general','checkpoint'].includes(r.network_type) ? r.network_type : 'other'
  const center = String(r.center_id)
  const sectionKey = JSON.stringify([network,center])
  if (!sections.has(sectionKey)) sections.set(sectionKey,{key:sectionKey,network,center,title:centerName(center),groups:new Map()})
  const section = sections.get(sectionKey)
  const label = String(r.service_box??'').trim()
  const boxKey = label ? ['box',label.toUpperCase()] : ['camera',String(r.id??r.ip)]
  const key = JSON.stringify([network,center,...boxKey])
  if (!section.groups.has(key)) section.groups.set(key,{key,label:label||'ไม่ระบุตู้/ด่าน',cameras:[],online:0,offline:0,unknown:0})
  const group = section.groups.get(key)
  const result = getState(r)
  const state = ['online','offline'].includes(result) ? result : 'unknown'
  group.cameras.push({...r,displayState:state})
  group[state]++
 }
 const order = n => n==='general'?0:n==='checkpoint'?1:2
 return [...sections.values()].map(s=>({...s,groups:[...s.groups.values()].map(g=>{
  g.cameras.sort((a,b)=>compare(a.ip,b.ip))
  return {...g,name:g.cameras[0]?.name||g.label}
 }).sort((a,b)=>compare(a.label,b.label)||compare(a.cameras[0]?.ip,b.cameras[0]?.ip))})).sort((a,b)=>order(a.network)-order(b.network)||compare(a.title,b.title))
}
export function filterBoxSections(sections, keyword) {
 const q=String(keyword??'').trim().toLowerCase()
 if(!q)return sections
 return sections.map(s=>({...s,groups:s.groups.filter(g=>[s.title,g.label,...g.cameras.flatMap(r=>[r.name,r.ip])].some(v=>String(v??'').toLowerCase().includes(q)))})).filter(s=>s.groups.length)
}
export function boxLevel(group){
 if(group.offline===group.cameras.length)return ['offline','ไม่ตอบทั้งกลุ่ม']
 if(group.offline)return ['partial','ไม่ตอบบางตัว']
 if(group.unknown)return ['unknown','ข้อมูลยังไม่ครบ']
 return ['online','ตอบสนองครบ']
}

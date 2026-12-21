// VSS_REPAIR_MOBILE_V14: order ID only; never transfer VSS or LINE tokens.
import { readRepairOrderLink } from './repairOrderLink'
export function readRepairMobileIntent(href){
 const url=new URL(href)
 const parse=u=>u.searchParams.get('vss_repair_mobile')==='1'
  ?{orderId:readRepairOrderLink(u.href)?.orderId||null}:null
 const direct=parse(url)
 if(direct)return direct
 const state=url.searchParams.get('liff.state')
 if(!state)return null
 try{return parse(new URL(state,'https://placeholder.invalid/'))}catch{return null}
}
export function repairMobileLiffId(){
 const id=import.meta.env.VITE_LIFF_ID
 return typeof id==='string'&&/^\d+-[A-Za-z0-9_-]+$/.test(id)?id:''
}
export function buildRepairMobileLink(orderId){
 const id=repairMobileLiffId()
 if(!id)return ''
 const s=String(orderId??'')
 if(s&&!/^[1-9]\d{0,18}$/.test(s))return ''
 if(s&&BigInt(s)>9223372036854775807n)return ''
 const url=new URL('https://liff.line.me/'+id+'/')
 url.searchParams.set('vss_repair_mobile','1')
 if(s)url.searchParams.set('vss_repair',s)
 return url.href
}

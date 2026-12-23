import {useEffect,useRef,useState,useCallback} from 'react'
import {supabase} from '../../../lib/supabase'
import {normalizeIp,cameraState} from './status'
import {REFRESH_MS} from './freshness'

const initial=key=>({key,rows:[],hasSnapshot:false,busy:true,error:'',loadedAt:null})

async function pages(make,signal){
 const all=[]
 for(let start=0;;start+=500){
  if(signal.aborted)throw new Error('Cancelled')
  const {data,error}=await make(start,start+499).abortSignal(signal)
  if(error)throw error
  all.push(...(data||[]))
  if((data||[]).length<500)return all
 }
}

export function useZabbixSnapshot(permitted){
 const key=permitted.map(String).join(',')
 const [state,setState]=useState(()=>initial(key))
 const refreshRef=useRef(null)
 const refresh=useCallback(()=>refreshRef.current?.(),[])
 useEffect(()=>{
  const ids=key?key.split(',').map(Number):[]
  let cancelled=false,running=false,timer=null,controller=null,lastEnd=0
  setState(initial(key))
  function schedule(){
   clearTimeout(timer)
   if(!cancelled)timer=setTimeout(()=>run(false),REFRESH_MS)
  }
  async function run(force){
   if(cancelled||running)return
   if(!force&&document.hidden){schedule();return}
   running=true
   clearTimeout(timer)
   controller=new AbortController()
   const deadline=setTimeout(()=>controller.abort(),90000)
   setState(prev=>({...((prev.key===key)?prev:initial(key)),busy:true}))
   try{
    let rows=[]
    if(ids.length){
     const inv=await pages((a,b)=>supabase.from('camera_inventory').select('id,center_id,ip,name,network_type,service_box').in('center_id',ids).eq('is_active',true).order('id').range(a,b),controller.signal)
     const latest=await pages((a,b)=>supabase.from('vss_zabbix_latest').select('*').in('center_id',ids).order('center_id').order('ip').order('method').order('metric_key').range(a,b),controller.signal)
     const map=new Map()
     for(const r of latest){const k=r.center_id+':'+normalizeIp(r.ip);if(!map.has(k))map.set(k,{});map.get(k)[r.method+':'+r.metric_key]=r}
     rows=inv.map(c=>{const metrics=map.get(c.center_id+':'+normalizeIp(c.ip))||{};return {...c,metrics,status:cameraState(metrics)}})
    }
    if(!cancelled)setState({key,rows,hasSnapshot:true,busy:false,error:'',loadedAt:Date.now()})
   }catch(e){
    if(!cancelled)setState(prev=>({...prev,busy:false,error:e?.message||String(e)}))
   }finally{
    clearTimeout(deadline)
    running=false
    lastEnd=Date.now()
    schedule()
   }
  }
  const manual=()=>run(true)
  refreshRef.current=manual
  const visible=()=>{if(!document.hidden&&Date.now()-lastEnd>=REFRESH_MS)run(false)}
  document.addEventListener('visibilitychange',visible)
  run(true)
  return ()=>{
   cancelled=true
   clearTimeout(timer)
   controller?.abort()
   document.removeEventListener('visibilitychange',visible)
   if(refreshRef.current===manual)refreshRef.current=null
  }
 },[key])
 const current=state.key===key?state:initial(key)
 return {...current,refresh}
}

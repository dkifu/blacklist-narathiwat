import {useEffect,useRef,useState,useCallback} from 'react'
import {supabase} from '../../../../lib/supabase'
import {HEALTH_REFRESH_MS,permittedLinks} from './healthModel'

const FIELDS='center_id,api_status,api_version,response_ms,checked_at,cpu_percent,ram_percent,swap_percent,disk_percent,io_wait_percent,queue_count,queue_10m_count,uptime_seconds,metrics_observed_at'
const initial={rows:[],links:[],busy:true,loaded:false,error:'',linkError:false}
export function useServerHealth(profile){
 const role=String(profile?.role||'').toLowerCase()
 const centerId=profile?.center_id
 const userId=profile?.id
 const active=profile?.active!==false
 const [state,setState]=useState(initial)
 const ref=useRef(null)
 const refresh=useCallback(()=>ref.current?.(),[])
 useEffect(()=>{
  let closed=false,running=false,timer,controller,lastEnd=0
  setState(initial)
  if(!userId||!role||!active){
   setState({...initial,busy:false,loaded:true})
   return
  }
  function schedule(){
   clearTimeout(timer)
   if(!closed)timer=setTimeout(()=>run(false),HEALTH_REFRESH_MS)
  }
  async function run(force){
   if(closed||running)return
   if(!force&&document.hidden){schedule();return}
   running=true
   clearTimeout(timer)
   controller=new AbortController()
   const deadline=setTimeout(()=>controller.abort(),30000)
   setState(prev=>({...prev,busy:true}))
   try{
    let h=supabase.from('vss_zabbix_server_health').select(FIELDS).order('center_id')
    let l=Promise.resolve({data:[],error:null})
    if(role!=='supervisor'){
     let q=supabase.from('vss_zabbix_server_links').select('center_id,zabbix_url')
     if(role!=='admin')q=q.eq('center_id',centerId??-1)
     l=q.abortSignal(controller.signal)
    }
    const [hr,lr]=await Promise.all([h.abortSignal(controller.signal),l])
    if(hr.error)throw hr.error
    if(!closed)setState({rows:hr.data||[],links:lr.error?[]:permittedLinks(lr.data||[],role,centerId),busy:false,loaded:true,error:'',linkError:!!lr.error})
   }catch{
    if(!closed)setState(prev=>({...prev,links:[],busy:false,error:'โหลดสถานะ Server Health ไม่สำเร็จ',linkError:false}))
   }finally{
    clearTimeout(deadline)
    running=false
    lastEnd=Date.now()
    schedule()
   }
  }
  const manual=()=>run(true)
  ref.current=manual
  const onVisible=()=>{if(!document.hidden&&Date.now()-lastEnd>=HEALTH_REFRESH_MS)run(false)}
  document.addEventListener('visibilitychange',onVisible)
  run(true)
  return ()=>{
   closed=true
   clearTimeout(timer)
   controller?.abort()
   document.removeEventListener('visibilitychange',onVisible)
   if(ref.current===manual)ref.current=null
  }
 },[userId,role,centerId,active])
 return {...state,refresh}
}

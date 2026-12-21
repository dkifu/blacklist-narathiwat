import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import RepairShareViewer from './pages/daily/RepairShareViewer' // VSS_REPAIR_SHARE_V7
import RepairLineHandoff from './pages/daily/RepairLineHandoff' // VSS_REPAIR_SHARE_V10
import { getRepairHandoff } from './pages/daily/repairReportShareV10'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {getRepairHandoff() ? <RepairLineHandoff /> : new URLSearchParams(window.location.search).get('repairShare')==='1' ? <RepairShareViewer /> : <App />}
  </StrictMode>,
)

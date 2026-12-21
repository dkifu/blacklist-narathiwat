import { useCallback, useEffect, useState } from 'react'
import { readCctvCaseLink, clearCctvCaseLink } from './lib/cctvCaseLink'
import { readRepairOrderLink, clearRepairOrderLink } from './lib/repairOrderLink' // VSS_REPAIR_WORKFLOW_V13
import { supabase } from './lib/supabase'
import './App.css'
import AddVehicle from './pages/AddVehicle'
import VehicleList from './pages/VehicleList'
import VehicleDetail from './pages/VehicleDetail'
import Settings from './pages/Settings'
import Users from './pages/Users'
import SystemUsers from './pages/SystemUsers'
import Dashboard from './pages/Dashboard'
import ActivityLog from './pages/ActivityLog'
import AdminTasks from './pages/AdminTasks'
import CenterTasks from './pages/CenterTasks'
import DailyReport from './pages/DailyReport'
import MonthlyReport from './pages/MonthlyReport'
import TechnicianRepair from './pages/TechnicianRepair'
import AgentMonitor from './pages/AgentMonitor'
import ServerMonitor from './pages/ServerMonitor'




function App({repairMobileMode=false,mobileRepairLink=null}={}) { // VSS_REPAIR_MOBILE_V14
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')

  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)

  const [loading, setLoading] = useState(true)
  const [loginLoading, setLoginLoading] = useState(false)
  const [message, setMessage] = useState('')

  const [vehicleListPage, setVehicleListPage] = useState(1)

  // CCTV_LINE_DEEP_LINK_V1: retain the requested case during normal VSS login.
  const [caseLink, setCaseLink] = useState(() => readCctvCaseLink(window.location.href))
  const [repairLink, setRepairLink] = useState(() => mobileRepairLink||readRepairOrderLink(window.location.href))
  const [currentPage, setCurrentPage] = useState(() => (repairLink||repairMobileMode) ? 'technicianRepair' : caseLink ? 'dailyReport' : 'dashboard')
  const consumeRepairLink = useCallback(() => {
    clearRepairOrderLink()
    setRepairLink(null)
  }, [])
  const consumeCaseLink = useCallback(() => {
    clearCctvCaseLink()
    setCaseLink(null)
  }, [])
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [selectedVehicleId, setSelectedVehicleId] = useState(null)

  useEffect(() => {
    const start = async () => {
      const { data } = await supabase.auth.getSession()
      setSession(data.session)

      if (data.session) {
        await loadProfile(data.session.user.id)
      }

      setLoading(false)
    }

    start()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, newSession) => {
      setSession(newSession)

      if (newSession) {
        await loadProfile(newSession.user.id)
      } else {
        setProfile(null)
      }
    })

    return () => {
      subscription.unsubscribe()
    }
  }, [])

  const loadProfile = async (userId) => {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single()

    if (error) {
      console.error('Profile error:', error)
      setProfile(null)
      return
    }

    if (!data.active) {
      await supabase.auth.signOut()
      setMessage('บัญชีนี้ถูกระงับการใช้งาน')
      return
    }

    setProfile(data)
  }

  const handleLogin = async (e) => {
    e.preventDefault()

    setLoginLoading(true)
    setMessage('')

    const { data, error } =
      await supabase.functions.invoke(
        'username-login',
        {
          body: {
            username: username.trim(),
            password,
          },
        }
      )

    if (error) {
      console.error(error)

      let errorMessage =
        'Username หรือ Password ไม่ถูกต้อง'

      try {
        const errorBody =
          await error.context?.json()

        if (errorBody?.error) {
          errorMessage = errorBody.error
        }
      } catch (parseError) {
        console.error(
          'อ่านรายละเอียด Login Error ไม่สำเร็จ',
          parseError
        )
      }

      setMessage(errorMessage)
      setLoginLoading(false)
      return
    }

    if (
      !data?.access_token ||
      !data?.refresh_token
    ) {
      setMessage(
        data?.error ||
        'ไม่สามารถเข้าสู่ระบบได้'
      )

      setLoginLoading(false)
      return
    }

    const {
      error: sessionError,
    } = await supabase.auth.setSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token,
    })

    if (sessionError) {
      console.error(sessionError)
      setMessage(
        'ไม่สามารถสร้าง Session ได้'
      )

      setLoginLoading(false)
      return
    }

    setLoginLoading(false)
  }

  const handleLogout = async () => {
    await supabase.auth.signOut()
  }

  if (loading) {
    return (
      <div className="loading-page">
        <div className="loader"></div>
        <p>กำลังโหลดระบบ...</p>
      </div>
    )
  }

  const pageTitle = {
    dashboard: 'Dashboard',
    vehicles: 'รถ Blacklist',
    addVehicle: 'เพิ่มรถ Blacklist',
    vehicleDetail: 'รายละเอียดรถ',
    editVehicle: 'แก้ไขข้อมูลรถ',
    users: 'ผู้ใช้งาน',
    systemUsers: 'ผู้ใช้งานระบบ',
    adminTasks: 'งาน Admin',
    centerTasks: 'งานศูนย์',
    technicianRepair: 'งานซ่อม',
    agentMonitor: 'สถานะ Ping Agent',
    serverMonitor: 'สถานะเซิร์ฟเวอร์',
    dailyReport: 'รายงานประจำวัน',
    monthlyReport: 'รายงานประจำเดือน',
    activityLog: 'Activity Log',
    settings: 'ตั้งค่าระบบ',
  }[currentPage] || 'Blacklist Narathiwat'

  const isAdmin =
    profile?.role === 'admin'

  const isSupervisor =
    profile?.role === 'supervisor'

  const isOperator =
    profile?.role === 'operator'

  const isCenter =
    profile?.role === 'center'
  
  const isTechnician =
    profile?.role === 'technician'

  const displayTitle =
    isTechnician ? 'งานซ่อม' : pageTitle
    
  const canUseAdminPages =
    isAdmin || isSupervisor

  // =========================
  // DASHBOARD
  // =========================

  
  
    if (
      session &&
      (!profile || profile.id !== session.user.id)
    ) {
      return (
        <div className="loading-page">
          <p>กำลังตรวจสอบสิทธิ์บัญชี...</p>

          <button
            type="button"
            className="logout-button"
            onClick={handleLogout}
          >
            ออกจากระบบ
          </button>
        </div>
      )
    }

    if (session) {

  
    return (
      <div className="app-layout">
        {mobileMenuOpen && (
          <button
            type="button"
            className="mobile-sidebar-backdrop"
            aria-label="ปิดเมนู"
            onClick={() => setMobileMenuOpen(false)}
          />
        )}

        <aside
          id="app-sidebar"
          className={`sidebar ${
            sidebarCollapsed ? 'collapsed' : ''
          } ${mobileMenuOpen ? 'mobile-open' : ''}`}
        >

        <button
          type="button"
          className="mobile-sidebar-close"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="ปิดเมนู"
        >
          ✕
        </button>  

        <button
          type="button"
          className="sidebar-collapse-button"
          onClick={() =>
            setSidebarCollapsed(!sidebarCollapsed)
          }
          title={
            sidebarCollapsed
              ? 'ขยายเมนู'
              : 'ย่อเมนู'
          }
        >
          {sidebarCollapsed ? '›' : '‹'}
        </button>  

          <div className="sidebar-brand">
            <div className="sidebar-logo">B</div>

            <div>
              <h2>BLACKLIST</h2>
              <span>NARATHIWAT</span>
            </div>
          </div>

          <nav
            className="sidebar-menu"
            onClick={e => {
              if (e.target.closest('button.menu-item')) {
                setMobileMenuOpen(false)
              }
            }}
          >

            
            {isTechnician ? (
              <button
                type="button"
                className="menu-item active"
                onClick={() => setCurrentPage('technicianRepair')}
              >
                งานซ่อม
              </button>
            ) : (
              <>


            <button
              className={`menu-item ${currentPage === 'dashboard' ? 'active' : ''}`}
              onClick={() => setCurrentPage('dashboard')}
            >
              Dashboard
            </button>

            <button
              className={`menu-item ${currentPage === 'vehicles' ? 'active' : ''}`}
              onClick={() => setCurrentPage('vehicles')}
            >
              รถ Blacklist
            </button>

            <button
              className={`menu-item ${currentPage === 'addVehicle' ? 'active' : ''}`}
              onClick={() => setCurrentPage('addVehicle')}
            >
              เพิ่มรถ
            </button>

            {(
              profile?.role === 'admin' ||
              profile?.role === 'supervisor' ||
              profile?.role === 'operator' ||
              profile?.role === 'center'
            ) && (

              <button
                className={`menu-item ${
                  currentPage === 'users' ? 'active' : ''
                }`}
                onClick={() => setCurrentPage('users')}
              >
                ผู้ใช้งาน
              </button>

            )}

            {isAdmin && (

              <button
                className={`menu-item ${
                  currentPage === 'systemUsers'
                    ? 'active'
                    : ''
                }`}
                onClick={() =>
                  setCurrentPage('systemUsers')
                }
              >
                ผู้ใช้งานระบบ
              </button>

            )}

            {canUseAdminPages && (
              <button
                className={`menu-item ${
                  currentPage === 'adminTasks'
                    ? 'active'
                    : ''
                }`}
                onClick={() =>
                  setCurrentPage('adminTasks')
                }
              >
                งาน Admin
              </button>
            )}

            
            {(canUseAdminPages || isCenter) && (
              <button
                type="button"
                className={`menu-item ${
                  currentPage === 'technicianRepair'
                    ? 'active'
                    : ''
                }`}
                onClick={() => setCurrentPage('technicianRepair')}
              >
                งานซ่อม
              </button>
            )}

            {canUseAdminPages && (
              <button
                type="button"
                className={`menu-item ${
                  currentPage === 'agentMonitor' ? 'active' : ''
                }`}
                onClick={() => setCurrentPage('agentMonitor')}
              >
                สถานะ Ping Agent
              </button>
            )}

            {isCenter && (
              <button
                className={`menu-item ${
                  currentPage === 'centerTasks'
                    ? 'active'
                    : ''
                }`}
                onClick={() =>
                  setCurrentPage('centerTasks')
                }
              >
                งานศูนย์
              </button>
            )}

            {(canUseAdminPages || isCenter) && (

              <button
                className={`menu-item ${
                  currentPage === 'dailyReport'
                    ? 'active'
                    : ''
                }`}
                onClick={() =>
                  setCurrentPage('dailyReport')
                }
              >
                รายงานประจำวัน
              </button>

            )}

            {(canUseAdminPages || isOperator || isCenter) && (

              <button
                className={`menu-item ${
                  currentPage === 'monthlyReport'
                    ? 'active'
                    : ''
                }`}
                onClick={() =>
                  setCurrentPage('monthlyReport')
                }
              >
                รายงานประจำเดือน
              </button>

            )}

            {canUseAdminPages && (
              <button
                className={`menu-item ${
                  currentPage === 'activityLog' ? 'active' : ''
                }`}
                onClick={() => setCurrentPage('activityLog')}
              >
                Activity Log
              </button>
            )}

            {isAdmin && profile?.active === true && (
              <button
                className={`menu-item ${
                  currentPage === 'serverMonitor' ? 'active' : ''
                }`}
                onClick={() => setCurrentPage('serverMonitor')}
              >
                สถานะเซิร์ฟเวอร์
              </button>
            )}

            {(canUseAdminPages || isCenter) && (
              <button
                className={`menu-item ${
                  currentPage === 'settings' ? 'active' : ''
                }`}
                onClick={() => setCurrentPage('settings')}
              >
                ตั้งค่าระบบ
              </button>
            )}
            
              </>
            )}


          </nav>

          <div className="sidebar-bottom">
            <button
              className="logout-button"
              onClick={handleLogout}
            >
              ออกจากระบบ
            </button>
          </div>

        </aside>

        <main className="main-content">

          <header className="topbar">
            <button
              type="button"
              className="mobile-menu-button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="เปิดเมนูหลัก"
              aria-controls="app-sidebar"
              aria-expanded={mobileMenuOpen}
            >
              ☰
            </button>

            <div>
              
              <h1>{displayTitle}</h1>
              <p>
                {isTechnician
                  ? 'CCTV Repair Management'
                  : 'Vehicle Blacklist Management System'}
              </p>

            </div>

            <div className="user-info">

              <div className="user-avatar">
                {profile?.full_name?.charAt(0)?.toUpperCase() || 'U'}
              </div>

              <div>
                <strong>
                  {profile?.full_name || session.user.email}
                </strong>

                <span>
                  {profile?.agency || '-'}
                </span>
              </div>

              <div className="role-badge">
                {profile?.role?.toUpperCase()}
              </div>

            </div>

          </header>

          <section className="dashboard-body">

            
            
            {repairLink && !(isTechnician || canUseAdminPages || isCenter) ? (
              <div role="alert" style={{padding:20}}>
                บัญชีนี้ไม่มีสิทธิ์เปิดใบแจ้งซ่อม
                <button type="button" onClick={()=>{consumeRepairLink();setCurrentPage('dashboard')}}>กลับหน้าหลัก</button>
              </div>
            ) : (
              isTechnician ||
              (
                currentPage === 'technicianRepair' &&
                (canUseAdminPages || isCenter)
              )
            ) ? (
              <TechnicianRepair key={profile?.id} profile={profile} repairLink={repairLink} onRepairLinkConsumed={consumeRepairLink} repairMobileMode={repairMobileMode} />
            ) : currentPage === 'addVehicle' ? (


              <AddVehicle
                profile={profile}
              />

            ) : currentPage === 'editVehicle' ? (

              <AddVehicle
                vehicleId={selectedVehicleId}
                profile={profile}

                onCancel={() => {
                  setCurrentPage('vehicleDetail')
                }}

                onSaved={() => {
                  setCurrentPage('vehicleDetail')
                }}
              />

            ) : currentPage === 'vehicles' ? (

              <VehicleList
                savedPage={vehicleListPage}
                onPageChange={setVehicleListPage}

                onViewDetails={(vehicleId) => {
                  setSelectedVehicleId(vehicleId)
                  setCurrentPage('vehicleDetail')
                }}
              />

            ) : currentPage === 'vehicleDetail' ? (

              <VehicleDetail
                vehicleId={selectedVehicleId}
                profile={profile}

                onBack={() => {
                  setCurrentPage('vehicles')
                }}

                onEdit={(vehicleId) => {
                  setSelectedVehicleId(vehicleId)
                  setCurrentPage('editVehicle')
                }}

                onDeleted={() => {
                  setSelectedVehicleId(null)
                  setCurrentPage('vehicles')
                }}
              />

            ) : currentPage === 'users' ? (

              <Users profile={profile} />

            ) : currentPage === 'systemUsers' && isAdmin ? (

              <SystemUsers profile={profile} />

            ) : currentPage === 'adminTasks' ? (

              <AdminTasks profile={profile} />  

            ) : currentPage === 'centerTasks' ? (

              <CenterTasks profile={profile} />  
            
            ) : currentPage === 'agentMonitor' &&

            canUseAdminPages ? (

            <AgentMonitor profile={profile} />

          ) : currentPage === 'serverMonitor' &&
              isAdmin &&
              profile?.active === true ? (

            <ServerMonitor profile={profile} />

          ) : currentPage === 'dailyReport' ? (

            <DailyReport profile={profile} caseLink={caseLink} onCaseLinkConsumed={consumeCaseLink} />

            ) : currentPage === 'monthlyReport' ? (

              <MonthlyReport profile={profile} />  

            ) : currentPage === 'activityLog' ? (

              <ActivityLog profile={profile} />

            ) : currentPage === 'settings' ? (

              <Settings profile={profile} />

            ) : (

              <Dashboard
                profile={profile}

                onViewDetails={(vehicleId) => {
                  setSelectedVehicleId(vehicleId)
                  setCurrentPage('vehicleDetail')
                }}
              />

            )}

          </section>

        </main>

      </div>
    )
  }

  // =========================
  // LOGIN
  // =========================

  return (
    <div className="login-page">

      <div className="login-panel">

        <div className="brand">

          <div className="brand-icon">
            B
          </div>

          <h1>BLACKLIST</h1>
          <h2>NARATHIWAT</h2>

          <p>
            Vehicle Blacklist Management System
          </p>

        </div>

        <form
          className="login-form"
          onSubmit={handleLogin}
        >

          <div className="form-group">

            <label>Username</label>

            <input
              type="text"
              placeholder="กรอก Username"
              value={username}
              onChange={(e) =>
                setUsername(e.target.value)
              }
              autoComplete="username"
              required
            />

          </div>

          <div className="form-group">

            <label>Password</label>

            <input
              type="password"
              placeholder="กรอก Password"
              value={password}
              onChange={(e) =>
                setPassword(e.target.value)
              }
              required
            />

          </div>

          {message && (
            <div className="error-message">
              {message}
            </div>
          )}

          <button
            type="submit"
            className="login-button"
            disabled={loginLoading}
          >

            {loginLoading
              ? 'กำลังเข้าสู่ระบบ...'
              : 'เข้าสู่ระบบ'}

          </button>

        </form>

        <div className="login-footer">
          Authorized Personnel Only
        </div>

      </div>

    </div>
  )
}

export default App
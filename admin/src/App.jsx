import { useContext, useEffect, useState } from 'react'
import { Link, Navigate, Route, Routes } from 'react-router-dom'
import { ToastContainer, toast } from 'react-toastify'
import { AlertCircle, ArrowLeft, Loader2, ShieldAlert } from 'lucide-react'
import Login from './pages/Login'
import { AdminContext } from './context/AdminContext'
import { DoctorContext } from './context/DoctorContext'
import Navbar from './components/Navbar'
import Sidebar from './components/Sidebar'
import Dashboard from './pages/Admin/Dashboard'
import AllAppointments from './pages/Admin/AllAppointments'
import AddDoctor from './pages/Admin/AddDoctor'
import DoctorsList from './pages/Admin/DoctorsList'
import DoctorDashboard from './pages/Doctor/DoctorDashboard'
import DoctorAppointments from './pages/Doctor/DoctorAppointments'
import DoctorProfile from './pages/Doctor/DoctorProfile'

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

// Note: Frontend route guards are UX only; backend RBAC (authenticate + requireRole + ownership scoping) is authoritative.
const ForbiddenView = ({ backTo, backLabel }) => (
  <main className='p-6 sm:p-10 flex items-center justify-center min-h-[60vh]'>
    <div
      role='alert'
      className='w-full max-w-md rounded-2xl border border-rose-300 bg-white p-8 text-center shadow-sm'
    >
      <span className='mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-300 bg-rose-50 text-rose-800'>
        <ShieldAlert className='h-6 w-6' aria-hidden='true' />
      </span>
      <h1 className='mt-4 text-xl font-bold text-slate-900'>403 — Forbidden</h1>
      <p className='mt-2 text-sm leading-relaxed text-slate-700'>
        This route is isolated to a different staff role. Sign in with the appropriate account to
        access it.
      </p>
      <Link
        to={backTo}
        className={`mt-6 inline-flex items-center gap-1.5 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 transition ${FOCUS_RING}`}
      >
        <ArrowLeft className='h-4 w-4' aria-hidden='true' />
        {backLabel}
      </Link>
    </div>
  </main>
)

const RequireRole = ({ activeRole, allowedRole, children }) => {
  if (activeRole === allowedRole) {
    return children
  }
  const backTo = activeRole === 'ADMIN' ? '/admin-dashboard' : '/doctor-dashboard'
  const backLabel = activeRole === 'ADMIN' ? 'Back to Admin Dashboard' : 'Back to Doctor Dashboard'
  return <ForbiddenView backTo={backTo} backLabel={backLabel} />
}

const App = () => {
  const {
    aToken,
    setAToken,
    verifyAdminSession,
    configError: adminConfigError,
  } = useContext(AdminContext)
  const {
    dToken,
    setDToken,
    getProfileData,
    configError: doctorConfigError,
  } = useContext(DoctorContext)

  const [checkingSession, setCheckingSession] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const configError = adminConfigError || doctorConfigError

  useEffect(() => {
    if (aToken && dToken) {
      setAToken('')
      setDToken('')
      toast.error('Conflicting staff sessions were cleared. Please sign in again.')
    }
  }, [aToken, dToken, setAToken, setDToken])

  useEffect(() => {
    let active = true

    const verify = async () => {
      if (aToken && !dToken) {
        setCheckingSession(true)
        await verifyAdminSession()
        if (active) setCheckingSession(false)
      } else if (dToken && !aToken) {
        setCheckingSession(true)
        await getProfileData()
        if (active) setCheckingSession(false)
      }
    }

    verify()
    return () => {
      active = false
    }
  }, [aToken, dToken, verifyAdminSession, getProfileData])

  const activeRole = aToken && !dToken ? 'ADMIN' : dToken && !aToken ? 'DOCTOR' : ''
  const homePath = activeRole === 'ADMIN' ? '/admin-dashboard' : '/doctor-dashboard'

  return (
    <>
      {configError && (
        <div
          role='alert'
          className='flex items-center justify-center gap-2 border-b border-rose-300 bg-rose-50 px-4 py-2.5 text-center text-xs font-semibold text-rose-900'
        >
          <AlertCircle className='h-4 w-4 shrink-0 text-rose-800' aria-hidden='true' />
          <span>{configError}</span>
        </div>
      )}

      {!activeRole ? (
        <div className='min-h-screen bg-slate-100 flex flex-col'>
          <main className='flex-1'>
            <Routes>
              <Route path='/login' element={<Login />} />
              <Route path='*' element={<Login />} />
            </Routes>
          </main>
          <ToastContainer position='top-right' autoClose={3500} />
        </div>
      ) : (
        <div className='min-h-screen bg-slate-100 flex flex-col'>
          <ToastContainer position='top-right' autoClose={3500} />
          <Navbar
            mobileMenuOpen={mobileMenuOpen}
            onToggleMobileMenu={() => setMobileMenuOpen((prev) => !prev)}
          />
          <div className='flex flex-1 min-w-0'>
            <Sidebar
              mobileOpen={mobileMenuOpen}
              onClose={() => setMobileMenuOpen(false)}
            />
            <main className='flex-1 min-w-0 flex flex-col'>
              <div className='flex-1 min-w-0'>
                {checkingSession ? (
                  <div className='p-6 sm:p-10 flex items-center justify-center min-h-[50vh]'>
                    <div className='flex items-center gap-3 rounded-xl border border-slate-300/80 bg-white px-6 py-4 text-sm font-semibold text-slate-900 shadow-sm'>
                      <Loader2 className='h-4 w-4 animate-spin text-blue-700' aria-hidden='true' />
                      <span>Verifying staff session...</span>
                    </div>
                  </div>
                ) : (
                  <Routes>
                    <Route path='/' element={<Navigate to={homePath} replace />} />
                    <Route path='/login' element={<Navigate to={homePath} replace />} />

                    {/* Admin routes */}
                    <Route
                      path='/admin-dashboard'
                      element={
                        <RequireRole activeRole={activeRole} allowedRole='ADMIN'>
                          <Dashboard />
                        </RequireRole>
                      }
                    />
                    <Route
                      path='/all-appointments'
                      element={
                        <RequireRole activeRole={activeRole} allowedRole='ADMIN'>
                          <AllAppointments />
                        </RequireRole>
                      }
                    />
                    <Route
                      path='/add-doctor'
                      element={
                        <RequireRole activeRole={activeRole} allowedRole='ADMIN'>
                          <AddDoctor />
                        </RequireRole>
                      }
                    />
                    <Route
                      path='/doctor-list'
                      element={
                        <RequireRole activeRole={activeRole} allowedRole='ADMIN'>
                          <DoctorsList />
                        </RequireRole>
                      }
                    />

                    {/* Doctor routes */}
                    <Route
                      path='/doctor-dashboard'
                      element={
                        <RequireRole activeRole={activeRole} allowedRole='DOCTOR'>
                          <DoctorDashboard />
                        </RequireRole>
                      }
                    />
                    <Route
                      path='/doctor-appointments'
                      element={
                        <RequireRole activeRole={activeRole} allowedRole='DOCTOR'>
                          <DoctorAppointments />
                        </RequireRole>
                      }
                    />
                    <Route
                      path='/doctor-profile'
                      element={
                        <RequireRole activeRole={activeRole} allowedRole='DOCTOR'>
                          <DoctorProfile />
                        </RequireRole>
                      }
                    />

                    <Route path='*' element={<Navigate to={homePath} replace />} />
                  </Routes>
                )}
              </div>
              <footer className='border-t border-slate-300/80 bg-white px-6 py-3 text-center text-xs text-slate-600'>
                Role-isolated demo console. Frontend guards improve UX; backend RBAC enforces
                authorization.
              </footer>
            </main>
          </div>
        </div>
      )}
    </>
  )
}

export default App

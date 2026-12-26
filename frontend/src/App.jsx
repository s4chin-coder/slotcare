import { useEffect } from 'react'
import { Link, Route, Routes, useLocation } from 'react-router-dom'
import { ArrowLeft, SearchX } from 'lucide-react'
import Home from './pages/Home'
import Login from './pages/Login'
import Doctors from './pages/Doctors'
import About from './pages/About'
import Contact from './pages/Contact'
import MyProfile from './pages/MyProfile'
import MyAppointments from './pages/MyAppointments'
import Appointment from './pages/Appointment'
import Waitlist from './pages/Waitlist'
import Navbar from './components/Navbar'
import Footer from './components/Footer'
import { ToastContainer } from 'react-toastify'
import 'react-toastify/dist/ReactToastify.css'

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'

function ScrollToTop() {
  const { pathname, hash } = useLocation()

  useEffect(() => {
    if (hash) return
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [pathname, hash])

  return null
}

function NotFound() {
  return (
    <section className='py-16 sm:py-24 flex items-center justify-center'>
      <div className='w-full max-w-lg rounded-2xl border border-slate-300/80 bg-white p-8 sm:p-10 text-center shadow-sm'>
        <span className='mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-blue-200 bg-blue-50 text-blue-700'>
          <SearchX className='h-6 w-6' aria-hidden='true' />
        </span>
        <p className='mt-4 text-xs font-semibold uppercase tracking-wider text-blue-700 tabular-nums'>
          Error 404
        </p>
        <h1 className='mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
          Page not found
        </h1>
        <p className='mt-2 text-sm text-slate-700 leading-relaxed'>
          The page you are looking for doesn&apos;t exist or may have moved. Head back home or
          browse available clinicians.
        </p>
        <div className='mt-6 flex flex-wrap items-center justify-center gap-3'>
          <Link
            to='/'
            className={`inline-flex items-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 transition ${FOCUS_RING}`}
          >
            <ArrowLeft className='h-4 w-4' aria-hidden='true' />
            Back to Home
          </Link>
          <Link
            to='/doctors'
            className={`inline-flex items-center rounded-xl border border-slate-300/80 bg-white px-5 py-2.5 text-sm font-semibold text-slate-900 hover:bg-slate-50 hover:border-blue-400 transition ${FOCUS_RING}`}
          >
            Find a doctor
          </Link>
        </div>
      </div>
    </section>
  )
}

const App = () => {
  return (
    <div className='min-h-screen flex flex-col'>
      <ScrollToTop />
      <ToastContainer />
      <Navbar />
      <main className='flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8'>
        <Routes>
          <Route path='/' element={<Home />} />
          <Route path='/doctors' element={<Doctors />} />
          <Route path='/doctors/:speciality' element={<Doctors />} />
          <Route path='/login' element={<Login />} />
          <Route path='/about' element={<About />} />
          <Route path='/contact' element={<Contact />} />
          <Route path='/my-profile' element={<MyProfile />} />
          <Route path='/my-appointments' element={<MyAppointments />} />
          <Route path='/waitlist' element={<Waitlist />} />
          <Route path='/appointment/:docId' element={<Appointment />} />
          <Route path='*' element={<NotFound />} />
        </Routes>
      </main>
      <Footer />
    </div>
  )
}

export default App

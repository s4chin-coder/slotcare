import { Link } from 'react-router-dom'
import { ArrowRight, Clock, FileText, ShieldCheck } from 'lucide-react'
import { assets } from '../assets/assets'

const TRUST_ITEMS = [
  { icon: Clock, label: 'Real-time UTC slots' },
  { icon: ShieldCheck, label: '10-min slot hold' },
  { icon: FileText, label: 'Digital prescriptions' },
]

const Header = () => {
  return (
    <section className='mt-6 rounded-2xl border border-slate-300/80 bg-white shadow-sm overflow-hidden'>
      <div className='grid grid-cols-1 lg:grid-cols-12 items-center gap-8 px-6 py-10 sm:px-10 lg:px-14 lg:py-12'>
        <div className='lg:col-span-7 flex flex-col items-start gap-5'>
          <span className='inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800'>
            <span className='h-1.5 w-1.5 rounded-full bg-blue-600' />
            Outpatient Clinic Scheduling Demo
          </span>

          <h1 className='text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 leading-[1.15]'>
            Book verified clinic slots with real-time availability
          </h1>

          <p className='max-w-xl text-base text-slate-700 leading-relaxed'>
            Browse doctors by speciality, reserve server-computed time slots with atomic holds,
            complete sandbox payments, and review visit summaries in one crisp workspace.
          </p>

          <div className='flex flex-wrap items-center gap-3 pt-1'>
            <Link
              to='/doctors'
              className='inline-flex items-center gap-2 rounded-xl bg-blue-700 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'
            >
              Find a doctor
              <ArrowRight className='h-4 w-4' />
            </Link>
            <a
              href='#how-it-works'
              className='inline-flex items-center gap-2 rounded-xl border border-slate-300/80 bg-white px-5 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 hover:border-blue-400 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'
            >
              How it works
            </a>
          </div>

          <div className='flex flex-wrap items-center gap-x-6 gap-y-2.5 pt-4 border-t border-slate-200 w-full'>
            {TRUST_ITEMS.map((item) => {
              const Icon = item.icon
              return (
                <span key={item.label} className='inline-flex items-center gap-2 text-xs font-medium text-slate-700'>
                  <Icon className='h-4 w-4 text-blue-700' />
                  {item.label}
                </span>
              )
            })}
          </div>
        </div>

        <div className='lg:col-span-5 flex justify-center lg:justify-end'>
          <div className='relative w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-slate-50/70'>
            <img
              src={assets.header_img}
              alt='Healthcare specialists welcoming patients'
              className='w-full h-72 sm:h-80 lg:h-[360px] object-cover object-top'
            />
          </div>
        </div>
      </div>
    </section>
  )
}

export default Header

import { Link } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import { specialityData } from '../assets/assets'

const SpecialityMenu = () => {
  return (
    <section className='py-14' id='speciality'>
      <div className='flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-7'>
        <div>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>Specialities</p>
          <h2 className='mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            Browse by department
          </h2>
        </div>
        <Link
          to='/doctors'
          className='inline-flex items-center gap-1 text-sm font-semibold text-slate-900 hover:text-slate-700 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'
        >
          View all doctors
          <ArrowUpRight className='h-4 w-4' />
        </Link>
      </div>

      <div className='grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5 items-stretch'>
        {specialityData.map((item) => (
          <Link
            key={item.speciality}
            to={`/doctors/${item.speciality}`}
            className='group h-full min-h-[124px] flex flex-col items-center justify-center gap-3 rounded-xl border border-slate-300/80 bg-white p-4 text-center shadow-sm hover:border-blue-500 hover:bg-blue-50/40 hover:shadow-md transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:ring-offset-2'
          >
            <span className='flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-100 border border-slate-200 group-hover:bg-blue-50/70 transition'>
              <img
                className='h-9 w-9 object-contain'
                src={item.image}
                alt={`${item.speciality} icon`}
              />
            </span>
            <span className='text-xs sm:text-sm font-semibold text-slate-900 leading-snug'>
              {item.speciality}
            </span>
          </Link>
        ))}
      </div>
    </section>
  )
}

export default SpecialityMenu

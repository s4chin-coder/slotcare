import { CalendarClock, FileCheck2, Lock } from 'lucide-react'
import Header from '../components/Header'
import SpecialityMenu from '../components/SpecialityMenu'
import TopDoctors from '../components/TopDoctors'
import Banner from '../components/Banner'

const HOW_IT_WORKS_STEPS = [
  {
    step: '01',
    icon: CalendarClock,
    title: 'Pick a live slot',
    description: 'Browse doctors and view UTC slots computed directly from their weekly schedule and leave rules.',
  },
  {
    step: '02',
    icon: Lock,
    title: 'Hold & pay securely',
    description: 'Reserve a 10-minute atomic hold with idempotency protection and complete payment via sandbox checkout.',
  },
  {
    step: '03',
    icon: FileCheck2,
    title: 'Visit & view prescription',
    description: 'Receive in-app confirmation updates and review your structured post-consultation summary once completed.',
  },
]

const Home = () => {
  return (
    <div>
      <Header />

      <section id='how-it-works' className='pt-14 pb-2'>
        <div className='mb-7'>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>How booking works</p>
          <h2 className='mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900'>
            Three predictable steps from search to summary
          </h2>
        </div>

        <div className='grid grid-cols-1 md:grid-cols-3 gap-5'>
          {HOW_IT_WORKS_STEPS.map((item) => {
            const Icon = item.icon
            return (
              <article
                key={item.step}
                className='rounded-xl border border-slate-300/80 bg-white p-6 shadow-sm hover:border-blue-400 hover:shadow-md transition'
              >
                <div className='flex items-center justify-between'>
                  <span className='flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 border border-blue-200 text-blue-700'>
                    <Icon className='h-5 w-5' />
                  </span>
                  <span className='text-xs font-bold tracking-wider text-slate-600 tabular-nums'>
                    {item.step}
                  </span>
                </div>
                <h3 className='mt-4 text-base font-semibold text-slate-900'>{item.title}</h3>
                <p className='mt-2 text-sm text-slate-700 leading-relaxed'>{item.description}</p>
              </article>
            )
          })}
        </div>
      </section>

      <SpecialityMenu />
      <TopDoctors />
      <Banner />
    </div>
  )
}

export default Home

import { CalendarClock, FileText, ShieldCheck } from 'lucide-react'
import { assets } from '../assets/assets'

const PILLARS = [
  {
    icon: CalendarClock,
    title: 'Atomic slot scheduling',
    description:
      'Every time slot is stored in UTC and claimed through a conditional database write so two patients can never hold the same appointment window.',
  },
  {
    icon: ShieldCheck,
    title: 'Server-verified payments',
    description:
      'Appointments confirm only after a signed Razorpay webhook is verified on the backend—never from an untrusted browser callback.',
  },
  {
    icon: FileText,
    title: 'Clear visit records',
    description:
      'Completed consultations surface read-only prescription summaries and revision history directly inside your appointment dashboard.',
  },
]

const About = () => {
  return (
    <div className='py-10 sm:py-14 space-y-14'>
      <section className='grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-12 items-center'>
        <div className='md:col-span-5 overflow-hidden rounded-2xl border border-slate-300/80 bg-white shadow-sm'>
          <img
            className='w-full aspect-[4/3] md:aspect-[4/5] object-cover object-top'
            src={assets.about_image}
            alt='Clinic care coordination team'
          />
        </div>

        <div className='md:col-span-7 space-y-5'>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
            About slotCare
          </p>
          <h1 className='text-3xl sm:text-4xl font-bold tracking-tight text-slate-900'>
            Calm, transparent clinic scheduling built with real backend guarantees.
          </h1>
          <p className='text-sm sm:text-base leading-relaxed text-slate-700'>
            slotCare is a demonstration clinic scheduling portal showcasing end-to-end appointment
            management: discovering clinicians, holding live timezone-aware slots, verifying
            payments via signed webhooks, and reviewing completed visit summaries.
          </p>
          <p className='text-sm leading-relaxed text-slate-700'>
            Instead of optimistic client-side mocks, every booking, cancellation, and reschedule
            runs against strict role-based APIs, idempotency keys, and an append-only audit trail.
          </p>

          <div className='rounded-xl border border-blue-200 bg-blue-50 p-4 text-xs leading-relaxed text-blue-950 shadow-sm'>
            <p className='font-bold text-slate-900'>Demo scope notice</p>
            <p className='mt-1 text-slate-700'>
              This application runs strictly on synthetic demo data for scheduling exploration. It
              is not a medical device, diagnostic service, or regulated clinical records system.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby='how-built-heading'>
        <div className='mb-6'>
          <p className='text-xs font-semibold uppercase tracking-wider text-blue-700'>
            Design principles
          </p>
          <h2
            id='how-built-heading'
            className='mt-1 text-2xl font-bold tracking-tight text-slate-900'
          >
            Built for predictability
          </h2>
        </div>

        <div className='grid grid-cols-1 md:grid-cols-3 gap-5'>
          {PILLARS.map((pillar) => {
            const Icon = pillar.icon
            return (
              <div
                key={pillar.title}
                className='rounded-xl border border-slate-300/80 bg-white p-6 shadow-sm transition hover:border-blue-400 hover:shadow-md'
              >
                <span className='flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700 border border-blue-200'>
                  <Icon className='h-5 w-5' aria-hidden='true' />
                </span>
                <h3 className='mt-4 text-base font-semibold text-slate-900'>{pillar.title}</h3>
                <p className='mt-2 text-sm leading-relaxed text-slate-700'>{pillar.description}</p>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}

export default About

// Responsibility: Serve paginated public doctor discovery, public profiles, server-computed slots, and doctor self-schedule updates.
// Input/Output: Validated request data -> safe public doctor projections and availability payloads; errors propagate to middleware.
// Invariant: Never exposes credentials/internal fields/full addresses, escapes regex input, and scopes schedule updates to req.auth.userId.

import Doctor from '../models/doctorModel.js';
import { AppError } from '../utils/appError.js';

const PUBLIC_DOCTOR_PROJECTION =
  'name speciality qualifications experienceYears consultationFeeMinor currency about profileImage timezone acceptingBookings address.city address.state';

const SORT_MAP = Object.freeze({
  name_asc: Object.freeze({ name: 1, _id: 1 }),
  name_desc: Object.freeze({ name: -1, _id: 1 }),
  fee_asc: Object.freeze({ consultationFeeMinor: 1, _id: 1 }),
  fee_desc: Object.freeze({ consultationFeeMinor: -1, _id: 1 }),
  experience_desc: Object.freeze({ experienceYears: -1, _id: 1 }),
});

export function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function toPublicDoctor(doc) {
  return {
    id: String(doc._id ?? doc.id),
    name: doc.name,
    speciality: doc.speciality,
    qualifications: doc.qualifications ?? '',
    experienceYears: doc.experienceYears ?? 0,
    consultationFeeMinor: doc.consultationFeeMinor,
    currency: doc.currency ?? 'INR',
    about: doc.about ?? '',
    profileImage: doc.profileImage ?? '',
    timezone: doc.timezone ?? 'Asia/Kolkata',
    acceptingBookings: Boolean(doc.acceptingBookings),
    address: {
      city: doc.address?.city ?? '',
      state: doc.address?.state ?? '',
    },
  };
}

// HTTP contract:
// - listDoctors: 200 OK | 422 VALIDATION_FAILED
// - getDoctorPublicProfile: 200 OK | 404 RESOURCE_NOT_FOUND | 422 VALIDATION_FAILED
// - getDoctorSlots: 200 OK | 404 RESOURCE_NOT_FOUND | 422 VALIDATION_FAILED
// - updateMySchedule: 200 OK | 401/403 AUTH/RBAC | 404 RESOURCE_NOT_FOUND | 409 SCHEDULE_CONFLICT | 422 VALIDATION_FAILED
export function createDoctorController({ doctorModel = Doctor, availabilityService }) {
  async function listDoctors(req, res) {
    const { speciality, q, acceptingBookings, page, limit, sort } = req.validated.query;

    const filter = {
      active: true,
      deletedAt: null,
    };

    if (typeof acceptingBookings === 'boolean') {
      filter.acceptingBookings = acceptingBookings;
    }
    if (speciality) {
      filter.speciality = new RegExp(`^${escapeRegex(speciality)}$`, 'i');
    }
    if (q) {
      filter.name = new RegExp(escapeRegex(q), 'i');
    }

    const skip = (page - 1) * limit;
    const sortSpec = SORT_MAP[sort] ?? SORT_MAP.name_asc;

    const [docs, total] = await Promise.all([
      doctorModel
        .find(filter)
        .select(PUBLIC_DOCTOR_PROJECTION)
        .sort(sortSpec)
        .skip(skip)
        .limit(limit),
      doctorModel.countDocuments(filter),
    ]);

    res.status(200).json({
      data: {
        items: docs.map(toPublicDoctor),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      },
      requestId: req.id,
    });
  }

  async function getDoctorPublicProfile(req, res) {
    const { doctorId } = req.validated.params;
    const doc = await doctorModel
      .findOne({ _id: doctorId, active: true, deletedAt: null })
      .select(PUBLIC_DOCTOR_PROJECTION);

    if (!doc) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Doctor not found.');
    }

    res.status(200).json({
      data: { doctor: toPublicDoctor(doc) },
      requestId: req.id,
    });
  }

  async function getDoctorSlots(req, res) {
    const { doctorId } = req.validated.params;
    const { from, to } = req.validated.query;

    const slots = await availabilityService.listAvailableSlots({
      doctorId,
      fromIso: from,
      toIso: to,
    });

    res.status(200).json({
      data: {
        doctorId,
        from,
        to,
        slots,
      },
      requestId: req.id,
    });
  }

  async function updateMySchedule(req, res) {
    const { schedule, timezone } = req.validated.body;
    const result = await availabilityService.updateDoctorSchedule({
      doctorId: req.auth.userId,
      schedule,
      timezone,
    });

    res.status(200).json({
      data: result,
      requestId: req.id,
    });
  }

  return {
    listDoctors,
    getDoctorPublicProfile,
    getDoctorSlots,
    updateMySchedule,
  };
}

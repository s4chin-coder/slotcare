// Responsibility: Generate timezone-safe candidate slots, materialize AvailabilitySlots, serve public availability, and update schedules.
// Input/Output: Doctor schedules/browse windows -> UTC AvailabilitySlot writes and public projections omitting internal hold identity.
// Invariant: Materialization/updates never overwrite HELD or BOOKED slots; leave cannot overlap active CONFIRMED/HELD appointments.

import Doctor from '../models/doctorModel.js';
import AvailabilitySlot from '../models/availabilitySlotModel.js';
import Appointment from '../models/appointmentModel.js';
import { AppError } from '../utils/appError.js';
import {
  DEFAULT_HORIZON_DAYS,
  MAX_BROWSE_WINDOW_DAYS,
} from '../constants/appointmentStates.js';

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;
const WEEKDAY_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function parseTimeToMinutes(hhMm) {
  const [hStr, mStr] = String(hhMm).split(':');
  return Number(hStr) * 60 + Number(mStr);
}

function intervalsOverlap(startA, endA, startB, endB) {
  return startA < endB && endA > startB;
}

export function getZonedDateParts(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const parts = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }

  const rawHour = Number(parts.hour);
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(parts.minute),
    second: Number(parts.second),
    dayOfWeek: WEEKDAY_MAP[parts.weekday],
  };
}

function getTimeZoneOffsetMs(utcDate, timeZone) {
  const parts = getZonedDateParts(utcDate, timeZone);
  const asUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    0,
  );
  return asUtcMs - utcDate.getTime();
}

export function zonedWallTimeToUtc({ year, month, day, hour, minute, timeZone }) {
  const wallMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const firstOffset = getTimeZoneOffsetMs(new Date(wallMs), timeZone);
  const firstGuess = new Date(wallMs - firstOffset);
  const secondOffset = getTimeZoneOffsetMs(firstGuess, timeZone);
  return new Date(wallMs - secondOffset);
}

export function generateCandidateSlots({
  schedule,
  timezone,
  fromDate,
  horizonDays = DEFAULT_HORIZON_DAYS,
  now = new Date(),
}) {
  const weeklyHours = schedule?.weeklyHours ?? [];
  const leaveRanges = (schedule?.leaveRanges ?? []).map((leave) => ({
    startMs: new Date(leave.startAt).getTime(),
    endMs: new Date(leave.endAt).getTime(),
  }));

  if (weeklyHours.length === 0 || horizonDays <= 0) {
    return [];
  }

  const anchorParts = getZonedDateParts(new Date(fromDate), timezone);
  const nowMs = new Date(now).getTime();
  const deduped = new Map();

  for (let dayOffset = 0; dayOffset < horizonDays; dayOffset += 1) {
    const calendarDate = new Date(
      Date.UTC(anchorParts.year, anchorParts.month - 1, anchorParts.day + dayOffset),
    );
    const year = calendarDate.getUTCFullYear();
    const month = calendarDate.getUTCMonth() + 1;
    const day = calendarDate.getUTCDate();
    const dayOfWeek = calendarDate.getUTCDay();

    const dayEntries = weeklyHours.filter((entry) => entry.dayOfWeek === dayOfWeek);
    for (const entry of dayEntries) {
      const startMinutes = parseTimeToMinutes(entry.startTime);
      const endMinutes = parseTimeToMinutes(entry.endTime);
      const durationMinutes = entry.slotDurationMinutes ?? 30;

      if (durationMinutes <= 0 || endMinutes <= startMinutes) {
        continue;
      }

      const breakWindows = (entry.breaks ?? []).map((brk) => {
        const bStartMin = parseTimeToMinutes(brk.startTime);
        const bEndMin = parseTimeToMinutes(brk.endTime);
        return {
          startMs: zonedWallTimeToUtc({
            year,
            month,
            day,
            hour: Math.floor(bStartMin / 60),
            minute: bStartMin % 60,
            timeZone: timezone,
          }).getTime(),
          endMs: zonedWallTimeToUtc({
            year,
            month,
            day,
            hour: Math.floor(bEndMin / 60),
            minute: bEndMin % 60,
            timeZone: timezone,
          }).getTime(),
        };
      });

      for (
        let cursor = startMinutes;
        cursor + durationMinutes <= endMinutes;
        cursor += durationMinutes
      ) {
        const slotStart = zonedWallTimeToUtc({
          year,
          month,
          day,
          hour: Math.floor(cursor / 60),
          minute: cursor % 60,
          timeZone: timezone,
        });
        const slotStartMs = slotStart.getTime();
        const slotEndMs = slotStartMs + durationMinutes * MS_PER_MINUTE;

        if (slotStartMs <= nowMs) {
          continue;
        }

        const hitsBreak = breakWindows.some((brk) =>
          intervalsOverlap(slotStartMs, slotEndMs, brk.startMs, brk.endMs),
        );
        if (hitsBreak) {
          continue;
        }

        const hitsLeave = leaveRanges.some((leave) =>
          intervalsOverlap(slotStartMs, slotEndMs, leave.startMs, leave.endMs),
        );
        if (hitsLeave) {
          continue;
        }

        if (!deduped.has(slotStartMs)) {
          deduped.set(slotStartMs, {
            startAt: slotStart,
            endAt: new Date(slotEndMs),
            timezone,
          });
        }
      }
    }
  }

  return Array.from(deduped.values()).sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

export function createAvailabilityService({
  doctorModel = Doctor,
  slotModel = AvailabilitySlot,
  appointmentModel = Appointment,
} = {}) {
  function assertValidTimeZoneForRenewal(timeZone) {
    if (typeof timeZone !== 'string' || timeZone.trim().length === 0) {
      throw AppError.validationFailed({ timezone: ['Doctor timezone is missing.'] });
    }
    try {
      Intl.DateTimeFormat(undefined, { timeZone });
    } catch {
      throw AppError.validationFailed({ timezone: ['Doctor timezone is invalid.'] });
    }
  }

  function isDuplicateOnlyBulkError(err) {
    if (!err || typeof err !== 'object') {
      return false;
    }
    if (err.code === 11000 && !Array.isArray(err.writeErrors)) {
      return true;
    }
    if (Array.isArray(err.writeErrors) && err.writeErrors.length > 0) {
      return err.writeErrors.every((entry) => entry?.code === 11000);
    }
    return false;
  }

  async function materializeDoctorSlots(
    doctorId,
    { horizonDays = DEFAULT_HORIZON_DAYS, now = new Date(), session = null, insertOnly = false } = {},
  ) {
    const doctorFilter = insertOnly
      ? { _id: doctorId, active: true, deletedAt: null }
      : { _id: doctorId, deletedAt: null };
    const doctorQuery = doctorModel.findOne(doctorFilter);
    const doctor = await (session ? doctorQuery.session(session) : doctorQuery);
    if (!doctor) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Doctor not found.');
    }

    if (insertOnly) {
      if (!doctor.schedule || !Array.isArray(doctor.schedule.weeklyHours)) {
        throw AppError.validationFailed({ schedule: ['Doctor schedule is missing or malformed.'] });
      }
      assertValidTimeZoneForRenewal(doctor.timezone);
    }

    const candidates = generateCandidateSlots({
      schedule: doctor.schedule,
      timezone: doctor.timezone,
      fromDate: now,
      horizonDays,
      now,
    });

    let upsertedCount = 0;
    let modifiedCount = 0;
    const writeOpts = session ? { session } : {};

    if (candidates.length > 0) {
      const bulkOps = candidates.map((slot) => ({
        updateOne: {
          filter: { doctorId: doctor._id, startAt: slot.startAt },
          update: {
            $setOnInsert: {
              doctorId: doctor._id,
              startAt: slot.startAt,
              endAt: slot.endAt,
              timezone: slot.timezone,
              status: 'AVAILABLE',
              appointmentId: null,
              heldByPatientId: null,
              holdExpiresAt: null,
              scheduleVersion: doctor.scheduleVersion,
            },
          },
          upsert: true,
        },
      }));

      try {
        const bulkRes = await slotModel.bulkWrite(bulkOps, {
          ordered: false,
          ...writeOpts,
        });
        upsertedCount = bulkRes?.upsertedCount ?? 0;
      } catch (err) {
        if (isDuplicateOnlyBulkError(err)) {
          upsertedCount = err?.result?.nUpserted ?? err?.result?.upsertedCount ?? 0;
        } else {
          throw err;
        }
      }

      if (insertOnly) {
        return {
          doctorId: String(doctor._id),
          scheduleVersion: doctor.scheduleVersion,
          candidateCount: candidates.length,
          upsertedCount,
          modifiedCount: 0,
          deletedCount: 0,
        };
      }

      const candidateStarts = candidates.map((slot) => slot.startAt);
      const updateRes = await slotModel.updateMany(
        {
          doctorId: doctor._id,
          status: 'AVAILABLE',
          startAt: { $in: candidateStarts },
          scheduleVersion: { $ne: doctor.scheduleVersion },
        },
        {
          $set: {
            scheduleVersion: doctor.scheduleVersion,
            timezone: doctor.timezone,
          },
        },
        writeOpts,
      );
      modifiedCount = updateRes?.modifiedCount ?? 0;
    }

    if (insertOnly) {
      return {
        doctorId: String(doctor._id),
        scheduleVersion: doctor.scheduleVersion,
        candidateCount: candidates.length,
        upsertedCount,
        modifiedCount: 0,
        deletedCount: 0,
      };
    }

    const candidateStarts = candidates.map((slot) => slot.startAt);
    const deleteFilter = {
      doctorId: doctor._id,
      status: 'AVAILABLE',
      startAt:
        candidateStarts.length > 0 ? { $gt: now, $nin: candidateStarts } : { $gt: now },
    };
    const deleteRes = await slotModel.deleteMany(deleteFilter, writeOpts);

    return {
      doctorId: String(doctor._id),
      scheduleVersion: doctor.scheduleVersion,
      candidateCount: candidates.length,
      upsertedCount,
      modifiedCount,
      deletedCount: deleteRes?.deletedCount ?? 0,
    };
  }

  async function listAvailableSlots({ doctorId, fromIso, toIso, now = new Date() }) {
    const doctor = await doctorModel.findOne({
      _id: doctorId,
      deletedAt: null,
      active: true,
      acceptingBookings: true,
    });
    if (!doctor) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Doctor not found.');
    }

    const fromDate = new Date(fromIso);
    const toDate = new Date(toIso);
    if (
      Number.isNaN(fromDate.getTime()) ||
      Number.isNaN(toDate.getTime()) ||
      toDate.getTime() <= fromDate.getTime() ||
      toDate.getTime() - fromDate.getTime() > MAX_BROWSE_WINDOW_DAYS * MS_PER_DAY
    ) {
      throw AppError.validationFailed({
        range: [`Browse window must be valid and at most ${MAX_BROWSE_WINDOW_DAYS} days.`],
      });
    }

    const effectiveFrom = fromDate.getTime() > now.getTime() ? fromDate : now;
    if (effectiveFrom.getTime() >= toDate.getTime()) {
      return [];
    }

    const slots = await slotModel
      .find({
        doctorId: doctor._id,
        scheduleVersion: doctor.scheduleVersion,
        startAt: { $gte: effectiveFrom, $lt: toDate },
        $or: [
          { status: 'AVAILABLE' },
          { status: 'HELD', holdExpiresAt: { $lte: now } },
        ],
      })
      .sort({ startAt: 1 });

    return slots.map((slot) => ({
      slotId: String(slot._id),
      startAt: slot.startAt,
      endAt: slot.endAt,
      timezone: slot.timezone,
      status: 'AVAILABLE',
      reclaimable: slot.status === 'HELD',
    }));
  }

  async function updateDoctorSchedule({
    doctorId,
    schedule,
    timezone,
    horizonDays = DEFAULT_HORIZON_DAYS,
    now = new Date(),
  }) {
    const doctor = await doctorModel.findOne({ _id: doctorId, deletedAt: null });
    if (!doctor) {
      throw AppError.notFound('RESOURCE_NOT_FOUND', 'Doctor not found.');
    }

    const leaveRanges = schedule?.leaveRanges ?? [];
    for (const leave of leaveRanges) {
      const leaveStart = new Date(leave.startAt);
      const leaveEnd = new Date(leave.endAt);
      if (
        Number.isNaN(leaveStart.getTime()) ||
        Number.isNaN(leaveEnd.getTime()) ||
        leaveEnd.getTime() <= leaveStart.getTime()
      ) {
        throw AppError.validationFailed({
          leaveRanges: ['Each leave range must have endAt after startAt.'],
        });
      }

      const conflict = await appointmentModel.findOne({
        doctorId: doctor._id,
        deletedAt: null,
        status: { $in: ['CONFIRMED', 'HELD'] },
        startAt: { $lt: leaveEnd },
        endAt: { $gt: leaveStart },
      });
      if (conflict) {
        throw AppError.conflict(
          'SCHEDULE_CONFLICT',
          'Leave range overlaps an existing confirmed or held appointment.',
        );
      }
    }

    const updateFields = { schedule };
    if (timezone) {
      updateFields.timezone = timezone;
    }

    const updated = await doctorModel.findOneAndUpdate(
      { _id: doctor._id, deletedAt: null },
      { $set: updateFields, $inc: { scheduleVersion: 1 } },
      { returnDocument: 'after' },
    );

    const slots = await materializeDoctorSlots(updated._id, { horizonDays, now });

    return {
      doctorId: String(updated._id),
      timezone: updated.timezone,
      scheduleVersion: updated.scheduleVersion,
      slots,
    };
  }

  return {
    materializeDoctorSlots,
    listAvailableSlots,
    updateDoctorSchedule,
  };
}

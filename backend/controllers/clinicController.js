// Responsibility: Translate validated clinic HTTP requests into consultation, prescription, audit, and analytics service calls.
// Input/Output: req.validated / req.auth -> 200 or 201 JSON envelopes; errors propagate to error middleware.
// Invariant: Thin HTTP adapter only — zero DB queries, zero clinical text logging, and server-derived actor identity.

// HTTP contract:
// - completeConsultation: 200 OK | 403 / 404 / 409 / 422
// - issuePrescription: 201 Created | 403 / 404 / 409 / 422
// - markNoShow: 200 OK | 403 / 404 / 409 / 422
// - getPrescription: 200 OK | 403 / 404
// - getAdminAnalytics / getDoctorAnalytics / getAuditEvents / getAdminAppointments: 200 OK | 403 / 422
export function createClinicController({ consultationAnalyticsService }) {
  async function completeConsultation(req, res) {
    const { appointmentId } = req.validated.params;
    const { diagnosisFreeText, notes, medicines, overrideEarlyCompletion } = req.validated.body;

    const result = await consultationAnalyticsService.completeConsultation({
      doctorId: req.auth.userId,
      appointmentId,
      diagnosisFreeText,
      notes,
      medicines,
      overrideEarlyCompletion,
      requestId: req.id,
    });

    res.status(200).json({ data: result, requestId: req.id });
  }

  async function issuePrescription(req, res) {
    const { appointmentId } = req.validated.params;
    const { diagnosisFreeText, notes, medicines } = req.validated.body;

    const result = await consultationAnalyticsService.issuePrescription({
      doctorId: req.auth.userId,
      appointmentId,
      diagnosisFreeText,
      notes,
      medicines,
      requestId: req.id,
    });

    res.status(201).json({ data: result, requestId: req.id });
  }

  async function markNoShow(req, res) {
    const { appointmentId } = req.validated.params;
    const { reason } = req.validated.body;

    const result = await consultationAnalyticsService.markNoShow({
      doctorId: req.auth.userId,
      appointmentId,
      reason,
      requestId: req.id,
    });

    res.status(200).json({ data: result, requestId: req.id });
  }

  async function getPrescription(req, res) {
    const { appointmentId } = req.validated.params;

    const prescription = await consultationAnalyticsService.getPrescriptionForActor({
      actorId: req.auth.userId,
      actorRole: req.auth.role,
      appointmentId,
    });

    res.status(200).json({ data: { prescription }, requestId: req.id });
  }

  async function getAdminAnalytics(req, res) {
    const { from, to } = req.validated.query;
    const result = await consultationAnalyticsService.getAdminAnalytics({ from, to });
    res.status(200).json({ data: result, requestId: req.id });
  }

  async function getDoctorAnalytics(req, res) {
    const { from, to } = req.validated.query;
    const result = await consultationAnalyticsService.getDoctorAnalytics({
      doctorId: req.auth.userId,
      from,
      to,
    });
    res.status(200).json({ data: result, requestId: req.id });
  }

  async function getAuditEvents(req, res) {
    const result = await consultationAnalyticsService.listAuditEvents(req.validated.query);
    res.status(200).json({ data: result, requestId: req.id });
  }

  async function getAdminAppointments(req, res) {
    const result = await consultationAnalyticsService.listAdminAppointments(req.validated.query);
    res.status(200).json({ data: result, requestId: req.id });
  }

  return {
    completeConsultation,
    issuePrescription,
    markNoShow,
    getPrescription,
    getAdminAnalytics,
    getDoctorAnalytics,
    getAuditEvents,
    getAdminAppointments,
  };
}

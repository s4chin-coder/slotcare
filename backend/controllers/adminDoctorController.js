// Responsibility: Translate validated Admin doctor management HTTP requests into adminDoctorService calls.
// Input/Output: req.validated / req.file / req.auth -> 200 or 201 JSON envelopes; errors propagate to error middleware.
// Invariant: Zero DB queries, zero credential/FormData/buffer logging, and server-derived admin actor ID.

// HTTP contract:
// - listAdminDoctors: 200 OK | 401/403 | 422
// - createDoctor: 201 Created | 400/401/403/409/413/422/503
// - updateDoctor: 200 OK | 400/401/403/404/413/422/503
// - setDoctorAvailability: 200 OK | 401/403/404/409/422
// - softDeleteDoctor: 200 OK | 401/403/404/409/422
export function createAdminDoctorController({ adminDoctorService }) {
  async function listAdminDoctors(req, res) {
    const result = await adminDoctorService.listAdminDoctors(req.validated.query);
    res.status(200).json({ data: result, requestId: req.id });
  }

  async function createDoctor(req, res) {
    const result = await adminDoctorService.createDoctor({
      adminId: req.auth.userId,
      payload: req.validated.body,
      imageBuffer: req.file?.buffer ?? null,
      requestId: req.id,
    });
    res.status(201).json({ data: result, requestId: req.id });
  }

  async function updateDoctor(req, res) {
    const { doctorId } = req.validated.params;
    const result = await adminDoctorService.updateDoctor({
      adminId: req.auth.userId,
      doctorId,
      updates: req.validated.body,
      imageBuffer: req.file?.buffer ?? null,
      requestId: req.id,
    });
    res.status(200).json({ data: result, requestId: req.id });
  }

  async function softDeleteDoctor(req, res) {
    const { doctorId } = req.validated.params;
    const reason = req.validated.body?.reason ?? '';
    const result = await adminDoctorService.softDeleteDoctor({
      adminId: req.auth.userId,
      actorRole: req.auth.role,
      doctorId,
      reason,
      requestId: req.id,
    });
    res.status(200).json({ data: result, requestId: req.id });
  }

  async function setDoctorAvailability(req, res) {
    const { doctorId } = req.validated.params;
    const { acceptingBookings } = req.validated.body;
    const result = await adminDoctorService.setDoctorAvailability({
      doctorId,
      acceptingBookings,
      adminId: req.auth.userId,
      requestId: req.id,
    });
    res.status(200).json({ data: result, requestId: req.id });
  }

  return {
    listAdminDoctors,
    createDoctor,
    updateDoctor,
    setDoctorAvailability,
    softDeleteDoctor,
  };
}

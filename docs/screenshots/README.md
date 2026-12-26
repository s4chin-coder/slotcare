# Screenshots Guide

Add real UI captures of **slotCare** to this folder so the root [README](../../README.md) can showcase the live portals.

## Capture Tips
- Use a **`1440×900`** viewport (desktop PNG, DevTools closed).
- Use **synthetic demo data only** (no personal emails, real phone numbers, or live payment info).
- Sign in using the env-gated demo accounts (`Try Demo Patient`, `Try Demo Doctor`, `Try Demo Admin`).

## Recommended Checklist
- [ ] `01-patient-home.png` — Patient Portal home (`/`): hero, speciality grid, doctor cards (including `MN` / `AR` monograms), and auth-aware banner.
- [ ] `02-booking-slots.png` — Doctor profile & live UTC slot picker (`/appointment/:docId`): date chips, time slots, and waitlist option.
- [ ] `03-my-appointments.png` — Patient appointments (`/my-appointments`): lifecycle pills (`HELD` → `CONFIRMED` → `COMPLETED`), Razorpay checkout/verified state, and notification bell.
- [ ] `04-admin-dashboard.png` — Staff Portal Admin Dashboard (`/admin-dashboard`): KPI analytics, appointments ledger (`/all-appointments`), and audit log table.
- [ ] `05-doctor-workspace.png` — Staff Portal Doctor workspace (`/doctor-appointments`): visit completion, prescription revision modal, and schedule editor.

## Wiring Into Root `README.md`
Once the PNG files are saved here, replace the placeholder note in the **Screenshots** section of [`README.md`](../../README.md) with standard Markdown image embeds:

```markdown
![Patient Home](docs/screenshots/01-patient-home.png)
![Live Slot Picker](docs/screenshots/02-booking-slots.png)
![My Appointments](docs/screenshots/03-my-appointments.png)
![Admin Dashboard](docs/screenshots/04-admin-dashboard.png)
![Doctor Workspace](docs/screenshots/05-doctor-workspace.png)
```

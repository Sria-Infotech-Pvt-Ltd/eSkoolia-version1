# eSkoolia: team handover

What this version holds, what the team has to do, and what is still open. Updated 30 December 2026.
Hosting steps are in [docs/HOSTING.md](docs/HOSTING.md). Coding rules are in [CLAUDE.md](CLAUDE.md).

## What the team has to do

1. **Before `git pull` on a server, copy the uploaded files somewhere safe:** `backend/media`, `backend/academics`, `backend/admissions`,
   `backend/chat_files`, `backend/staff`, `backend/student_photos`. This version takes the uploads that were once committed out of Git,
   so the pull deletes those copies. Copy the folders back afterwards.
2. Back up the database, then try the update on a copy of it. The migrations were tested on SQLite only, not on PostgreSQL.
3. Follow `docs/HOSTING.md`: packages, `migrate`, `seed_permissions`, `seed_default_roles` for each school, `npm ci`, `npm run build`, restart.
4. Set the values listed in `backend/.env.example`. In production the app does not start without `DJANGO_SECRET_KEY` and `DATABASE_URL`.
5. Sign in as super user and fill **Billing > Invoice format**: company name, address, state, GSTIN, bank and UPI. No invoice can be sent to a school before that.
6. Keep the Celery worker and Celery beat running. Reminders, scheduled messages and reported absences need them.
7. On a demo server only: load the demo school with `seed_demo_school.py` from the Server Handoff zip.
8. Tell everyone to sign in again after the update.

## What is new since the 28 December version

**For everyone**
- **Inbox** (tray icon beside the bell): leave, staff papers, attendance corrections, changes of details, certificates, parents' concerns and other
  requests in one place, with who decides next. Approval cards no longer sit on top of working pages. Code: `backend/apps/inbox`.
- Sticky notes that save and return on the page they were left on, to-do and call lists that save, a My Account page, sign-out on every device after a password change.
- The assistant opens pages, finds students, and answers from the school's own data. It is ordinary code: no AI key, no outside service.

**Super user and the schools' own bill** (`backend/apps/tenancy/billing.py`, `billing_pdf.py`, `connect.py`; `frontend/app/(super-admin)/super-admin/billing`)
- Invoices: the server works out amounts, GST and numbers (`ESK/26-27/0001`). Paid and overdue follow from the recorded payments and the due date; nobody sets them by hand.
- Every payment gets a receipt (`RCT/26-27/0001`). A wrong one is reversed with a reason, never deleted. Invoices are cancelled, never deleted.
- Invoice format: company details, logo, colour, layout, bank, UPI QR code and texts, with a live sample. The same PDF is downloaded, printed and emailed.
- Payments due: on the dashboard, in Billing and in the schools list, with the schools whose next invoice is near.
- School admins get Settings > Plan & Billing (plan, dates, limits, invoices, receipts, how to pay) and a note on the home page when a payment is near or late.
- Connect with eSkoolia (`/connect`, super user: Messages): only between a school's admin accounts and the super user.
- What the super user types when adding a school (type, medium, year, contact, logo and so on) is kept and shown in Settings > School Info.

**Office**
- Enquiries: every contact, document and stage is saved, a Waitlisted stage, correct Analytics, and one step from enquiry to student.
- Staff and student profiles open in a wide side panel over the list.
- Admission: a fillable form that parents complete on a phone and the office uploads and checks, document checklist, QR scanning in any browser.
- Parent login is made only when enrolment is finished; brothers and sisters share one parent. `merge_parents` joins parents entered twice.
- Leaving School walks through fees, library, papers and access. Bulk import and export with Excel and CSV samples. Setup guide for a new school.
- Fees: every payment saves what it was for (fee and term, month or year, part or balance payment). It shows in the payments list, ledger, receipt,
  report, parent's fees page and message, and stays the same when a fee is renamed. A reversal keeps its reason. Code: `apps/fees/naming.py`.
- Attendance: the percentage and the below-75% count are worked out by the server, half days are shown, and class lists follow roll numbers 1, 2, 10. Holidays and weekly offs show by name: students follow the student holidays and their class's working days in School Setup, staff follow the staff holidays and Attendance Rules.
- A reason is required to mark anybody absent or late, for students and staff, and can be changed later. It starts with what the parent reported or the
  approved leave. The server refuses a mark without one; an imported file is accepted and shows "Add reason". Code: `apps/attendance/reasons.py`.
- Staff attendance is grouped by position (teachers, drivers, attendants and so on) or by department, and every mark saves at once. Somebody on approved
  leave is counted as on leave, not absent, on the home page, the attendance page and in every report. Code: `apps/hr/positions.py`, `apps/hr/on_leave.py`.
- **Sick Bay** has its own page under Students, beside the widget. A status can be changed in any direction, with Undo. Every note, message and change is kept
  with name and time. The student is searched, and the parents' numbers and allergies come from the profile. The Calls Queue uses the same search.
- **Medical information** (allergies, conditions, medicines, doctor, notes) is stored once, on the student. The school admin changes it in the Medical tab of the
  student's profile or on the form. Others with edit rights fill it in at enrolment and cannot change it after that; the server refuses it too (`apps/students/health.py`).
  Every change is kept with the old value, the new value, who and when (`StudentMedicalChange`).
- Staff Leave widget, school figures for the management, calendar events of any kind on working days or days off.

**Exams**
- Exam Setup is one page: every class, section and subject is filled in, changed in bulk and saved once. Marking patterns for CBSE, SSC, ICSE, IB and
  Cambridge are starting points the school confirms.
- The Command Center shows how every class stands and the next thing to do.
- The timetable is planned around holidays, events, rooms and teachers; seating and admit cards follow from it.
- A zero or a big jump in marks needs a decision before results go out. One report card for office, teacher and parent.

**Teachers and parents**
- Messages are conversations with a reply box, quick replies, unread counts and "Seen", for both portals (`apps/communication/conversations.py`, `components/messages`).
  A teacher writes only to parents of their own students, a parent only to their child's teachers.
- Teachers see allergies, conditions and medicines in the class list, the register and the student's Medical tab, and get a bell when they change. They cannot edit them.
- The teacher's home page counts only what really waits: homework nobody has looked at, drafts, unread messages and today's register until it is marked. The office
  count leaves out homework that is not due yet. Code: `count_waiting` in `apps/teacher_portal/utils.py`.
- Teachers: leave against the balance with a substitute and one or two approval levels, class updates, messages, remarks suggested from the marks.
- Parents: absence reports, messages to the class teacher, calendar with exams, events and holidays, report cards after publishing only.

**Reports**
- One page (`components/reports/`) and one server class (`backend/apps/reports/base.py`) for all 14 reports (Medical Information is the newest). A new report is a list of columns, groups and headline figures.
- Every report sorts, groups, hides columns, keeps its filters in the address and saves the same list as Excel, PDF or CSV.
- Dues & Reminders: a student stands once, by the oldest unpaid fee. A write-off takes the money off the fees and needs the Carry Forward (add) permission. Parents without
  a login cannot get a reminder and are listed for a call.

**Library**: the team's five new pages (commit `ca5bd6b1`). A student's book is due in the class's next library period, holidays skipped; a class without
library periods keeps the flat loan days. Schools change this in Library Settings. Parents see the book, date and period, and get a reminder at 4 PM the day
before (`library.remind_returns`, needs Celery beat). The desk's log shows the borrower, class and return date. **Look and motion**: `faef059c`; use `components/common/ErpPage.tsx` for new pages.

**Safety**
- Addresses, Aadhaar, PAN, bank details and certificates are shown only to roles with "private details" permission. Every file is checked before it opens.
- Limits on wrong sign-ins, short access tokens, security headers, debug off in production.
- Every record is limited to its own school. No superuser shortcut: see `CLAUDE.md`.

## Database changes to migrate

| App | Migration |
|---|---|
| access_control | 0024_seed_sick_bay, 0025_private_details |
| admissions | 0020_admission_waitlist_documents_visit |
| calls_queue | 0002_call_about_student |
| core | 0030_calendar_events |
| exams | 0015_report_card_comments |
| fees | 0017_payment_paid_for (also names what every earlier payment was for) |
| hr | 0046_attendance_by_school_and_date |
| inbox (new app) | 0001_requests |
| library | 0015_return_in_next_period |
| tenancy | 0024_platform_billing_and_connect, 0025_fill_billing_history (gives earlier payments to schools their receipt numbers), 0026_school_contact_details |
| students | 0030_sick_bay, 0031_sick_bay_story, 0032_sick_bay_story_so_far, 0033_medical_changes |

A server older than 30 December 2026 also gets the migrations of commit `44745210`. `migrate` applies all of them in the right order.

## Still open

**Before real student data**
- Aadhaar and PAN numbers are hidden by permission but not encrypted in the database.
- Old uploads and a database copy are out of the current files but still in Git history. Cleaning the history needs a force push agreed by everyone.
- One full run on PostgreSQL.
- Update old packages: Django 5.1 no longer gets fixes; `npm audit` lists Next.js, pdfjs-dist, postcss, source-map-js and xlsx.

**Switched off or unfinished**
- Student portal, Live Tracking map, Documents Studio, Bus Fleet widget. The mobile app (`eskoolia_mobapp`) is only a starter.
- WhatsApp needs a provider. SMS needs the school's own account in Settings > Email & SMS; in India the texts need DLT approval.

**Known limits**
- Fee balances from before a school joins cannot be imported. A late fee is shown but added by hand.
- Exam weights are saved but not yet used in results.
- Camera QR scanning needs https and has not been tried on many phones. Handwriting on scanned forms may be misread, so doubtful answers are marked.
- About 60 older server tests fail because they are out of date; they fail on the earlier versions too.
- Medical notes had no box on the student form before this version, and an allergy typed without pressing Add was not saved. Ask class teachers to check the allergies of their students once.
- The history of medical changes starts with this version.
- Attendance "Reset" in versions before this one stored children as Present. Look at days where it was used.
- Staff allowances may have been emptied by earlier edits of a single field. Check salary records.

## Where things are

| What | Where |
|---|---|
| Settings | `backend/config/settings/` (`local`, `test`, `production`) |
| School separation | `backend/apps/core/viewsets.py`, `school_scope.py` |
| Roles and permissions | `backend/apps/access_control/` |
| Fees and payments | `backend/apps/fees/services.py`; `python manage.py audit_fees` checks every rupee |
| Exams | `backend/apps/exams/` (`setup`, `drafting`, `journey`, `moderation`, `report_card`) |
| Portals | `backend/apps/teacher_portal`, `backend/apps/parent_portal`, `frontend/app/(teacher-portal)`, `frontend/app/(parent-portal)` |
| Portal and tenancy guides | `docs/architecture/`, `docs/tenancy_runbook.md` |

Older notes, reports and one-off scripts were taken out on 30 December 2026. They can still be read in Git: `git show faef059c:TEAM_CONTEXT.md`.

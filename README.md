# Intra Interiors — Construction & Interior Management ERP

MERN stack (MongoDB · Express 5 · React 19 + Vite 7 · Node) with Tailwind CSS 4, TanStack Query and Recharts.

## Quick start

Requirements: Node 20+ and MongoDB running locally (`mongodb://127.0.0.1:27017`).

```bash
npm run install:all     # installs root, server and client deps
npm run reset           # erases all data, keeps Super Admin login(s)
npm run dev             # API on :5000, web app on http://localhost:5173
```


Production (served under `/cms`): see **[DEPLOY.md](DEPLOY.md)** — live at https://www.intrainteriors.co/cms/

Config lives in `server/.env` (copy from `server/.env.example`; **change `JWT_SECRET`**).


## Design workflow (interior CRM)

```
New Lead → CRE follow-ups → Requirements (creates customer + design project) → Estimator assignment
→ Quotation PDF upload (made in Excel; v1, v2… never overwritten) → Customer review → Approval
→ Advance payment recorded → verified by Accounts/Admin → Site visit (multiple designers + supervisors)
→ Shared room-wise measurements & photos → Room-wise designer assignment → Design PDF versions
→ Review / revision → Final design approval → Project completion
```

- **Pages:** Workflow Dashboard (`/crm-dashboard`), Design Projects (`/design-projects/:id` with tabs for requirements, estimation, approval & advance, site visits, measurements, designs, documents, activity), Lead workspace (`/leads/:id`), My Work (mobile-first home for estimators, designers, supervisors).
- **Rules:** stages cannot be skipped; each action checks the role (`WORKFLOW_ACTIONS` in `server/src/config/permissions.js`) and the person’s assignment. Site-visit conditions (quotation approved, verified advance ≥ X %) are set by the Super Admin in Settings → Workflow rules. The Super Admin can override a stage with a mandatory reason.
- **History:** every change is in the project activity timeline (`AuditLog`, with previous → new values); quotations, design versions, measurements and documents are versioned, never overwritten.
- **Notifications:** stored in-app notifications for assignments, uploads, approvals, revisions + live deadline alerts.
- **API:** `server/src/routes/journey.routes.js` · models in `server/src/models/journey.js` · existing lead statuses are migrated automatically on server start (`services/migrate.js`).
- **Backups:** `deploy/backup.sh` (MongoDB dump + uploads, 14-day retention; cron example inside).

## Core flow (construction ERP)

```
Lead → Client → Site Visit → BOQ → Quotation → Client Approval → Project → Work Plan
→ Material + Labour → Site Execution → Daily Progress → Measurement → Client Billing
→ Payment → Completion → After-sales Service → Profit / Loss

CRM:    Lead → Follow-ups (calls, meetings, next date) → Client 360° → … → Service ticket → Rework task → Resolved
Labour: Worker → Daily muster (wages = project labour cost) → Wage settlement → Labour Wages payment
Staff:  Employee → Staff attendance + Leave (apply → manager/HR approves → on muster) → Payroll → Salary payments + payslips
```

Each step has a one-click action that carries data forward:

| From | Action (row ⋯ menu / page button) | Result |
|---|---|---|
| Lead | Convert to client · Schedule site visit · Prepare BOQ | Client / site visit / BOQ pre-filled |
| Site visit | Prepare BOQ / estimate | BOQ linked to client & lead |
| BOQ | Create quotation | Rates include margin, overheads as lump-sum line |
| Quotation | Send → Approve/Reject (client can approve in portal) → New version → Convert to project | Project with contract value = quote total, budget = BOQ cost |
| Material request | Approve → Raise PO | Draft PO at standard rates |
| RFQ | Award to vendor | Draft PO |
| Purchase order | Approve → Receive goods (GRN, partial allowed) → Book purchase invoice | Stock added to site / warehouse, vendor bill |
| Work order | Record measurement | Contractor measurement |
| Measurement | Verify → Generate client invoice / contractor bill | Bill with GST / retention |
| Bill | Record payment / receipt | Balance & status auto-update |
| Lead / Client | Log call / follow-up | Activity; lead follow-up date & status updated, older follow-ups closed |
| Service ticket | Create rework task | Task on the project; marking it Done resolves the ticket |
| Attendance | Wage settlement → Pay | One Labour Wages payment per worker & site; those days locked |
| Leave | Approve (reporting manager / HR) | Days marked Leave on staff muster, used by payroll |
| Payroll | Run → Approve → Pay salaries | Salary payment per employee, advance instalments recovered, payslips |

The Lead status advances automatically (Contacted → Site Visit → Estimation → Quoted → Won).

## Modules

Dashboard · Business Flow · Leads · Clients · Site Visits · BOQ/Estimation · Quotations (versions, discount, GST, print/PDF) ·
Projects (360° view with tabs) · Tasks (list + drag-and-drop board, dependencies) · Daily Site Reports (photos) ·
Interior Design (rooms, design images, material & furniture selection, client approval, revision history) · Documents & Photos ·
Material Master · Stock (warehouse + site-wise, receipt / consumption / transfer / wastage, low-stock alerts) · Material Requests ·
RFQ · Purchase Orders · Vendors · Workers · Attendance (daily muster, OT, auto wages) · Subcontractors · Work Orders ·
Measurement Book (L×B×H) · Bills & Invoices (client / vendor / contractor) · Payments · Expenses · 13 Reports (CSV export / print) ·
Notifications (live: task, payment, stock, deadline, approval, purchase, follow-up, service, leave, payroll) · Users & Roles · Settings (company letterhead).

**CRM:** Lead pipeline board (drag between stages) · Follow-ups & activities · Client 360° (journey, quotes, projects, invoices, service) · Service & complaints (client portal can raise tickets).

**HR & Payroll:** Employees (salary structure, PF/ESI/PT, reporting line, linked login) · Staff attendance (daily muster, monthly register) ·
Leave (yearly quota, balance, approvals) · Salary advances · Payroll (attendance-based, LOP, bonus/deductions, approve, pay) · Payslips · My HR self-service.

Extras: Ctrl+K command palette, dark mode, mobile responsive layout, role-based menus and API permissions,
portal scoping (clients see only their projects/quotes/bills; contractors only their work orders/bills; workers only their tasks).

## Project structure

```
server/src
  config/        permissions.js (role → module matrix), constants.js (enums)
  models/        sales, project, inventory, workforce, finance (+ auto codes like PRJ-0001)
  routes/        one file per domain; workflow endpoints live next to their resource
  services/      finance roll-up (P/L per project), stock levels, portal scoping
  utils/crud.js  generic list/search/filter/paginate/CRUD factory with hooks
client/src
  config/resources.jsx   columns, forms, filters and workflow actions for every module
  components/data/       ResourcePage, ResourceForm, DataTable, RefSelect, PrintDocument
  pages/                 Dashboard, ProjectDetail, QuotationView, Stock, Attendance, Interior, Reports…
```

Adding a simple module = a Mongoose model + one `crud()` line + one config object.

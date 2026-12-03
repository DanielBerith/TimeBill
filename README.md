# TimeBill

Timesheets and project billing. Team members log time on client projects, hand in a timesheet per week, and
approved billable time becomes draft invoices at the rates that applied on the day of the work.

Backend only: a TypeScript HTTP API on Node.js with Fastify, Drizzle ORM and SQLite
(better-sqlite3), split into domain, application, infrastructure and api layers, with Vitest
unit and integration tests.

## How time is priced

- Each role has a rate card. A rate has an hourly amount, a start date and optionally an end date and a client.
- For a day's work, the client's own rate for the role counts. Without one on that day, the standard rate does.
  Where two rates overlap, the one that started last counts.
- The role is the one the member had when the time was logged. A later promotion changes nothing.
- An invoice has one line per role. If the role's rate changed within the period, it has one line per rate.
- Time without a rate is never billed at zero. The invoice is refused and the response lists what is missing.

## What is built

- **Clients**: a code, a name and an active flag. An inactive client takes no new projects.
- **Projects**: a client, a budget in hours and an alert percentage (80 unless given). A closed project takes no
  more time, can still be billed, and can be reopened.
- **Team members** with a role and a daily limit (10 hours unless given).
- **Rate cards** per role, with client overrides and effective dates. `GET /api/roles/{id}/rate` shows the rate for
  a client on a date. A rate can be removed until it starts.
- **Time entries**: a date, a project, hours in quarters, a billable flag and a note. Nobody can go over their
  daily limit, across all projects, or log time for a day still to come.
- **Weekly timesheets**, Monday to Sunday, made with the first entry of the week.
  - Statuses are `Draft → Submitted → Approved` or `Rejected`, and `Rejected → Submitted`. A submitted timesheet
    can be withdrawn to `Draft`. Any other change is rejected with `409 Conflict`.
  - A rejection needs a reason. The member corrects the entries and submits again.
  - Entries are locked while a timesheet is submitted, and for good once it is approved.
  - `GET /api/timesheets/missing` lists who still has to hand in a week.
- **Draft invoices** per project and period, with lines per role. `GET /api/projects/{id}/invoice-preview` shows
  the result first.
  - An entry can be on one invoice only, which a unique index in the database also enforces.
  - Discarding a draft frees its time. Issuing it gives it a number and makes it final.
  - `GET /api/unbilled` lists approved work that is on no invoice yet, per project.
- **Budget used per project**: approved hours count. Submitted hours are shown as a projection.
- **Concurrency**: every write runs in one SQLite transaction that takes the write lock before it reads, so two
  invoices made at the same moment cannot hold the same time. Every record also has a version number, and saving a
  stale copy returns `409 Conflict`.
- **Audit trail**: every insert, update and delete is written to an audit table in the same transaction, with the
  changed values, the time and the actor from the `X-Actor` header. Entity types are the class names, such as
  `Timesheet`, `TimeEntry` and `Invoice`.
- **Domain events**, published after the transaction commits to any handler registered on the event dispatcher:
  - `TimesheetSubmitted` and `TimesheetApproved`, with the hours;
  - `BudgetThresholdReached`, once at the project's alert percentage and once at 100%;
  - `InvoiceGenerated`, with the hours and the amount.

  The server only logs them; they are the hook for the features below.
- **Lists**: every list endpoint supports filters plus `page` and `pageSize` (max 100).
- **Seed data** for the last five weeks: a timesheet and an invoice in every status, projects within, near and over
  their budget, a closed project, a client with its own rate, a rate that changed and one still to start, approved
  time waiting to be billed, and an inactive client and member.

## Not built yet

These are deliberately left for later. The domain events above and the design leave room for them:

- Expenses on invoices
- Fixed-price milestones
- Multi-currency
- Tax
- Invoice PDF
- Accounting export

Authentication is also outside the current scope: the `X-Actor` header only labels audit entries and the
people who submit, approve and bill.

## Requirements

- Node.js 22 or later, with npm

## Build, run and test

From the repository root:

```bash
npm install
npm run build
npm test
npm start
```

`npm test` runs the unit and integration tests; `npm run test:unit` and `npm run test:integration` run one
group, and `npm run typecheck` checks the types of the source and the tests. `npm run dev` starts the API
from the TypeScript sources without a build.

The API listens on `http://localhost:5091`. On start-up it applies the migrations in `drizzle/` to a SQLite
file named `timebill.db` in the current folder, then loads the seed data if the database is empty. Delete
the file to start over.

Settings are read from environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `5091` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on |
| `DATABASE_PATH` | `timebill.db` | SQLite database file |
| `SEED_SAMPLE_DATA` | `true` | Load sample data into an empty database |
| `LOG_LEVEL` | `info` | Log level (`fatal`, `error`, `warn`, `info`, `debug`) |

To add a migration after changing `src/infrastructure/persistence/schema.ts`:

```bash
npm run db:generate
```

## Example requests

The ids refer to the seed data in a new database: members 1 to 5 are `M-001` to `M-005`; projects are 1 `WEB`,
2 `AUDIT`, 3 `SUP` and 4 `ROLL`. Timesheet 10 is submitted and invoice 3 is a draft.

```bash
TODAY=$(date -u +%F)
START=$(date -u -d "40 days ago" +%F)

# Budgets, and who still has to hand in this week
curl http://localhost:5091/api/projects
curl http://localhost:5091/api/timesheets/missing

# Log two hours for a member and hand in the week
curl -X POST http://localhost:5091/api/time-entries -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d "{\"memberId\":2,\"projectId\":3,\"date\":\"$TODAY\",\"hours\":2,\"note\":\"Printer queue\"}"
curl -X POST http://localhost:5091/api/timesheets/13/submit -H "X-Actor: user1"

# Reject it with a reason, and approve another week
curl -X POST http://localhost:5091/api/timesheets/13/reject -H "X-Actor: user2" -H "Content-Type: application/json" \
     -d '{"reason":"Please split this over two projects"}'
curl -X POST http://localhost:5091/api/timesheets/10/approve -H "X-Actor: user2"

# The rate of a consultant for client 2 today
curl "http://localhost:5091/api/roles/2/rate?clientId=2"

# What is still to be billed, what an invoice would look like, and the invoice
curl http://localhost:5091/api/unbilled
curl "http://localhost:5091/api/projects/1/invoice-preview?from=$START&to=$TODAY"
curl -X POST http://localhost:5091/api/invoices -H "X-Actor: user2" -H "Content-Type: application/json" \
     -d "{\"projectId\":1,\"from\":\"$START\",\"to\":\"$TODAY\"}"

# Issue a draft, and see everything that happened to it
curl -X POST http://localhost:5091/api/invoices/3/issue -H "X-Actor: user2"
curl "http://localhost:5091/api/audit?entityType=Invoice&entityId=3"
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/clients` | List (`search`, `isActive`, paging) |
| GET | `/api/clients/{id}` | One client |
| POST | `/api/clients` | Create (`code`, `name`) |
| PUT | `/api/clients/{id}` | Rename (`name`) |
| POST | `/api/clients/{id}/activate`, `/deactivate` | Change the active flag |
| GET | `/api/roles` | List with rate cards (`search`, paging) |
| GET | `/api/roles/{id}` | One role with its rate card |
| GET | `/api/roles/{id}/rate` | The rate for a client on a date (`clientId`, optional `date`) |
| POST | `/api/roles` | Create (`code`, `name`) |
| PUT | `/api/roles/{id}` | Rename (`name`) |
| POST | `/api/roles/{id}/rates` | Add a rate (`hourlyRate`, `effectiveFrom`, optional `effectiveTo`, `clientId`) |
| DELETE | `/api/roles/{id}/rates/{rateId}` | Remove a rate that has not started |
| GET | `/api/members` | List (`search`, `roleId`, `isActive`, paging) |
| GET | `/api/members/{id}` | One member |
| POST | `/api/members` | Create (`code`, `name`, `email`, `roleId`, optional `dailyLimit`) |
| PUT | `/api/members/{id}` | Change a member |
| POST | `/api/members/{id}/activate`, `/deactivate` | Change the active flag |
| GET | `/api/projects` | List with budgets (`search`, `clientId`, `status`, paging) |
| GET | `/api/projects/{id}` | One project with its budget |
| POST | `/api/projects` | Create (`code`, `name`, `clientId`, `budgetHours`, optional `alertPercent`) |
| PUT | `/api/projects/{id}` | Change the name, budget and alert percentage |
| POST | `/api/projects/{id}/close`, `/reopen` | Change the status |
| GET | `/api/projects/{id}/invoice-preview` | What an invoice would bill (`from`, `to`) |
| GET | `/api/time-entries` | List (`memberId`, `projectId`, `from`, `to`, `billable`, `invoiced`, `status`, paging) |
| GET | `/api/time-entries/{id}` | One entry |
| POST | `/api/time-entries` | Log time (`memberId`, `projectId`, `date`, `hours`, optional `billable`, `note`) |
| PUT | `/api/time-entries/{id}` | Change an entry within its week |
| DELETE | `/api/time-entries/{id}` | Remove an entry |
| GET | `/api/timesheets` | List (`memberId`, `status`, `weekFrom`, `weekTo`, paging) |
| GET | `/api/timesheets/missing` | Active members who did not hand in a week (optional `week`, any date in it) |
| GET | `/api/timesheets/{id}` | One week with hours per day and its entries |
| POST | `/api/timesheets/{id}/submit`, `/withdraw`, `/approve` | Change the status |
| POST | `/api/timesheets/{id}/reject` | Send back (`reason`) |
| GET | `/api/invoices` | List (`projectId`, `clientId`, `status`, `from`, `to`, paging) |
| GET | `/api/invoices/{id}` | One invoice with its lines and entry ids |
| POST | `/api/invoices` | Make a draft (`projectId`, `from`, `to`) |
| POST | `/api/invoices/{id}/issue` | Give it a number and make it final |
| POST | `/api/invoices/{id}/discard` | Discard a draft (`reason`) |
| GET | `/api/unbilled` | Approved work not billed yet (optional `to`) |
| GET | `/api/audit` | Audit entries (`entityType`, `entityId`, `action`, `actor`, `from`, `to`, paging) |

Errors use problem details:

- `400` for invalid input, with field errors, and for unreadable bodies or query values.
- `404` for unknown records.
- `409` for invalid status changes, with a `code`, and for duplicates and stale updates.
- `422` for broken business rules, with a `code` such as `daily_limit_exceeded`, `timesheet_approved`,
  `project_closed`, `nothing_to_bill` or `rate_missing`.

## Project layout

```
src/
  domain/          Rate cards, timesheets, budgets, billing and invoices
  application/     Use cases, request validation, paging, DTOs, repository ports
  infrastructure/  Drizzle schema and repositories, change tracking with audit, events, seed data
  api/             Fastify routes, error mapping, settings, server start-up
drizzle/           Generated SQL migrations
test/
  unit/            Rates, budgets, timesheets, billing and validation rules, no database
  integration/     The HTTP API against an in-memory SQLite database, including concurrent requests
```

The calculations live in plain functions and classes without database access. Routes only read the request
and call an application service. Times come from a `Clock`, so tests use a manual clock.

## License

Released under the MIT License. See [LICENSE](LICENSE).

# Operant ERP

An AI-powered, multi-tenant ERP for small businesses: a versioned JSON API and the web app that uses it. Its
AI assistant, Ask, answers questions typed in plain words with the matching records. Solo portfolio project. Source-available, not
open source (see [Licence](#licence)).

## For recruiters and hiring managers

**What it is.** A business system for small companies, an API and its web app: inventory, warehouses and storage
locations, purchasing and goods receipts, sales orders, shipments, invoices, returns and credit notes,
customers, suppliers, reorder suggestions, data exports, an audit trail, and user and role management. Each
business gets its own workspace, and PostgreSQL itself keeps one workspace's rows out of another's queries.
The API is built in PHP on Symfony 7.4, API Platform 4 and PostgreSQL 17; the web app in TypeScript on Next.js and React.

**What works today.** The API serves 135 operations. They include signing in, inviting a new user by email, password reset by emailed
link, roles and permissions with separation-of-duty rules, and the order-to-invoice and purchase-to-receipt
flows. `contracts/reference/README.md` leads to every operation. Email is sent by a background worker through a queue. Locally, every message lands in a mail catcher,
not a real inbox.

The web app, in `frontend/`, calls the API through its own server rather than from the browser. It has screens for
signing in and passwords; an overview of what to reorder; items, stock on hand, stock movements, counts and moves;
warehouses and their storage locations; suppliers, purchase orders and goods receipts; customers, sales orders, orders
to pick, shipments, invoices, returns and credit notes; and users, roles, the audit log and settings. To try it, see
"Run the web app" below.

**The AI assistant.** Ask opens from the top bar of the web app. It answers questions about what to reorder, how much of an item is
on hand, what is on the way from suppliers and what is still to ship. The language model only chooses what to look up: the
application reads the records and writes the answer. Ask reads with its own database login, which can only read, inside the
asker's workspace, and only what the asker may see. The question goes to an outside service; the records and the answer don't.
In the last test before release the model chose the right lookup for 20 of 20 questions it had not been tried on before.
Ask is switched off until you set it up.

**What is not built.**

- **Forecasting.** Ask looks things up. It doesn't predict sales or stock, and it can't create or change a record.
- **A way to create a workspace.** There is no supported way to create a workspace or its first owner. For trying the
  system locally there is a demo workspace; see "Try the demo" below. The test suite creates its own workspaces.
- **Hosting.** There is no public deployment.

**How the work was done.** Most features followed the same loop:

1. A written design covering architecture, security, data and user-facing behaviour.
2. An adversarial review whose only aim was to break that design.
3. A decision on anything the review left open, with its reason recorded.
4. The build. New checks are mutation-tested: the code is deliberately broken to prove the check fails.
5. A fresh run of the full test suite and the module-boundary check from a wiped database before the change
   is pushed.

Small fixes to code already shipped took a shorter path.

The designs, reviews and decisions are kept in a private design record. Code comments cite it by path (for
example `docs/API.md`) and by identifier (for example `G-12`); those documents are not in this repository.
Comments also use short labels such as ARCH, SEC, DATA, UX, PO, RED, LEAD and BE-LEAD, and words such as reviewer and
judge. They name the angle a design or review took (architecture, security, data, user experience, product, adversarial
review, build, final ruling), not people.

**Where to look first:**

| What | Path |
|---|---|
| The row-level security policy every workspace table gets | `backend/migrations/Version20260905000100.php` |
| How code is bound to one workspace inside the database | `backend/src/Platform/Tenancy/TenantContext.php` |
| The database logins and exactly what each may do | `infra/postgres/init/10-roles.sh`, `backend/src/Platform/Tenancy/SchemaManifest.php` |
| Tests that try to read or write across workspaces | `backend/tests/Tenancy/` |
| Module boundaries, enforced by a check | `backend/deptrac.yaml`, `backend/tests/Architecture/` |
| Permissions and separation of duties | `backend/src/Modules/UserManagement/Domain/PermissionCatalogue.php`, `SeparationOfDuty.php` |
| Safe retries for create requests | `backend/src/Platform/Http/Idempotency/` |
| Queued email: workspace stamping and the invitation sender | `backend/src/Platform/Messaging/`, `backend/src/Modules/UserManagement/Infrastructure/Messaging/` |
| The web app's own server: the sealed session and the calls to the API | `frontend/src/lib/bff/server/` |
| Every API operation, who may call it and how it is refused | `contracts/reference/README.md` |

## For engineers

### Stack

| Layer | Choice (versions as locked in `backend/composer.lock`, `frontend/package-lock.json` and `infra/docker-compose.yml`) |
|---|---|
| Language | PHP 8.4.1 or later |
| Framework | Symfony 7.4, API Platform 4.3, Doctrine ORM 3, Doctrine Migrations |
| Database | PostgreSQL 17, behind PgBouncer 1.23 in transaction pooling mode |
| Queue and mail | Symfony Messenger on Redis 7.4; Symfony Mailer; Mailpit as the local mail catcher |
| Auth | Signed access tokens (`firebase/php-jwt`), Argon2id password hashing |
| Web app | Next.js 16.4, React 19, TypeScript 5.9 |
| Tests | PHPUnit 13 against a real database; Deptrac for module boundaries; Vitest for the web app |
| Local infrastructure | Docker Compose: `postgres`, `pgbouncer`, `redis`, `mailpit` |

### Layout

The backend is a modular monolith. Each business area is a module under `backend/src/Modules/`:

```
backend/src/
  Modules/
    Analytics  AuditLog  Customers  Inventory  Purchasing
    Sales  Suppliers  UserManagement  Warehouses
  Platform/       tenancy, security, HTTP conventions, messaging, runtime guards
  SharedKernel/   value objects and display helpers any module may use
backend/migrations/   Doctrine migrations, run by the schema owner only
backend/tests/        Api, Tenancy, Auth, Architecture, Security, Messaging, Runtime, ...
contracts/            the published API spec and reference, generated from the code
frontend/             the web app: src/app holds its pages, test/ its tests, e2e/ the browser tests
infra/                Compose file, PgBouncer config, database role bootstrap
.github/              the docs-free CI job and its two scripts (see Checks)
```

A module is split into layers: `ApiResource`, `Application`, `Infrastructure`, and where needed `Domain`,
plus `Contract` and `Port` (under `Application/`). `backend/deptrac.yaml` lists every allowed edge between
layers and modules, and the check rejects anything it does not list. Modules call each other only through
another module's `Contract` or `Port` layer. The AI module, `Ai`, reads the database through one class and reaches
the network through one other.

### Run it locally

**You need:**

- PHP 8.4.1 or later. The locked PHPUnit 13 and Doctrine Migrations bundle refuse older versions.
- PHP built with Argon2 support: `php -r 'var_dump(defined("PASSWORD_ARGON2ID"));'` must print `true`.
- PHP extensions: `pdo_pgsql`, `redis`, `bcmath`, `ctype`, `iconv`, plus the common ones Symfony and PHPUnit
  need (`mbstring`, `dom`, `xml`, `xmlwriter`, `tokenizer`). `pdo_pgsql` and `redis` are the ones most often
  missing; check with `php -m`.
- Composer.
- Docker with Compose.
- `git`, `make` and `openssl`.
- For the web app only: Node.js 20.19 or a later 20, 22.12 or a later 22, or 24 and up, with npm.
- Free host ports for Postgres, PgBouncer, Redis and Mailpit. The defaults are in `.env.infra.example`. If you
  change one in `.env.infra`, change it too in every connection URL that uses it: Postgres in `.env` and
  `.env.test`; PgBouncer in `.env`, `.env.test` and `.env.worker`; Redis in `.env`; Mailpit's SMTP port in
  `.env.worker`.
- The checkout in a directory your Docker engine shares with its VM. The stack bind-mounts
  `infra/postgres/init` and the PgBouncer config; Colima shares only your home directory by default, and
  Docker Desktop only the paths in its file-sharing settings. A clone under `/tmp` gets empty mounts, so the
  database logins are never created.

The `Makefile` uses the Docker context `colima`. If yours differs, run `docker context ls` and pass it on
every command, for example `make DOCKER_CONTEXT=default up`.

Every published port listens on `127.0.0.1` only.

In zsh, the default shell on macOS, run `setopt interactive_comments` before pasting the commands below; without it, zsh passes the
`# ...` notes to the command as arguments.

**1. Create the settings files.**

```sh
make env    # copies .env.example, .env.infra.example, .env.test.example, .env.worker.example and .env.demo.example
```

The five files are split by who may read them. `.env.infra` is read by Docker Compose and the `Makefile`, never by
the application, and holds every password the database needs to set itself up. `.env` is read by the application.
`.env.test` holds the schema owner's connection, used by the test suite, the migrations, `make reset` and
`make demo-seed`, and the mail worker's connection, used by the tests. `.env.worker` is read only by the mail worker.
`.env.demo` holds the demo's password and is needed only for the demo (step 5).
The API refuses to serve requests if it can see the owner's or the worker's database login.

**2. Replace every `CHANGE_ME_` placeholder.** The one in `.env.demo` can wait until step 5. Never commit the filled-in
files; they are gitignored. Some names are the start of longer ones, so replace `CHANGE_ME_APP_SECRET` before
`CHANGE_ME_APP`, and `CHANGE_ME_AUTHLOG` before `CHANGE_ME_AUTH`.

- **Passwords.** Each password placeholder (`CHANGE_ME_APP`, `CHANGE_ME_AI`, `CHANGE_ME_AUTH`,
  `CHANGE_ME_AUTHLOG`, `CHANGE_ME_RATELIMIT`, `CHANGE_ME_WORKER`, `CHANGE_ME_OWNER`, `CHANGE_ME_REDIS`,
  `CHANGE_ME_SUPERUSER`) appears in `.env.infra` and in every connection URL that uses it. Generate one value
  per placeholder with `openssl rand -hex 24` (hex is safe inside a URL) and replace **every** occurrence of
  that placeholder with it. As a cross-check:
  - the five logins the API uses → `APP_DATABASE_URL` and `APP_DIRECT_DATABASE_URL`,
    `AI_DATABASE_URL`, `AUTH_DATABASE_URL`, `AUTHLOG_DATABASE_URL`, `RATELIMIT_DATABASE_URL` in `.env`;
  - the schema owner → `DATABASE_URL` in `.env.test`;
  - the mail worker → `WORKER_DATABASE_URL` in both `.env.test` and `.env.worker`;
  - Redis → `MESSENGER_TRANSPORT_DSN` in `.env`;
  - the bootstrap superuser → `.env.infra` only.
- **Keys in `.env`.** Generate each of `AUTH_TOKEN_SIGNING_KEY`, `AUTH_EMAIL_HASH_KEY` and
  `AUTH_CREDENTIAL_MAC_KEY` with `openssl rand -base64 32`, and `APP_SECRET` with `openssl rand -hex 32`.
  `AUTH_CREDENTIAL_MAC_KEY` must be base64 of at least 32 bytes; with a shorter or invalid key nobody can sign
  in. Leave `AUTH_CREDENTIAL_MAC_KEY_ID` and `AUTH_CREDENTIAL_MAC_KEY_PREVIOUS` empty locally.
- **Ask, only if you want it.** It stays off with `AI_PROVIDER=none`. To switch it on, set `AI_PROVIDER=cloudflare`,
  `AI_PROVIDER_ACCOUNT` and `AI_PROVIDER_TOKEN` (a Cloudflare token that may use Workers AI and nothing else), and list the
  sign-in codes of the workspaces it may answer in under `AI_WORKSPACES`, for example `demo`. The Ask button then
  appears in the web app's top bar for people whose role allows it. Each question typed there is sent to Cloudflare, so use it with demo data only. `.env.example` says what else to know.

`make env` prints which files still contain placeholders.

**3. Install, build the database, run the checks.**

```sh
cd backend && composer install && cd ..
cd backend/tools/deptrac && composer install && cd ../../..   # Deptrac is a separate project; the suite runs it too
make reset      # destroys the volumes, starts the containers, creates the logins, runs every migration
make test       # the full PHPUnit suite; it can take tens of minutes on a laptop
make deptrac    # module boundary check
```

`composer install` and `make reset` regenerate `backend/config/reference.php`, which is tracked; `git status`
shows it modified. The next test run (`APP_ENV=test`) writes it back; or `git checkout backend/config/reference.php`.

After every `git pull`, run both `composer install` commands again, and `npm ci` in `frontend` if you use the web app: packages change too.

`make reset` should end by printing `N migrations executed`. If it prints "Already at the latest version"
instead, the database it reset is not the one the suite uses. Stop and check your Docker context.
`make reset` prints each migration's SQL; the last lines are the ones to read.

If `make reset` stops at `assert-clean-database` with a connection error, run `docker logs erp_postgres`. A
line `ignoring /docker-entrypoint-initdb.d/*` means the init scripts were not mounted (see "You need");
`password authentication failed` means the passwords in `.env.test` and `.env.infra` differ, or the volume was
created with older ones (run `make reset` again).

**4. Optional: the mail worker.**

```sh
make worker        # consumes the mail queue for up to an hour, then exits
make worker-loop   # the same, restarted whenever it exits
```

Mail the worker sends goes to Mailpit. Its inbox is at `http://127.0.0.1:58025` with the default ports. Invitation and
password-reset links open `/reset-password` at the address in `APP_PUBLIC_URL` (`.env.worker`), a page of the web app
(step 6).

**5. Optional: try the demo.**

The demo is local only. It uses the same database as the tests, so trying it replaces the test data, and going back to
the tests replaces the demo.

```sh
# in .env.demo (make env created it) set DEMO_PASSWORD: 12 or more characters; the file is never committed
# in .env.infra add or set the line DB_PURPOSE=demo, then:
make reset         # the purpose takes effect only now: it is written into the new database once, when it is created
make demo-seed     # one workspace "demo", its eight built-in roles and an owner, owner@example.com
make serve         # in a second terminal: the API on http://127.0.0.1:8000
make worker-loop   # in a third terminal: sends the invitation emails to Mailpit
make demo-populate # seven more people and some business data, made through the API
make demo-walkthrough                       # one line per step, including the refusals
make demo-seed WORKSPACE=demo-b             # optional: a second workspace, for the isolation step below
make demo-walkthrough DEMO_ARGS=--isolation # the same walk, ending with a read across workspaces: the database hides the row, so the API answers 404
```

If port 8000 is taken, pass another one to the three commands that call or serve the API, for example
`make serve API_PORT=8001`, and the same for `make demo-populate` and `make demo-walkthrough`. In step 6, use it in
`ERP_API_BASE_URL`.

Every demo person signs in with the password from `.env.demo`; it is never printed. `make demo-populate` adds the
people through the API the way a new colleague is added (an invitation email, then a password), reading the
invitations from Mailpit itself, then gives them their roles and fills the workspace with warehouses, items,
suppliers, customers, purchase and sales orders and a paid invoice, each made by the person whose job it is. One
purchase order is five days late and one is due in five days, counted from the day you run it, so after five days both
are late. It runs once per seeded workspace. Vic's pending Finance role proposal lapses after 14 days, so an older demo
shows it as expired.

`make demo-walkthrough` signs the people in and prints one line per step: a purchase order raised by the buyer,
approved by the purchasing manager and received by the warehouse operator; a sale confirmed, shipped, invoiced and
paid. Between them come the refusals, each checked for its exact answer: a viewer cannot raise an order, a buyer cannot
approve one, nor can the person who raised it, an admin cannot give someone two jobs that must stay apart nor hand out a
role that needs the owner, sales cannot record a payment, and nobody can ship more stock than a location holds. It can be
run again; each run adds documents, and the stock in location A-01 grows by 6.

Every sign-in comes from 127.0.0.1, so the demo's people share one sign-in budget: about 100 attempts per 15 minutes for
the workspace, roughly a dozen walkthroughs. If `DEMO_PASSWORD` is wrong, the script stops at the first refused sign-in.
After ten wrong attempts, that person cannot sign in for 15 minutes. The demo commands refuse unless the database was created with `DB_PURPOSE=demo`, and `make test`
refuses while `.env.infra` says `demo`, so the tests never wipe the demo by accident. To go back to the tests, set
`DB_PURPOSE=gate` (or remove the line) and run `make reset`.

**6. Optional: run the web app.**

The web app needs the API running and a workspace to sign in to, so do step 5 first, up to `make demo-populate`, and
leave `make serve` running. In another terminal, from the repository root:

```sh
cd frontend
npm ci
cat > .env.local <<EOF
ERP_API_BASE_URL=http://127.0.0.1:8000
APP_PUBLIC_ORIGIN=http://localhost:3000
BFF_SESSION_KEY=local:$(openssl rand -base64 32 | tr '+/' '-_')
EOF
npm run build
npm run start -- -H localhost -p 3000
```

The build downloads the fonts, so it needs a network connection. Open `http://localhost:3000` in a Chromium-based browser and sign in to the workspace `demo` as `owner@example.com` with
the password from `.env.demo`. The other demo people sign in the same way; the Users screen lists their addresses, and
each sees only what their role allows. Use `localhost`, not `127.0.0.1`: the app refuses changes sent from any address
but `APP_PUBLIC_ORIGIN`. To use another port, change it in `APP_PUBLIC_ORIGIN`, in `APP_PUBLIC_URL` and in the start command. The session cookie is marked `Secure`, and a browser that does not accept one over plain HTTP on
`localhost` cannot stay signed in. `.env.local` is gitignored; its session key encrypts that cookie.

Emailed links open the web app at `APP_PUBLIC_URL` in `.env.worker`, which must be the same address as `APP_PUBLIC_ORIGIN`; the example
files already agree with the commands above. If you change it, restart `make worker-loop`. The web app runs only on your own machine:
it refuses an API or a public address that is not local.

**7. Optional: run the browser tests.**

These run in Chromium against the app from steps 5 and 6: signing in and out; the acceptance scenarios for purchasing, from
raising an order to restoring one; selling, shipped in two parts, then invoiced and paid; and the refusals, on the page, by
the API and across workspaces. They need the second workspace too. With `make serve` and the web app running, from the
repository root:

```sh
make demo-seed WORKSPACE=demo-b                        # once, if step 5 did not
(cd frontend/e2e && npm ci && npx playwright install chromium)   # once
make e2e-run
```

Each run adds its own records to the demo and resets nothing. Fill the demo again before you show it or test by hand. A
failed run leaves screenshots, the error and, except for signing in, the browser's messages in `~/.cache/erp-e2e/last-run`.
The web app must be on port 3000. On a Mac the run refuses on battery, where slowness looks like failure;
`E2E_ANY_POWER=1` runs it anyway. It stops after ten failures, so what it lists then isn't everything that is broken. To run
one test: `make e2e-run E2E_ARGS='-g "PUR-1.a"'`.
Not covered yet: Ask, invitations and password resets, returns and credit notes, exports other than purchase orders,
suppliers and customers, settings, other browsers, phone widths and keyboard-only use.

### Checks

A change is pushed only when both of these pass, run from a wiped database:

- `make test`: the full PHPUnit suite, run against real PostgreSQL through PgBouncer.
- `make deptrac`: zero violations against the declared module edges.

A change to the web app must also pass `npm run check` in `frontend/` (generated files, colour contrast, lint, types and
the Vitest suite) and `npm run build`.

Contract tests that compare the code against the private design record are skipped without it, so a clone of
this repository runs fewer checks than the project is held to.

A subset of the PHPUnit suite runs on GitHub Actions for each push to this repository: the tests that compare the
code with the private design record skip there, and the run lists them. It is not the project's gate, which runs
locally with those documents present. Each run's result and its list of skipped tests are on the repository's
Actions tab.

### Tenancy model

All workspaces share one schema. Every workspace table has a `tenant_id` column, has row-level security
enabled and forced, and carries the policy
`tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid` for both reads and writes. If the
setting is missing, the comparison is null and no rows match.

Code that reads or writes workspace data runs inside `TenantContext` (sign-in's credential lookup does the same on its own login). It opens a transaction and sets
`app.tenant_id` with `set_config(..., true)`, which scopes the setting to that transaction. It refuses to
switch workspace inside a transaction and refuses to join a transaction it did not open. Because the setting
dies with the transaction, PgBouncer's shared connections cannot carry one workspace into the next request.
Locally, PgBouncer runs with one server connection per login, so consecutive requests share a database
connection and a leak would show up in the tests.

Once someone is signed in, every request takes its workspace from the signed access token, never from a
header, query string or request body. Signing in and asking for a password link name the workspace in the
request body, since no token exists yet.

Mail queued by a signed-in user (an invitation) carries its workspace in a stamp the worker checks, not in the
message body. A password-reset request is queued before anyone has signed in, so it names the workspace in its
payload and the worker looks the workspace up again.

Apart from the bootstrap superuser, which only runs the container's setup script, every database login is
created `NOSUPERUSER NOBYPASSRLS`, including the schema owner. Migrations run as that separate owner login,
which never serves a request.

Isolation **between** workspaces is enforced by the database. Rules **inside** a workspace (permissions,
separation of duties, confirmation by the owner) are enforced by the application and its tests.

## Licence

Copyright 2026 Dexter Loor.

This repository is **source-available, not open source.** It is licensed under the
[PolyForm Strict License 1.0.0](LICENSE), together with a separate
[evaluation permission](EVALUATION-PERMISSION.md) that lets an individual build and run it solely
to assess the author's skills and work. No business, production or commercial use, and no
redistribution, is permitted.

This project is **not accepting contributions** (issues and pull requests may be closed without review).

## About this repository's history

This repository is an export of a private repository. The licence text has been normalised across all
commits to the current licence; no version of this code was published before this export. Author email
addresses have been mapped to a GitHub no-reply address. The first commit was created by GitHub when the
repository was set up and still names GitHub as its committer.

Commit IDs quoted in code comments refer to the original private repository; commit IDs quoted in commit
messages have been mapped to this repository's IDs.

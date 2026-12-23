# MySQL report history and Active Directory setup

The application saves statement analysis summaries and audit records to MySQL. The uploaded PDFs and transaction rows are not stored. Apply [`schema.sql`](./schema.sql) to the `statement_analyzer` database before using report history.

Copy the repository's `.env.example` to `.env.local` and set `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_USER`, and `MYSQL_PASSWORD` for the WAMP MySQL service. The password variable must exist, but may be empty only when the local MySQL account has no password. Prefer a dedicated MySQL account over `root`. Restart Next.js after changing these values; the report API runs in the Next.js server and does not use `ml-service/.env` or its `DATABASE_URL`.

Users must pass AD authentication and have an active, pre-provisioned row in MySQL `users`. Administrators add those local records from the Admin Console; the app does not auto-create users during login or report saving.

## Configure AD sign-in

Copy `.env.example` to `.env.local` and configure `LDAP_URL`, `LDAP_BASE_DN`, `LDAP_BIND_DN`, `LDAP_BIND_PW`, and `AD_EMAIL_DOMAIN`. These variables must be available to the Next.js server only; do not prefix them with `NEXT_PUBLIC_`.

Use `LDAP_URL=ldaps://...:636` or `LDAP_URL=ldap://...:389` with StartTLS enabled; do not disable TLS for LDAP. For LDAP URLs, the route upgrades the connection with StartTLS before either service-account or user credentials are sent. Install the organization's trusted directory TLS certificate on the application server and allow the server to reach the domain controller. The bind account should have read-only permission to search the configured base DN. The route includes the AD host/base-DN/service-account-name defaults from the supplied integration; set `LDAP_*` values explicitly when your environment differs.

Also set `AD_SESSION_SECRET` to a random value of at least 32 bytes (for example, generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`). It signs an eight-hour, HTTP-only session cookie. Since there is no session database yet, signing out clears the browser cookie but cannot revoke a copied cookie before it expires. AD authentication is required, and the matching account must also be active in the MySQL `users` table. Database roles and suspension status are checked at sign-in and for administrator actions.

For local development only, `DEV_AUTH_BYPASS=true` enables a **Continue without AD** button that signs in as a local developer account. The endpoint refuses this mode whenever `NODE_ENV=production`; keep the setting false or unset for deployed environments.

## Run the application

Install dependencies with `npm install`, then run `npm run dev`. The AD domain controller must be reachable from the Next.js server, not merely from the user's browser. Use HTTPS in deployed environments so the AD password and HTTP-only session cookie are protected in transit.

Put credentials only in a secret manager or local, untracked `.env.local`; never commit them or print them in logs.

## Database setup

Run [`schema.sql`](./schema.sql) using MySQL Workbench or the MySQL command-line client. The application does not create or migrate tables automatically. Grant the application account only the privileges required on `statement_analyzer`.
If the database tables were created before `credit_score` was added, apply this once before starting the app:

```sql
ALTER TABLE statement_analyzer.users
  ADD COLUMN credit_score INT NOT NULL DEFAULT 650;
```

Skip this migration if `users.credit_score` already exists.

The first administrator must be inserted manually because the admin console is protected. Use the actual AD `sAMAccountName`, directory email, and display name:

```sql
INSERT INTO statement_analyzer.users
  (ad_username, email, display_name, role, status)
VALUES
  ('your_sAMAccountName', 'you@example.com', 'Your Name', 'admin', 'active');
```

For an existing row, promote it with `UPDATE statement_analyzer.users SET role = 'admin', status = 'active' WHERE ad_username = 'your_sAMAccountName';`. Sign in with that AD account; the Admin Console can then provision other AD usernames. Provisioning does not create AD accounts or passwords.

The report API stores filenames, file hashes, reconciliation totals, integrity indicators, and a compact analysis summary. It does not store uploaded statement files or transaction rows. Passwords are never persisted.

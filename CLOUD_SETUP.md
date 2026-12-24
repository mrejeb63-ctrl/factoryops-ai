# FactoryOps AI — Supabase cloud setup and validation

This guide enables optional cloud synchronization. It does not require sharing a password, service-role key, or database secret with anyone.

## 1. Create the Supabase project

1. Create a project in your own Supabase account.
2. Choose a strong database password and keep it in your password manager.
3. In **Project Settings → API**, copy the Project URL and the public anon/publishable key.
4. Never use the service-role/secret key in FactoryOps AI, a browser, an Android APK, or GitHub Actions variables prefixed with `VITE_`.

## 2. Apply the database schema

1. Open **SQL Editor** in Supabase.
2. Open the repository's root `schema.sql`.
3. Paste the complete file into a new SQL query and run it.
4. Confirm the query completes without errors. The schema enables Row Level Security (RLS), tenant-scoped record policies, role-based writes, restricted membership creation, and automatic record update timestamps.

Re-running the schema is designed to refresh the listed policies and timestamp trigger. Review any custom policies or triggers in an existing project before applying changes.

## 3. Configure GitHub Actions variables

In the GitHub repository, open **Settings → Secrets and variables → Actions → Variables** and add:

| Variable | Value |
|---|---|
| `VITE_SUPABASE_URL` | Your Supabase Project URL |
| `VITE_SUPABASE_ANON_KEY` | Your public anon/publishable key |

These are public client configuration values, not passwords. Do not add a service-role key. Re-run the **Build and deploy FactoryOps AI** workflow after adding the variables; the mobile workflow also reads them on its next build.

## 4. Configure authentication URLs

In Supabase **Authentication → URL Configuration**:
- Set the Site URL to `https://mrejeb63-ctrl.github.io/factoryops-ai/`.
- Add that same URL to the allowed redirect URLs.
- If using a custom domain later, add its exact HTTPS URL too.

Use a strong password and enable email confirmation if required by your operating policy. Configure SMTP before relying on production sign-up emails; default provider limits may be restrictive.

## 5. Validate before importing factory data

Use two separate test accounts and two separate companies. Use dummy data only.

- Account A creates Company A and adds a dummy BOM record.
- Account B creates Company B and adds a different dummy record.
- Confirm A cannot see B's company or records, and B cannot see A's.
- In Company A, test roles by changing membership through a trusted administrative process: viewer cannot create/update/delete; operator can create/update but cannot delete; manager can create/update/delete; admin can manage company ownership-level tasks supported by the app.
- Sign out and sign back in; verify cloud records remain available.
- Export the test records, then test importing them back without creating unintended duplicates.
- Confirm record changes update the `updated_at` timestamp.

Do not test role changes by editing membership directly from the browser. The current MVP intentionally does not include invitations or a member-administration screen.

## 6. Backup and recovery

Before business-critical use, configure Supabase database backups/PITR according to your plan and retention needs. Export important FactoryOps data regularly as an additional recovery copy. A spreadsheet export is not a substitute for a tested database restore.

Perform a restore drill into a separate test project before relying on backups. Record the recovery point and recovery time achieved.

### In-app logical backup and restore

Open **Settings → Data Backup & Recovery**.

1. Select **Export full JSON backup**. In cloud mode, the app reads all records in the active company in pages before creating the file. In local mode, it exports the records stored in that browser profile.
2. Store the downloaded JSON file in an approved, access-controlled location outside the device (for example, company-managed OneDrive/SharePoint with restricted access). The file may contain production, supplier, quality, cost or employee-related information.
3. To recover records, sign in to the intended destination workspace, open **Restore JSON backup**, select a FactoryOps JSON backup and confirm the destination. Restore creates new record IDs and assigns the active company ID; it does not trust or reuse the source company ID.
4. Existing records are not deleted or overwritten. Exact matching records (module, title, status, date, value, notes and details) are skipped. The app reports imported and skipped/invalid counts. If a cloud batch fails partway through, the message reports how many records were inserted before the failure; rerun the restore to skip matching rows already inserted.
5. Test restore first in a separate test workspace. A successful download is not proof that a full disaster-recovery exercise has succeeded.

The JSON file is a **logical export of FactoryOps `records` only**. It does not contain Supabase Auth users, company membership rows, SQL schema/policies, Storage objects, other database tables or point-in-time database state. It is not a replacement for a provider database backup. Excel export is a convenience report and is not the canonical restore format.

### Supabase Free plan and off-site protection

Supabase Free does not provide scheduled daily database backups. Free projects can also be paused after a period of inactivity. For business-critical use, check the current Supabase plan and official backup/restore documentation, then select a paid backup/PITR option if the required recovery point and retention cannot be met by manual exports.

Minimum operating routine until managed database backups are enabled:
- Export the FactoryOps JSON backup after significant data imports or at the end of each working day.
- Keep at least two dated copies in a company-approved off-device location, with access restricted to authorized personnel.
- Periodically restore a copy into a separate test workspace and record the test date, record counts, and any errors.
- Separately arrange database-level backups for schema, authentication and membership data; the in-app file does not cover them.

## 7. Release boundaries

Cloud mode is optional. If the two GitHub variables are absent, the application uses browser-local storage; data will not synchronize between devices. A successful build does not prove RLS isolation or backup recovery. Complete the tests above before loading confidential supplier, customer, employee, pricing, or production information.

FactoryOps AI currently has no in-app invitation/member administration, automated backup scheduler, or full audit-trail interface. These remain separate development items.


## 8. High-volume workbook import — current application path

The application stores the BOM master and Usage transactions separately from the small operational `records` table:
- `bom_lines`: one row per BOM component line, including the complete original AX row in `source_payload`.
- `usage_lines`: one row per Usage transaction, including all original Usage columns in `source_payload`.

Before using the bulk import screens, run the latest complete `schema.sql` in Supabase SQL Editor. It is additive and creates the Usage table and its tenant-scoped access policies. The app imports in batches and reads the tables in pages. If an import is interrupted, repeat the same upload: rows are upserted by their generated source line key rather than blindly appended.

Use **BOM Lines → Import BOM** for the refreshed AX BOM workbook and **Usage → Upload usage** for the monthly Usage workbook. Original source columns are preserved alongside normalized fields for calculations. Existing source rows absent from a later file are retained for review and are not automatically deleted.

Large imports require a signed-in Supabase workspace. Browser-local mode is intended only for small test data and is not suitable for the full 332k-line BOM workbook.

## 9. AX BOM master workbook integration — future Microsoft 365 connection

The operational source is one final refreshed Excel table produced by AX through Power Query. Keep the existing workbook and query structure as the master source.

### Intended operating sequence

1. Refresh the AX Power Query workbook in Excel using **Refresh All**.
2. Save the workbook to its existing OneDrive / SharePoint location and wait for the cloud save to complete.
3. In FactoryOps AI, connect to that workbook through Microsoft Graph using a Microsoft Entra ID application and delegated sign-in.
4. FactoryOps AI downloads the latest saved workbook, reads the single final table, validates its headers and rows, and displays a preview.
5. On confirmation, synchronize rows using a stable line key and content hash. New and changed rows are upserted; unchanged rows are skipped.
6. Rows absent from a later source snapshot are marked inactive / missing for review, not automatically deleted.
7. Each run is logged in `bom_sync_runs`; the complete original AX row is preserved in `bom_lines.source_payload`.

### Canonical BOM template

The BOM import template now uses these 20 standard columns, in this order:

`Module`, `BOM`, `Part number`, `Product name`, `Product group`, `Product classification`, `Sub product group`, `Product type`, `Unit`, `Production status`, `Quantity`, `Exchange rate`, `Production line`, `Approval status`, `Validation status`, `Validation date`, `Master BOM`, `Blocking status`, `PRICE`, `Currency`.

AX-specific columns are retained in the raw source payload rather than discarded. The stable line key must be confirmed from the actual AX table (ideally a unique BOM-line ID or a combination including BOM, item and line sequence). Do not assume BOM + part number is unique until verified.

### Microsoft 365 security and deployment requirements

The browser integration must use Microsoft Entra ID delegated authentication and Microsoft Graph read-only file permissions (for example, Files.Read with the minimum tenant scope permitted). Do not put a Microsoft client secret, refresh token, or Supabase service-role key in frontend code or GitHub Pages variables. The Entra application must be configured for a Single Page Application redirect URI matching the deployed FactoryOps URL. Tenant policy may require an administrator to approve consent.

The first integration phase will be user-initiated **Connect / Select workbook / Preview / Synchronize**. Automatic background synchronization can be added later using a secured server-side process; a static GitHub Pages app cannot safely hold Microsoft refresh credentials or run scheduled jobs while the browser is closed.

### Database migration

The schema now creates tenant-isolated `bom_lines` and `bom_sync_runs` tables with RLS. Apply the updated complete `schema.sql` in Supabase SQL Editor before enabling the synchronization UI. This is an additive migration and does not delete the existing `records` table or its data.

# Mebelero

Mebelero is a Russian-language furniture storefront and order workspace. Customers configure furniture and follow their orders. Managers prepare quotes and reserve stock, technologists maintain specifications and release orders to production, and administrators manage assignments, catalog publication and audit history.

## Run locally on macOS

Install the [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0) for your processor (Arm64 for Apple Silicon, x64 for Intel). In Terminal, from this checkout, run

```sh
./start-mac.sh
```

The first build restores the PDFsharp package. Open [the local storefront](http://localhost:8080/). The same catalog, accounts, database schema and automatic demo seed are used on both platforms. The macOS server uses the system SQLite library and embeds a system font in generated PDFs. Stop with Ctrl+C. To choose a different port, run `./start-mac.sh 8081`. To isolate demo data, set `MEBELERO_DATA` before launch.

With PowerShell 7 and the Xcode command-line tools installed, run `pwsh -File tests/role-flows.ps1` for the isolated integration suite, including a check of Cyrillic text in the generated PDFs.

## Run locally on Windows

Use Windows PowerShell 5.1 on a Windows installation with .NET Framework and `winsqlite3.dll`. From the repository root, run

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start.ps1
```

Open [the local storefront](http://localhost:8080/). The first run creates the SQLite database and seeds the demonstration catalog and accounts. The launcher compiles the C# sources at startup. The frontend runs directly in the browser. Stop the server with Ctrl+C. Pass `-Port 8081` to the script to use a different port.

| Demo role | Email |
| --- | --- |
| Customer | client@mebelero.test |
| Manager | manager@mebelero.test |
| Technologist | tech@mebelero.test |
| Administrator | admin@mebelero.test |

All four local demo accounts use `mebelero-demo`. The listener binds to localhost. `MEBELERO_DEMO=0` disables demo sign-in and the additional sample orders. The initial seed still creates demo identities. Public hosting requires a separate deployment and account-provisioning plan.

## Storage and project layout

| Path | Purpose |
| --- | --- |
| `Shop.cs` | HTTP routes, authorization, workflow rules, SQLite schema, initialization and queries |
| `RevisionPdf.cs` | PDF generation for order document revisions |
| `public/` | Browser application, styles and catalog images |
| `staff-guide.txt` | Role-filtered instructions shown in the staff workspace |
| Root PDF, CSV, JPG and GLB files | Sample specifications, calculations and furniture visuals |
| `tests/role-flows.ps1` | Isolated integration tests using a separate data directory and port |
| `AGENTS.md` | Maintenance instructions, access rules and performance considerations |

The default runtime directory is `data/`. It contains the database and uploaded files. To use another directory, set `$env:MEBELERO_DATA` to its absolute path before starting the server. Back up the whole directory after stopping the server so that uploaded files and SQLite WAL state belong to the same snapshot. A fresh checkout creates its own demo data.

## Verify a change

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tests\role-flows.ps1
```

The suite starts its own server, exercises the guest and four authenticated roles, and removes its temporary database. Coverage includes inventory reservation and reversal, pricing and approval, production handoff, document revisions, staff-only guides, private comments, search permissions and the closed-order retention rule.

## Performance characteristics

SQLite uses WAL, foreign keys and indexes for order ownership, staff assignments and event history. Catalog products and their active-product variants are fetched in two queries. Status-filtered orders and the chronological audit feed have dedicated indexes. Staff search uses pages of 25 orders.

The server currently serializes API work on one shared database connection. The catalog, board and full CSV export can still materialize large result sets. Before expanding beyond a local instance, benchmark these paths with representative data, concurrent readers and writes. See [AGENTS.md](AGENTS.md) for query-plan checks and the constraints on changing connection handling.

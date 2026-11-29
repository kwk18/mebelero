# Актуальность инструкций рабочего кабинета

При изменении пользовательского процесса, формы, ролей, видимости данных, статусов или навигации в том же изменении обновляйте соответствующую главу staff-guide.txt. Укажите аудиторию главы в квадратных скобках. Проверьте /#/guide от лица гостя, клиента и сотрудников. Гостям и клиентам раздел и API инструкций недоступны. Общие главы видны всем сотрудникам, остальные выдаются сервером только указанным ролям.

Правила переходов задаются в Shop.cs в массиве flows. Кнопки карточки используют действия из API заказа, а таблица инструкции — данные /api/guide. Не дублируйте матрицу в интерфейсе или тексте руководства. При изменении перехода проверяйте разрешённое и запрещённое действия через сервер, а также результат перехода.
# Project maintenance

Start with README.md for the runtime and test commands. Keep the storefront and staff-facing copy in Russian. Use Shop.cs as the source of truth for authorization, order scope and status transitions. Keep the existing API response shapes compatible with public/app.js. Preserve published document versions, stock accounting and the optimistic order version check when changing workflows.

The macOS launcher builds portable/Mebelero.csproj against .NET 10. Keep platform code in portable/ and retain compatibility with the Windows PowerShell launcher. Run the role-flow suite on both paths after changing serialization, database access, passwords or PDF output.

## Working with large databases

- Use a separate MEBELERO_DATA directory for fixtures and benchmarks. Keep database files, uploaded customer documents, session data and local secrets out of Git.
- Inspect query plans with SQLite EXPLAIN QUERY PLAN on representative row counts. Check manager and technologist scopes as well as the administrator view. For list changes, compare result counts, ordering, latency and rows returned with the old query.
- Apply access rules, filters and pagination in SQL. Keep large document bodies and model assets out of list responses. Batch related lookups and index the actual filters, joins and sort order. Check the cost of additional indexes on writes.
- The current single connection uses connection-local temporary audit triggers and actor information. Moving to concurrent connections requires per-connection initialization, request isolation, atomic writes and tests that verify audit attribution under concurrency.
- For larger deployments, prioritize bounded catalog and board responses, seek pagination for deep histories and incremental CSV export. Measure median and p95 latency with concurrent traffic before choosing a database migration or caching layer.
- Apply schema upgrades to existing stores with idempotent DDL or recorded migrations. Exercise both fresh initialization and upgrade from a populated fixture. Run tests/role-flows.ps1 after changing SQL, permissions or status handling.


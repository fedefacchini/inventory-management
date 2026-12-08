# Implementation: Inventory CSV Export

**Mode**: default | **Date**: 2026-12-08 | **Status**: Complete

## 1. Changes (4 files)
**Created**: `client/src/utils/csv.js` - `escapeCsvValue`, `toCsv`, `downloadCsv` (RFC 4180 quoting, formula-injection guard, UTF-8 BOM)
**Modified**: `client/src/views/Inventory.vue` - Export CSV button in card header, `exportCsv()` exporting `filteredItems`
**Modified**: `client/src/locales/en.js`, `ja.js` - `inventory.exportCsv`, `inventory.noItemsToExport`

## 2. Quality
**Tests**: No frontend test runner in repo. CSV util checked via Node (commas, quotes, nulls, `=` prefix). E2E via Playwright: download of 32 rows matching "32 SKUs", status sort order preserved, button disabled on zero-match search, button/input heights aligned. `npm run build` passes.
**Security**: Cells starting with `= + - @` are prefixed with `'` to prevent spreadsheet formula injection.

## 3. Decisions
**Client-side export**: Built from `filteredItems` | Why: respects warehouse/category filters, search and sort without a new endpoint | Alt: backend `/api/inventory/export`
**Raw USD numbers**: Unit Cost / Total Value as `toFixed(2)` without symbol | Why: spreadsheet-friendly; table's JPY display does not convert values (pre-existing bug)

## 4. Handoff
**Run**: `/epcc-commit` when ready
**Blockers**: None
**TODOs**: Pre-existing - Inventory table shows `¥` with unconverted USD values; Total Value uses browser-locale separators.

# Build a tiny spreadsheet, 1 December 2026

Entry for the make.fun bounty [tiny-spreadsheet-01-run-20261201](https://make.fun/bounty/tiny-spreadsheet-01-run-20261201).

## Run

```
node --experimental-strip-types main.ts
```

Reads each `iNNN/workbook.txt` under the input directory, evaluates the
cells (formulas, ranges, SUM/AVERAGE/MIN/MAX/ABS/ROUND/IF/CONCAT, errors,
circular references) and writes `iNNN/values.txt` under the output directory.

## Notes

- Node.js 22 built-ins only; no third-party dependencies; no network.
- Deterministic output: the same workbook always yields the same values.txt.
- Total repository size is kept under the 8192-byte cap.

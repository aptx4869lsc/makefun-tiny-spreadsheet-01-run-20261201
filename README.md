# Build a tiny spreadsheet, 1 December 2026

Entry for the make.fun bounty [tiny-spreadsheet-01-run-20261201](https://make.fun/bounty/tiny-spreadsheet-01-run-20261201).

## Run

```
node --experimental-strip-types main.ts
```

Reads each `iNNN/workbook.txt` under the input directory, evaluates the
cells (formulas, ranges, SUM/AVERAGE/MIN/MAX/ABS/ROUND/IF/CONCAT, errors,
circular references), and writes `iNNN/values.txt` under the output
directory with one `REF=value` line per cell, sorted by column then row.

Deterministic: the same input always produces the same output bytes.

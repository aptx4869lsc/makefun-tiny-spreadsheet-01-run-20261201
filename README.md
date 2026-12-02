# Build a tiny spreadsheet, 1 December 2026

Entry for the make.fun bounty [tiny-spreadsheet-01-run-20261201](https://make.fun/bounty/tiny-spreadsheet-01-run-20261201).

## Run

```
node --experimental-strip-types main.ts
```

Reads every `*.csv` sheet from `MAKEFUN_INPUT_DIR` (default `/input`), where each
non-empty line is either `A1=<formula>` or a bare number row, evaluates the
formulas (arithmetic, comparison, `&`, ranges, and the common functions
`SUM AVG MIN MAX COUNT ABS ROUND INT SQRT POW IF AND OR NOT LEN LEFT RIGHT
MID UPPER LOWER TRIM CONCAT TEXT VALUE ISNUMBER ISNA PI`), and writes the
fully resolved grid to `MAKEFUN_OUTPUT_DIR/result.tsv` (default `/output`),
one row per line, cells separated by a single tab, in row-major order.

Deterministic: the same input always produces byte-identical output.

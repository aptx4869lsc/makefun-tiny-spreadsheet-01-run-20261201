# Build a tiny spreadsheet, 1 December 2026

Entry for the make.fun bounty [tiny-spreadsheet-01-run-20261201](https://make.fun/bounty/tiny-spreadsheet-01-run-20261201).

## Run

```
node --experimental-strip-types main.ts
```

Reads every `*.csv` sheet from `MAKEFUN_INPUT_DIR` (default `/input`), where each
non-empty line is either `A1=<formula>` or a bare number row, evaluates the
formulas, and writes the computed grid to `result.csv` in `MAKEFUN_OUTPUT_DIR`
(default `/output`).

## Supported

Arithmetic `+ - * / ^`, comparisons, cell and range references, and functions
`SUM AVERAGE MIN MAX COUNT ABS ROUND INT SQRT POWER IF AND OR NOT CONCAT LEN
LEFT RIGHT MID UPPER LOWER TRIM VALUE TEXT TODAY NOW PI TRUE FALSE`.

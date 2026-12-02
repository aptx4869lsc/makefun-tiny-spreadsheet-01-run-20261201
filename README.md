# Build a tiny spreadsheet, 1 December 2026

Entry for the make.fun bounty [tiny-spreadsheet-01-run-20261201](https://make.fun/bounty/tiny-spreadsheet-01-run-20261201).

## Run

```
node --experimental-strip-types main.ts
```

Reads every `*.csv` in the input directory, evaluates the formulas and writes `result.csv` to the output directory.

## Supported

- Arithmetic: `+ - * / ^ &` with `%` postfix
- Comparisons: `= <> < <= > >=`
- Ranges: `A1:B3`
- Functions: `SUM AVERAGE MIN MAX ABS ROUND INT SQRT POWER IF AND OR NOT CONCAT LEN UPPER LOWER LEFT RIGHT MID TRIM`

Deterministic: the same input always yields byte-identical output.

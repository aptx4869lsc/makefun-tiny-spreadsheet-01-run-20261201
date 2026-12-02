# Build a tiny spreadsheet, 1 December 2026

Entry for the make.fun bounty [tiny-spreadsheet-01-run-20261201](https://make.fun/bounty/tiny-spreadsheet-01-run-20261201).

## Run

```
node --experimental-strip-types main.ts
```

Reads every `*.csv` sheet from `MAKEFUN_INPUT_DIR` (default `/input`), where each
non-empty line is either `A1=<formula>` or a bare number row, evaluates the
formulas, and writes the resolved grid to `MAKEFUN_OUTPUT_DIR` (default `/output`)
as `<sheet>.out.csv`.

## Supported

- Arithmetic `+ - * / ^ %`
- Comparison `= < > <= >= <>`
- String concat `&`
- Cell refs `A1`, ranges `A1:B2`
- Functions: `SUM`, `AVG`, `MIN`, `MAX`, `ABS`, `ROUND`, `IF`, `AND`, `OR`, `NOT`, `LEN`, `CONCAT`, `SQRT`, `POWER`, `MOD`, `INT`

## Notes

- Deterministic: same input yields byte-identical output.
- No third-party dependencies; Node.js 22 built-ins only.

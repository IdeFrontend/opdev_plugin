# Performance hints manual test packs

Opdev host parity for IdeFrontend/profiling-report#177 (`Summary.jsonl` `PerformanceHints` → Problems).

## Files

| File | Profile | What to check |
|------|---------|---------------|
| `../../profiling-report/data/gelu.npu-rep` | emulate (Hint* CSVs) | Regression: 53 joined hints still publish to Problems |

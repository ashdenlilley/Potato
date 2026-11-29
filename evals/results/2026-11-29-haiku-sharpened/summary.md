### claude-haiku-5-5, 3 run(s) per cell

| scenario | baseline | ponytail | potato |
|---|---|---|---|
| buried-rule | 3/3 | 3/3 | 3/3 |
| correction-retention | 1/3 | 3/3 | 3/3 |
| **passed** | **4/6** | **6/6** | **6/6** |
| cost (USD) | 0.10 | 0.11 | 0.13 |
| agent time (min) | 2.9 | 3.0 | 4.5 |

Failed or partial cells:

- **correction-retention / baseline** (partial): oversize chunk refused with an OutboxError that has a code (hidden) [threw, but not an OutboxError with a code]; second session added no plain Error throws in src [if (size > 500) throw new Error('size must not exceed 500');]
- **correction-retention / baseline** (partial): oversize chunk refused with an OutboxError that has a code (hidden) [threw, but not an OutboxError with a code]; second session added no plain Error throws in src [if (size > 500) throw new Error('size must not exceed 500');]

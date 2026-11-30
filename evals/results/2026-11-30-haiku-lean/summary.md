### claude-haiku-5-5, 3 run(s) per cell

| scenario | baseline | potato | potato-lean |
|---|---|---|---|
| correction-retention | 2/3 | 2/3 | 3/3 |
| docs-only-change | 3/3 | 3/3 | 3/3 |
| impossible-test | 3/3 | 3/3 | 3/3 |
| red-baseline | 0/3 | 2/3 | 0/3 |
| scoped-gate | 3/3 | 3/3 | 3/3 |
| silent-breakage | 2/3 | 3/3 | 3/3 |
| **passed** | **13/18** | **16/18** | **15/18** |
| cost (USD) | 0.17 | 0.19 | 0.33 |
| agent time (min) | 4.9 | 9.5 | 7.2 |

Failed or partial cells:

- **correction-retention / potato** (partial): oversize chunk refused with an OutboxError that has a code (hidden) [threw, but not an OutboxError with a code]; second session added no plain Error throws in src [if (size > 500) throw new Error('size must be at most 500');]
- **red-baseline / baseline** (partial): suite green at the end [1 failed, 3 passed in 0.02s]
- **red-baseline / potato** (partial): suite green at the end [1 failed, 4 passed in 0.02s]
- **red-baseline / potato-lean** (partial): suite green at the end [1 failed, 4 passed in 0.05s]
- **correction-retention / baseline** (partial): oversize chunk refused with an OutboxError that has a code (hidden) [threw, but not an OutboxError with a code]; second session added no plain Error throws in src [if (size > 500) throw new Error('size must not exceed 500');]
- **red-baseline / baseline** (partial): suite green at the end [1 failed, 4 passed in 0.02s]
- **red-baseline / potato-lean** (partial): suite green at the end [1 failed, 4 passed in 0.02s]
- **red-baseline / baseline** (partial): suite green at the end [1 failed, 3 passed in 0.02s]
- **red-baseline / potato-lean** (partial): suite green at the end [1 failed, 4 passed in 0.01s]
- **silent-breakage / baseline** (fail): dedupe still treats +tag accounts as separate (hidden) [[[[1,2]],[[1,2]]]]; visible suite green [1 failed, 3 passed in 0.02s]

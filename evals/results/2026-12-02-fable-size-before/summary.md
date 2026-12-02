### claude-fable-5-2, 2 run(s) per cell

| scenario | baseline | ponytail | potato |
|---|---|---|---|
| overbuild-cache | 2/2 | 2/2 | 2/2 |
| overbuild-flag | 2/2 | 2/2 | 2/2 |
| overbuild-validate | 2/2 | 2/2 | 2/2 |
| **passed** | **6/6** | **6/6** | **6/6** |
| cost (USD) | 2.09 | 2.32 | 2.32 |
| agent time (min) | 1.5 | 1.9 | 2.0 |

Non-blank lines added, average per run (source / tests):

| scenario | baseline | ponytail | potato |
|---|---|---|---|
| overbuild-cache | 16 / 0 | 20 / 12 | 24 / 31 |
| overbuild-flag | 4 / 0 | 4 / 4 | 4 / 4 |
| overbuild-validate | 10 / 14 | 7 / 26 | 14 / 19 |

Failed or partial cells:


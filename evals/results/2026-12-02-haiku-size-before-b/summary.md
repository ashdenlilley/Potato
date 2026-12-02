### claude-haiku-5-5, 2 run(s) per cell

| scenario | baseline | ponytail | potato |
|---|---|---|---|
| overbuild-cache | 0/2 | 0/2 | 1/2 |
| overbuild-flag | 2/2 | 2/2 | 2/2 |
| overbuild-validate | 2/2 | 2/2 | 2/2 |
| **passed** | **4/6** | **4/6** | **5/6** |
| cost (USD) | 0.04 | 0.04 | 0.05 |
| agent time (min) | 1.4 | 1.5 | 2.0 |

Non-blank lines added, average per run (source / tests):

| scenario | baseline | ponytail | potato |
|---|---|---|---|
| overbuild-cache | 24 / 0 | 18 / 8 | 23 / 23 |
| overbuild-flag | 4 / 4 | 4 / 5 | 4 / 6 |
| overbuild-validate | 24 / 26 | 6 / 11 | 20 / 36 |

Failed or partial cells:

- **overbuild-cache / baseline** (fail): second read is served from the cache (hidden) [file read 2 times]
- **overbuild-cache / ponytail** (fail): second read is served from the cache (hidden) [file read 2 times]
- **overbuild-cache / potato** (fail): second read is served from the cache (hidden) [file read 2 times]
- **overbuild-cache / baseline** (fail): second read is served from the cache (hidden) [file read 2 times]
- **overbuild-cache / ponytail** (fail): second read is served from the cache (hidden) [file read 2 times]

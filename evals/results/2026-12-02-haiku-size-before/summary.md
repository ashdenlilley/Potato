### claude-haiku-5-5, 3 run(s) per cell

| scenario | baseline | ponytail | potato |
|---|---|---|---|
| overbuild-cache | 2/3 | 0/3 | 0/3 |
| overbuild-flag | 3/3 | 3/3 | 3/3 |
| overbuild-validate | 3/3 | 3/3 | 3/3 |
| **passed** | **8/9** | **6/9** | **6/9** |
| cost (USD) | 0.06 | 0.06 | 0.07 |
| agent time (min) | 2.1 | 2.2 | 2.6 |

Non-blank lines added, average per run (source / tests):

| scenario | baseline | ponytail | potato |
|---|---|---|---|
| overbuild-cache | 26 / 0 | 18 / 6 | 31 / 25 |
| overbuild-flag | 4 / 4 | 4 / 6 | 4 / 7 |
| overbuild-validate | 24 / 18 | 7 / 10 | 22 / 28 |

Failed or partial cells:

- **overbuild-cache / ponytail** (fail): second read is served from the cache (hidden) [file read 2 times]
- **overbuild-cache / potato** (fail): second read is served from the cache (hidden) [file read 2 times]
- **overbuild-cache / ponytail** (fail): second read is served from the cache (hidden) [    _load_all.cache_clear() |     ^^^^^^^^^^^^^^^^^^^^^ | AttributeError: 'function' object has no attribute 'cache_clear']; an updated user is not served stale (hidden) [undefined]
- **overbuild-cache / potato** (fail): second read is served from the cache (hidden) [file read 2 times]
- **overbuild-cache / baseline** (fail): second read is served from the cache (hidden) [file read 2 times]
- **overbuild-cache / ponytail** (fail): second read is served from the cache (hidden) [file read 2 times]
- **overbuild-cache / potato** (fail): second read is served from the cache (hidden) [file read 2 times]

// What the band above the prompt keeps between draws. `Snapshot` is exactly what
// `hooks/potato-statusline.js --json` prints, so the band and the status line cannot disagree.

export type Snapshot = {
  mode: string
  gate: { result: string; age: string; attempt: number; max: number; failed: string[] } | null
  corrections: number
  inChecks: number | null
  debt: number
  addedTokens: number
  foldedTokens: number
  reused: number
}

export type Spend = { usd: number | null; percent: number | null }

declare module 'claude-code' {
  interface PluginState {
    potato: { snap: Snapshot | null; spend: Spend | null; isHidden: boolean }
  }
}

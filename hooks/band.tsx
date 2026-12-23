import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Snapshot, Spend } from '../types'

// The band above the prompt: the state of trust and what it is costing, where the eye already is.
// It computes nothing itself. Potato's facts come from the same script the status line runs
// (`potato-statusline.js --json`); the session's cost and context fill come from the engine.

const snap = atom({ plugin: 'potato', key: 'snap' } as const, null)
const spend = atom({ plugin: 'potato', key: 'spend' } as const, null)
const isHidden = atom({ plugin: 'potato', key: 'isHidden' } as const, false)

const COMMAND = 'potato-band'

type Part = { text: string; color?: string; dimColor?: boolean }
const COLOR: Record<string, string | undefined> = { green: 'green', unchecked: 'yellow', idle: undefined }
const BUTTONS = ' [ Review ][ Trim ][ Hide ]'.length

// 1234 -> "1.2k"
const compact = (n: number): string =>
  n < 1000 ? String(n) : n < 100000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n / 1000)}k`

async function refresh($: EngineInterface): Promise<void> {
  try {
    const [id, cwd, usage] = await Promise.all([$.session.id(), $.session.cwd(), $.session.usage()])
    const now: Spend = { usd: usage.cost?.usd ?? null, percent: usage.context.percent ?? null }
    await update($, spend, () => now)
    const ran = await $.process.run(['node', `${$.plugin.root}/hooks/potato-statusline.js`, '--json'], {
      stdin: JSON.stringify({ session_id: id, cwd }),
      timeoutMs: 3000,
    })

    if (ran.exitCode === 0) {
      const next = JSON.parse(ran.stdout) as Snapshot
      await update($, snap, () => next)
    }
  } catch {
    // The band is a view: a refresh that fails leaves the last one on screen.
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: COMMAND, description: 'Show or hide the potato band above the prompt' })
    const started = await next(e)
    await refresh($)

    return started
  })

  on('command.run', { command: COMMAND }, async $ => {
    const hidden = !(await read($, isHidden))
    await update($, isHidden, () => hidden)

    return { text: hidden ? `Potato band hidden. /${COMMAND} shows it again.` : 'Potato band shown.' }
  }).catch(() => ({ text: 'The potato band could not be switched.' }))

  // The gate runs as the turn ends, so that is when the facts move.
  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    await refresh($)

    return done
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, snap)

    if (e.props.hasSurvey || s === null || s.mode === 'off' || (await read($, isHidden))) {
      return next(e)
    }

    const { Box, Button, Text } = $.ui.resolve(e)
    const cost = await read($, spend)
    const pct = cost?.percent == null ? null : Math.round(cost.percent)
    const room = e.props.bodyColumns
    const size = (parts: Part[]): number => parts.reduce((n, p) => n + p.text.length, 0)

    const open: Part[] = [
      s.corrections > 0 && { text: ` · ${s.corrections} correction${s.corrections > 1 ? 's' : ''} open`, color: 'yellow' },
      s.debt > 0 && { text: ` · ${s.debt} debt`, color: 'yellow' },
    ].filter(p => p !== false)
    const label: Part = { text: 'potato ', dimColor: true }
    const gate: Part = { text: s.gate.text, color: COLOR[s.gate.result] ?? 'red' }
    // Long check names give way, so that what is open stays on the row.
    const names = s.gate.failed.join(', ')
    const left = Math.max(12, room - size([label, gate, ...open]) - 2)
    const failing: Part[] = names ? [{ text: `: ${names.length > left ? `${names.slice(0, left - 1)}…` : names}`, color: 'red' }] : []

    const own = [
      s.addedTokens ? `+${compact(s.addedTokens)}` : '',
      s.foldedTokens ? `−${compact(s.foldedTokens)} folded` : '',
    ].filter(Boolean)
    const row: Part[] = [label, gate, ...failing, ...open]
    const add = (text: string | false, style: Omit<Part, 'text'> = {}): void => {
      if (text && size(row) + text.length <= room) row.push({ text, ...style })
    }

    // Most useful first: each is drawn only if it fits in what is left.
    add(pct !== null && ` · ctx ${pct}%${pct >= 80 ? ' high' : ''}`, { color: pct === null || pct < 60 ? undefined : pct >= 80 ? 'red' : 'yellow' })
    add(cost?.usd != null && ` · $${cost.usd.toFixed(2)}`)
    const hasButtons = size(row) + BUTTONS <= room
    const facts = hasButtons ? room - BUTTONS : room
    for (const text of [
      ` · mode ${s.mode}`,
      own.length > 0 && ` · potato ${own.join(' ')} tok`,
      s.reused > 0 && ` · ${s.reused} run${s.reused > 1 ? 's' : ''} reused`,
      s.inChecks !== null && ` · ${s.inChecks}% in checks`,
    ])
      if (text && size(row) + text.length <= facts) add(text, { dimColor: true })

    return (
      <Box>
        <Text wrap="truncate">
          {row.map(({ text, ...style }) => (
            <Text {...style}>{text}</Text>
          ))}
        </Text>
        {hasButtons ? <Text> </Text> : null}
        {hasButtons ? <Button key="review" label="Review" onPress={() => void $.prompt.submit({ text: '/potato:review' })} /> : null}
        {hasButtons ? <Button key="trim" label="Trim" onPress={() => void $.prompt.submit({ text: '/potato:trim' })} /> : null}
        {hasButtons ? <Button key="hide" label="Hide" onPress={() => update($, isHidden, () => true)} /> : null}
      </Box>
    )
  })
}

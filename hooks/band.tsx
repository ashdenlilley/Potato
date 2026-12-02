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
    const g = s.gate
    const pct = cost?.percent == null ? null : Math.round(cost.percent)
    const own = [
      s.addedTokens ? `+${compact(s.addedTokens)}` : '',
      s.foldedTokens ? `−${compact(s.foldedTokens)} folded` : '',
    ].filter(Boolean)

    return (
      <Box>
        <Text dimColor>potato {s.mode} · </Text>
        {g === null ? (
          <Text dimColor>gate idle</Text>
        ) : g.result === 'green' ? (
          <Text color="green">✓ green {g.age}</Text>
        ) : (
          <Text color="red">
            ✗ {g.result === 'released' ? `handed back red ${g.age}` : `red ${g.attempt}/${g.max}`}
            {g.failed.length > 0 ? ` ${g.failed.join(', ')}` : ''}
          </Text>
        )}
        {cost?.usd == null ? null : <Text> · ${cost.usd.toFixed(2)}</Text>}
        {pct === null ? null : <Text color={pct >= 80 ? 'red' : pct >= 60 ? 'yellow' : undefined}> · ctx {pct}%</Text>}
        {own.length > 0 ? <Text dimColor> · potato {own.join(' ')} tok</Text> : null}
        {s.reused > 0 ? <Text dimColor> · {s.reused} run{s.reused > 1 ? 's' : ''} reused</Text> : null}
        {s.corrections > 0 ? (
          <Text color="yellow">
            {' '}
            · {s.corrections} correction{s.corrections > 1 ? 's' : ''} open
          </Text>
        ) : null}
        {s.inChecks === null ? null : <Text> · {s.inChecks}% in checks</Text>}
        {s.debt > 0 ? <Text color="yellow"> · {s.debt} debt</Text> : null}
        <Text> </Text>
        <Button key="review" label="Review" onPress={() => void $.prompt.submit({ text: '/potato:review' })} />
        <Button key="trim" label="Trim" onPress={() => void $.prompt.submit({ text: '/potato:trim' })} />
        <Button key="hide" label="Hide" onPress={() => update($, isHidden, () => true)} />
      </Box>
    )
  })
}

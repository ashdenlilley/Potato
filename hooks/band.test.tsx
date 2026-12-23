import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

// The band draws what `potato-statusline.js --json` prints and what the engine says the session costs.
// Each hook here stands for the engine beneath the plugin.

const BAND = {
  plugin: 'potato',
  component: 'AbovePrompt',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 4, bodyColumns: 160, scroll: { offset: 0, bodyRows: 4 }, view: {} },
} as const

const SNAP = {
  mode: 'gate',
  gate: { result: 'green', text: '✓ green 2m', failed: [] as string[] },
  corrections: 1,
  inChecks: 71,
  debt: 2,
  addedTokens: 1300,
  foldedTokens: 12000,
  reused: 1,
}

// The engine beneath the plugin, answering with these facts.
const engine = (on: Parameters<TestBody>[1], snap: typeof SNAP) => {
  on('command.register', () => ({ value: { command: 'potato-band' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: '/' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000, percent: 41.4 }, rateLimits: [], cost: { usd: 4.126 } } }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify(snap), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
}
const at = (bodyColumns: number) => ({ ...BAND, props: { ...BAND.props, bodyColumns } })

test('a wide band shows the gate, open items, the cost and what potato itself added and folded', async ($, on) => {
  engine(on, SNAP)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(at(180))

  // The first Text is the whole row; the coloured parts are inside it.
  expect((await ui.find({ type: 'Text' }))?.text).toBe(
    'potato ✓ green 2m · 1 correction open · 2 debt · ctx 41% · $4.13 · mode gate · potato +1.3k −12.0k folded tok · 1 run reused · 71% in checks',
  )

  await ui.press({ key: 'hide' })
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('at 80 columns the row keeps the gate, the failing check and open items, and fits', async ($, on) => {
  engine(on, { ...SNAP, gate: { result: 'red', text: '✗ red 2/5', failed: ['integration tests for the billing service', 'types'] } })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(at(75))
  const row = (await ui.find({ type: 'Text' }))?.text ?? ''

  expect(row).toMatch(/^potato ✗ red 2\/5: integration tests.*… · 1 correction open · 2 debt$/)
  expect(row.length).toBeLessThanOrEqual(75)
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('with no session facts yet the band stays out of the way', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })

  const ui = await $.ui.mount(BAND)

  expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
  await ui.unmount()
})

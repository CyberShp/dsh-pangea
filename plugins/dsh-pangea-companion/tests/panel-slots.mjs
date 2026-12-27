// The panel fixtures emulate React's useState order. Derive the affected
// slots by name so removing an unrelated form cannot seed a different hook.
import { readFileSync } from 'node:fs'
const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
const panel = source.slice(source.indexOf('function PangeaPanel('))
const hooks = [...panel.matchAll(/^      const \[(\w+), .*?\] = React\.useState\(/gm)]
export const panelSlot = Object.fromEntries(hooks.map((match, index) => [match[1], index]))

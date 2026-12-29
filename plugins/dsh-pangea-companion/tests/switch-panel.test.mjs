import assert from 'node:assert/strict'
import test from 'node:test'
import { switchPanel, switchPanelCss } from '../src/switch-panel.js'

const ports = (prefix, n) => Array.from({ length: n }, (_, i) => prefix + (i + 1))
const layout = [...ports('25GE1/0/', 48), ...ports('100GE1/0/', 8)]

function draw(names, model) {
  const device = { name: 'SW', model, ports: names.map((name, id) => ({
    name, id: 'p' + id, link: id % 2 ? 'up' : 'down', switchObserved: { localPortId: 'LLDP-' + id },
  })) }
  const before = structuredClone(device)
  const h = (type, props, ...children) => ({ type, ...props, children: children.flat() })
  const panel = switchPanel(h, device, (port, label) => h('button', { port, label }))
  const banks = panel.children.filter(node => node.className === 'swp-bank')
  const buttons = banks.map(bank => bank.children.find(node => node.className === 'swp-ports').children)
  assert.equal(new Set(banks.map(bank => bank['data-bay'])).size, banks.length)
  assert.deepEqual(device, before)
  assert.equal(buttons.flat().length, names.length)
  for (const port of device.ports) assert.equal(buttons.flat().filter(btn => btn.port === port).length, 1)
  return { panel, banks, buttons, labels: buttons.map(row => row.map(btn => btn.label)) }
}

test('明确 CE 型号且端口吻合时，按两组 12×2 和两组 2×2 排布，上奇下偶', () => {
  for (const model of ['CE6865-48S8CQ-EI', 'CE6865E-48S8CQ']) {
    const { panel, banks, buttons, labels } = draw(layout.toReversed(), model.toLowerCase())
    assert.equal(panel['data-profile'], model)
    assert.deepEqual(banks.map(bank => bank['data-rate']), ['25GE', '25GE', '100GE', '100GE'])
    assert.deepEqual(banks.map(bank => bank.style['--swp-cols']), [12, 12, 2, 2])
    assert.ok(banks.every(bank => bank.style['--swp-rows'] === 2))
    assert.deepEqual(labels.map(group => group.filter((_, i) => !(i % 2)).slice(0, 2)),
      [['1', '3'], ['25', '27'], ['1', '3'], ['5', '7']])
    assert.deepEqual(buttons.flat().map(btn => btn.port.name), layout)
  }
  assert.match(switchPanelCss, /grid-auto-flow:column/)
})

test('仅凭数量、型号相似或部分接口不推断机型，保留独立的 100GE 分组', () => {
  const model = 'CE6865-48S8CQ-EI'
  for (const [names, id] of [
    [layout, undefined], [layout, model + '-other'], [layout.slice(1), model],
    [[...layout.slice(0, 48), ...ports('100GE2/0/', 8)], model],
    [[...layout.slice(0, -1), '100GE1/0/9'], model],
  ]) {
    const { panel, banks } = draw(names, id)
    assert.equal(panel['data-profile'], 'generic')
    assert.ok(panel.children[0].children.includes('通用示意'))
    assert.equal(banks.at(-1)['data-rate'], '100GE')
  }
  assert.deepEqual(draw([], model).banks, [])
})

test('堆叠、子卡、拆分、缺号和手动端口保留实际编号及身份，不补口或重编号', () => {
  const { banks, labels } = draw(['10GE2/0/3', 'XGigabitEthernet1/0/10', '10GE1/0/02',
    '10GE1/1/3', '10GE1/1/0/8', '100GE1/0/1:3', '100GE1/0/1:1', '100GE1/0/2', '01', 'P1', 'wan'])
  const byGroup = Object.fromEntries(banks.map((bank, i) => [bank.children[0].children[0], labels[i]]))
  assert.deepEqual(byGroup, {
    '独立端口': ['01', 'P1', 'wan'], '10GE1/0/': ['02', '10'], '10GE1/1/': ['3'],
    '10GE1/1/0/': ['8'], '10GE2/0/': ['3'], '100GE1/0/ 拆分': ['1:1', '1:3'], '100GE1/0/': ['2'],
  })
})

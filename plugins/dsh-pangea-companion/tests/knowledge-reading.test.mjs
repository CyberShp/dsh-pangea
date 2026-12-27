import { test } from 'node:test'
import assert from 'node:assert/strict'
import { commandRows, knowledgeSections, renderKnowledge, renderCommands } from '../src/knowledge-reading.js'

const h = (type, props, ...children) => ({ type, props: props || {}, children: children.flat() })
const text = node => typeof node === 'string' ? node : node.children.map(text).join('')
const nodes = node => typeof node === 'string' ? [] : [node, ...node.children.flatMap(nodes)]
const tags = (node, tag) => nodes(node).filter(n => n.type === tag)
const inputs = 'request.lane、topo.paths.1.legs.0'
const commands = [
  '#1 topo.paths.1.legs.0 → loom query lane={request.lane}',
  '#2 解析 split(strip(#1), "|")',
  '#3 核对 eq(get(#2, 0), "idle")',
  '#4 预登记恢复（按下列顺序执行）',
  '  - topo.paths.1.legs.0 → loom unmap lane={request.lane}',
  '  - topo.paths.1.legs.0 → loom release lane={request.lane}',
  '#5 topo.paths.1.legs.0 → loom map lane={request.lane}',
  '输出 lane = request.lane',
  '输出 old = #2',
].join('\n')
const generated = ['## 输入', inputs, '## 命令与回显', commands].join('\n\n')

test('only the generated pair moves to the rule view, retaining surrounding chapters', () => {
  const intro = '# 集中式操作指南\n\n## 输入\n\n先确认环境。\n\n尚无真机验证。'
  const result = knowledgeSections([intro, generated].join('\n\n').replaceAll('\n', '\r\n'))
  assert.deepEqual(result, { overview: intro, inputs, commands, headings: ['集中式操作指南', '输入'] })
  const appendix = '## 附录\n\n```sh\n# literal comment\n```'
  const full = knowledgeSections([intro, generated, appendix].join('\n\n'))
  assert.equal(full.overview, intro + '\n\n' + appendix)
  assert.deepEqual(full.headings, ['集中式操作指南', '输入', '附录'])
  assert.equal(full.commands, commands)
  const spaced = knowledgeSections([intro, generated + '   ', '## 附件\n\n    # 保留空格  \n'].join('\n\n'))
  assert.equal(spaced.commands, commands + '   ')
  assert.equal(spaced.overview, intro + '\n\n## 附件\n\n    # 保留空格  \n')
})

test('unrelated chapters, malformed rules and fenced examples keep the entire original document', () => {
  for (const doc of [
    '## 输入\r\n\r\nrequest.x  \r\n',
    generated.replace(inputs, '需要登录，有效期 30 分钟。'),
    generated.replace(inputs, '    ' + inputs),
    generated.replace(commands, '```shell\n#1 echo sample\n```'),
    generated + '\n\n下面是一般说明。',
    '````md\n```\n' + generated + '\n````',
    '~~~markdown\n' + generated,
    generated.split('\n').map(line => '> ' + line).join('\n'),
    generated.split('\n').map(line => '    ' + line).join('\n'),
  ]) {
    const result = knowledgeSections(doc)
    assert.equal(result.overview, doc)
    assert.equal(result.inputs, '')
    assert.equal(result.commands, '')
  }
})

test('outline matches the rendered anchors, ignoring fences and numbered references', () => {
  const doc = [
    '# **切换**指南', '## `lane` 参数', '### 方法', '#### 方法', '#1 解析 x',
    '~~~js', '## 示例内标题', '~~~', '> ## 例外', '#2 记录 #1',
  ].join('\n')
  const { overview, headings } = knowledgeSections(doc)
  const view = renderKnowledge(h, overview, 'review')
  assert.equal(view.props.className, 'kl-markdown')
  assert.deepEqual(headings, ['切换指南', 'lane 参数', '方法', '方法', '例外'])
  const titles = nodes(view).filter(n => n.props.id)
  assert.deepEqual(titles.map(text), headings)
  assert.deepEqual(titles.map(n => n.type), ['h2', 'h3', 'h4', 'h4', 'h3'])
  assert.deepEqual(titles.map(n => n.props.id), headings.map((_, i) => 'review-' + i))
  assert.equal(tags(renderKnowledge(h, '# 默认'), 'h2')[0].props.id, 'doc-0')
  assert.equal(text(tags(view, 'pre')[0]), '## 示例内标题')
  assert.equal(text(tags(view, 'blockquote')[0]), '例外')
})

test('keeps list nesting, table cells, soft breaks and literal code', () => {
  const view = renderKnowledge(h, [
    '第一行', '第二行', '---', '3. **操作**', '   - `echo`', '   - 状态', '4. 读回', '',
    '| 字段 | 说明 |', '| :--- | ---: |', '| `a|b` | 分隔\\|符 |', '',
    '```text', '  **照抄**', '#1 x', '```',
  ].join('\n'))
  assert.equal(text(tags(view, 'p')[0]), '第一行\n第二行')
  assert.equal(tags(view, 'hr').length, 1)
  assert.equal(tags(view, 'ol')[0].props.start, 3)
  const list = tags(view, 'ul')[0]
  assert.equal(tags(view, 'li')[0].children.includes(list), true)
  assert.deepEqual(list.children.map(text), ['echo', '状态'])
  assert.deepEqual(tags(view, 'strong').map(text), ['操作'])
  assert.deepEqual(tags(view, 'code').map(text), ['echo', 'a|b', '  **照抄**\n#1 x'])
  assert.equal(nodes(view).find(n => n.props.className === 'kl-table').children[0].type, 'table')
  assert.deepEqual(tags(view, 'th').map(text), ['字段', '说明'])
  assert.deepEqual(tags(view, 'td').map(text), ['a|b', '分隔|符'])
})

test('commands retain original references, multiline recovery and unnumbered outputs in order', () => {
  const list = renderCommands(h, commands)
  assert.equal(list.type, 'ol')
  assert.equal(list.props.className, 'kl-commands')
  assert.deepEqual(list.children.map(n => n.props['data-kind']), ['send', 'parse', 'check', 'cleanup', 'send', 'output', 'output'])
  const restored = list.children.map(({ children: [number, label, code] }) => {
    assert.equal(number.props.className, 'kl-step')
    assert.equal(label.props.className, 'kl-kind')
    return [text(number), text(code)].filter(Boolean).join(' ')
  }).join('\n')
  assert.equal(restored, commands)
  const unknown = renderCommands(h, '提示\n#17 未知动作\n附加内容')
  assert.deepEqual(tags(unknown, 'code').map(text), ['提示', '未知动作\n附加内容'])
  assert.equal(text(unknown.children[1].children[0]), '#17')
})

test('raw HTML and Markdown links create no markup, URLs, handlers or active elements', () => {
  const sample = '<img src=x onerror=alert(1)>[说明](javascript:alert(2)) <https://example.org>'
  for (const view of [renderKnowledge(h, sample), renderCommands(h, '#1 解析 ' + sample)]) {
    assert.ok(text(view).includes(sample))
    for (const n of nodes(view)) {
      assert.ok(['div', 'p', 'ol', 'li', 'span', 'code'].includes(n.type))
      assert.ok(Object.keys(n.props).every(k => ['className', 'key', 'data-kind'].includes(k)))
    }
  }
  assert.equal(text(renderKnowledge(h, '> '.repeat(9000) + '结束')).endsWith('结束'), true)
})

test('review marks added blocks and duplicate paragraphs without flagging renumbered headings', () => {
  const before='开头\n\n## 核对\n\n结束'
  const after='开头\n\n## 准备\n\n开头\n\n## 核对\n\n结束'
  const changes = doc => nodes(doc).filter(n=>n.props.className==='kl-change after').map(text)
  const review=renderKnowledge(h, after, 'after', before)
  assert.deepEqual(changes(review),['准备','开头'])
  assert.equal(text(review),text(renderKnowledge(h, after)))
  assert.deepEqual(changes(renderKnowledge(h, after, 'after', after)),[])
})
test('filtering commands retains original step numbers and recovery details', () => {
  const commands='#1 解析 X\n#2 topo.a → show {#1}\n#3 核对 ok\n#4 预登记恢复\n  - topo.a → undo {#1}'
  const sent=renderCommands(h,commands,'send')
  assert.equal(tags(sent,'li').length,1)
  assert.match(text(sent),/^#2设备topo.a → show \{#1\}$/)
  assert.match(text(renderCommands(h,commands,'cleanup')),/#4恢复预登记恢复\n  - topo.a → undo \{#1\}/)
})

test('dynamic topology inputs and per-write recovery remain visible in the command tab', () => {
  const inputs = 'topo.boxes[topo.key].id、topo.links[find(slot=topo.boxes[topo.key].slot)].name'
  const text = ['## 输入', inputs, '## 命令与回显', '#1 topo.boxes[topo.key].id → write',
    '  写入前预登记恢复 topo.boxes[topo.key].id → undo', '#2 核对 success'].join('\n')
  const sections = knowledgeSections(text)
  assert.equal(sections.inputs, inputs)
  assert.deepEqual(commandRows(sections.commands).map(r => [r.number, r.kind]),
    [['#1','send'],['#1','cleanup'],['#2','check']])
})

test('hybrid module identity and receipt details stay next to the action in command view',()=>{
  const body=['#1 topo.edge → meter show','  Python 流程 abc',' #2 topo.edge → meter create'.trimStart(),
    '  写入前预登记恢复 topo.edge → meter remove id={request.slot}','  恢复回显 trim removed:{request.slot}',
    '#3 Python 计算 abc'].join('\n')
  const sections=knowledgeSections('## 输入\n\ntopo.edge\n\n## 命令与回显\n\n'+body)
  assert.equal(sections.commands,body)
  assert.deepEqual(commandRows(body).map(r=>r.kind),['send','send','cleanup','parse'])
  assert.match(commandRows(body)[2].body,/恢复回显 trim/)
})


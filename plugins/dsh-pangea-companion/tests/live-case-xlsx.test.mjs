import test from 'node:test'
import assert from 'node:assert/strict'
import { crc32, deflateRawSync } from 'node:zlib'
import { buildTestCaseXlsx, zipStore } from '../src/export.js'
import { readCaseWorkbook } from '../src/live-case-xlsx.js'

const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const pkg = 'http://schemas.openxmlformats.org/package/2006/'
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
const rels = body => `<Relationships xmlns="${pkg}relationships">${body}</Relationships>`
const ref = (id, kind, target) => `<Relationship Id="${id}" Type="${office}/${kind}" Target="${target}"/>`
const inline = (r, t) => `<c r="${r}" t="inlineStr"><is><t>${t}</t></is></c>`
const plain = `<row r="1">${inline('A1', '编号')}${inline('B1', '标题')}</row><row r="3"><c r="A3"><v>12</v></c>${inline('B3', '用例')}</row>`

function parts(names = ['数据'], rows = plain, shared) {
  const items = names.map((name, i) => ({ name, id: i + 1, file: 'xl/worksheets/table' + (i + 1) + '.xml' }))
  const sharedFile = 'xl/strings.xml'
  const override = (file, type) => `<Override PartName="/${file}" ContentType="${mime}${type}+xml"/>`
  const entries = [
    ['[Content_Types].xml', `<Types xmlns="${pkg}content-types">${override('xl/workbook.xml', 'sheet.main')}${items.map(x => override(x.file, 'worksheet')).join('')}${shared ? override(sharedFile, 'sharedStrings') : ''}</Types>`],
    ['_rels/.rels', rels(ref('root', 'officeDocument', 'xl/workbook.xml'))],
    ['xl/workbook.xml', `<workbook xmlns="${main}" xmlns:r="${office}"><sheets>${items.map(x => `<sheet name="${x.name}" sheetId="${x.id}" r:id="sheet${x.id}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', rels(items.map(x => ref('sheet' + x.id, 'worksheet', '/' + x.file)).join('') + (shared ? ref('strings', 'sharedStrings', 'strings.xml') : ''))],
    ...items.map(x => [x.file, `<worksheet xmlns="${main}"><sheetData>${rows}</sheetData></worksheet>`]),
  ]
  if (shared) entries.push([sharedFile, `<sst xmlns="${main}">${shared}</sst>`])
  return entries
}

// Build valid ZIP method-8 entries independently of the reader. The export
// writer supplies the ordinary local/central layout with no data descriptors.
function compress(entries) {
  const raw = entries.map(([, text]) => Buffer.from(text))
  const zipped = entries.map(([name], i) => [name, deflateRawSync(raw[i])])
  const archive = zipStore(zipped)
  let local = 0, central = archive.readUInt32LE(archive.length - 6)
  for (const [i, [name, bytes]] of zipped.entries()) {
    archive.writeUInt16LE(8, local + 8)
    archive.writeUInt16LE(8, central + 10)
    archive.writeUInt32LE(crc32(raw[i]), local + 14)
    archive.writeUInt32LE(crc32(raw[i]), central + 16)
    archive.writeUInt32LE(raw[i].length, local + 22)
    archive.writeUInt32LE(raw[i].length, central + 24)
    local += 30 + Buffer.byteLength(name) + bytes.length
    central += 46 + Buffer.byteLength(name)
  }
  return archive
}
const read = entries => readCaseWorkbook(zipStore(entries))

test('round-trips the plugin workbook including conditions, identities and linked operation notes', () => {
  const note = { display_id: 'N5', title: '关联说明', source_record: { body: { content: '先记录\nA & B < 5' } } }
  const item = {
    display_id: 'TC-1', title: '对象核对', unit_id: 'U', test_case_id: 'id', execution_readiness: 'ready',
    step_pairs: [{ action: '查询 <值>', expected: '结果为 "真"' }], preconditions: ['环境可用'], linked_notes: [note]
  }
  const table = readCaseWorkbook(buildTestCaseXlsx({ details: { test_cases: [item] } }))
  assert.equal(table.sheet, '测试用例')
  assert.deepEqual(table.rows, [['TC-1', '对象核对', '', '环境可用', '1. 查询 <值>\n\n关联操作说明（详见「共用操作说明」）：关联说明', '1. 结果为 "真"', '', '']])
  assert.deepEqual(table.supplementary.map(s => s.sheet), ['执行条件与依据', '共用操作说明'])
  const [conditions, notes] = table.supplementary
  assert.equal(conditions.rows[0][conditions.headers.indexOf('execution_readiness')], 'ready')
  assert.match(conditions.rows[0][conditions.headers.indexOf('linked_operation_notes')], /A & B < 5/)
  assert.equal(notes.rows[0][4], '先记录\nA & B < 5')
})

test('inflates real method-8 data, resolves shared runs, omits phonetics and retains sparse cell coordinates', () => {
  const rows = `<row r="2"><c r="A2" t="s"><v>0</v></c>${inline('C2', '标题')}${inline('D2', '预期')}</row>
    <row r="4"><c r="A4" t="s"><v>1</v></c><c r="D4" t="b"><v>1</v></c></row>
    <row r="5"><c r="A5" t="n"><v>12</v></c><c r="C5" t="inlineStr"><is><r><t>回读</t></r><r><t> &#x26; &#50;</t></r></is></c></row>`
  const shared = '<si><t>编号</t></si><si><r><t>零</t></r><r><t>一</t></r><rPh sb="0" eb="1"><t>ling</t></rPh></si>'
  const archive = compress(parts(['数据'], rows, shared))
  const expected = { sheet: '数据', headers: ['编号', '标题', '预期'], rows: [['零一', '', 'TRUE'], ['12', '回读 & 2', '']], supplementary: [] }
  assert.deepEqual(readCaseWorkbook(archive), expected)
  assert.deepEqual(readCaseWorkbook(new Uint8Array(archive).buffer), expected)
})

test('requires an unambiguous sheet, resolves explicit names, ignores header-only appendices', () => {
  const multiple = zipStore(parts(['第一', '第二']))
  assert.throws(() => readCaseWorkbook(multiple), /指定/)
  assert.throws(() => readCaseWorkbook(multiple, { sheet: '不存在' }), /未找到/)
  assert.equal(readCaseWorkbook(multiple, { sheet: '第二' }).sheet, '第二')
  assert.throws(() => read(parts(['Data', 'data'])), /重复/)
  assert.throws(() => read(parts(['用例', '测试用例'])), /指定/)
  assert.throws(() => read(parts(['测试用例', '执行条件与依据', '条件与依据'])), /补充表/)
  const cover = parts(['封面', '测试用例'])
  cover[4][1] = cover[4][1].replace('</worksheet>', '<mergeCells><mergeCell ref="A1:B1"/></mergeCells></worksheet>')
  assert.equal(read(cover).sheet, '测试用例')
  assert.throws(() => readCaseWorkbook(zipStore(cover), { sheet: '封面' }), /合并单元格/)
  const sample = parts(['用例', '条件与依据'])
  sample.at(-1)[1] = sample.at(-1)[1].replace(/<row r="3">.*?<\/row>/, '')
  assert.deepEqual(read(sample).supplementary, [])
})

test('rejects formulas with cached values, hidden formulas on other sheets, external links, macros and DTDs', () => {
  const formula = parts(['测试用例', '附录'])
  formula.at(-1)[1] = formula.at(-1)[1].replace('<v>12', '<f>6+6</f><v>12')
  assert.throws(() => read(formula), /公式/)
  for (const target of ['https://example.invalid/book', 'file:///data', '//elsewhere/path', '%2e%2e/f']) {
    const links = rels(ref('extra', 'worksheet', target))
    assert.throws(() => read([...parts(), ['xl/worksheets/_rels/table1.xml.rels', links]]), /路径|外部链接/)
  }
  const external = rels(ref('extra', 'worksheet', '/xl/workbook.xml').replace('/>', ' TargetMode="Ext&#101;rnal"/>'))
  assert.throws(() => read([...parts(), ['xl/worksheets/_rels/table1.xml.rels', external]]), /外部链接/)
  assert.throws(() => read([...parts(), ['xl/vbaProject.bin', 'not executable']]), /宏/)
  const dtd = parts()
  dtd[2][1] = '<!DOCTYPE workbook [<!ENTITY x "expanded">]>' + dtd[2][1]
  assert.throws(() => read(dtd), /XML/)
})

test('rejects malformed cell locations, duplicate headers and ambiguous unsupported cell content', () => {
  for (const xml of [
    plain.replace('标题', '编号'), plain.replace('B3', 'A3'), plain.replace('B3', 'C3'), plain.replace('B3', 'B4'),
    plain.replace('B3', 'ZZZ3'), plain.replace('用例', '&unknown;'), plain.replace('用例', '&#0;'),
    plain.replace('<c r="A3">', '<c r="A3" t="s">'), plain.replace('<c r="A3">', '<c r="A3" t="e">'),
    plain.replace(/<\/row>$/, '</other>'), plain.replace('<v>12</v>', '<v>12</v><v>22</v>'),
    plain.replace(' r="A3"', ' r="A3" r="A3"'), plain.replace('<v>12</v>', '<v>not-a-number</v>'),
  ]) assert.throws(() => read(parts(['数据'], xml)), err => err.statusCode === 400)
  assert.throws(() => readCaseWorkbook(Buffer.from('csv')), /XLSX/)
})

test('bounds decompression and repetition and rejects ambiguous ZIP records and path tricks', () => {
  const archive = zipStore(parts())
  for (const name of ['../other', '/root', 'xl/../../other', 'xl\\bad', 'C:/root', 'xl/workbook.xml', 'XL/workbook.XML']) {
    assert.throws(() => read([...parts(), [name, 'x']]), /路径|重复/)
  }
  const broken = Buffer.from(archive)
  broken[broken.indexOf('workbook.xml')] = 0x42
  assert.throws(() => readCaseWorkbook(broken), /校验/)
  const encrypted = Buffer.from(archive)
  encrypted.writeUInt16LE(1, encrypted.readUInt32LE(encrypted.length - 6) + 8)
  assert.throws(() => readCaseWorkbook(encrypted), /加密/)
  const oversized = compress(parts())
  oversized.writeUInt32LE(1, 22)
  oversized.writeUInt32LE(1, oversized.readUInt32LE(oversized.length - 6) + 24)
  assert.throws(() => readCaseWorkbook(oversized), /解压/)
  assert.throws(() => readCaseWorkbook(compress([...parts(), ['xl/large.xml', 'a'.repeat(2 * 1024 * 1024)]])), /超限/)
  const repeated = '<row>' + inline('A1', '标题') + '</row>' + '<row><c t="s"><v>0</v></c></row>'.repeat(300)
  assert.throws(() => read(parts(['数据'], repeated, '<si><t>' + '值'.repeat(20000) + '</t></si>')), /总量超限/)
})

test('all exported worksheets strip terminal color and escape XML-invalid characters without altering the source', () => {
  const raw = '\x1b[32mLINK_UP\x1b[0m\n中文 “引用” & < > 🔗\t\x00\x01\uFFFE_x0001_'
  const expected = 'LINK_UP\n中文 “引用” & < > 🔗\t\\u0000\\u0001\\ufffe_x0001_'
  const item = { test_case_id:'TC1', title:'端口', step_pairs:[{action:'查询', expected:raw}],
    constraints:[raw], linked_notes:[{ title:'说明', source_record:{body:{content:raw}} }] }
  const table = readCaseWorkbook(buildTestCaseXlsx({details:{test_cases:[item]}}))
  const [info, notes] = table.supplementary
  assert.equal(table.rows[0][5], '1. '+expected)
  assert.equal(info.rows[0][info.headers.indexOf('constraints')],expected)
  assert.equal(notes.rows[0][4],expected)
  assert.equal(item.step_pairs[0].expected,raw)
})

test('legacy appendix pairs labelled inputs and results by ID and keeps coverage while rejecting ambiguous edits', async () => {
  const { prepareCaseInput } = await import('../src/live-case-parser.js')
  const read = async (results, extra = '') => {
    const row = (index, values) => '<row r="' + index + '">' +
      values.map((value,i) => inline(String.fromCharCode(65+i) + index, value)).join('') + '</row>'
    const sheet = (headers, values) => row(1, headers) + row(2, values)
    const main = sheet(['用例ID','标题','操作步骤','预期结果'], [
      'T1','核对','1. 读取\n\n参数组合：\nA. 输入甲\nB. 输入乙','1. 正常\n\n参数组合预期：\n' + results,
    ])
    const appendix = sheet(['序号','用例身份','用例ID','coverage_refs','variants_json'], ['1','unit/1','T1','U1/R1；U2/R2',extra])
    const entries = parts(['测试用例','执行条件与依据'], main)
    entries.at(-1)[1] = entries.at(-1)[1].replace(main, appendix)
    return (await prepareCaseInput({source:{kind:'import',id:'old'}, workbook:zipStore(entries)})).request.targets[0]
  }
  const target = await read('B. 结果乙\nA. 结果甲')
  assert.deepEqual(target.variants, [
    {variant_id:'A',input:'输入甲',expected:'结果甲'}, {variant_id:'B',input:'输入乙',expected:'结果乙'},
  ])
  assert.deepEqual(target.coverage_refs, ['U1/R1','U2/R2'])
  assert.equal(target.coverage_unlinked, true)
  await assert.rejects(read('A. 甲\nA. 乙'), /重复/)
  await assert.rejects(read('A. 甲'), /编号不符/)
  await assert.rejects(read('A. 甲\nB. 乙', JSON.stringify(target.variants)), /不一致/)
})

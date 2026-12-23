import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let source = await readFile(path.join(root, 'src', 'client.js'), 'utf8')
const productUi = await readFile(path.join(root, 'src', 'product-ui.css'), 'utf8')
const cssPlaceholder = "/* PRODUCT_UI_CSS */ ''"
if (source.split(cssPlaceholder).length !== 2) throw new Error('Expected one PRODUCT_UI_CSS placeholder')
source = source.replace(cssPlaceholder, JSON.stringify(productUi))
const uiComponents = await readFile(path.join(root, 'src', 'ui-components.js'), 'utf8')
source = source.replace('/* PRODUCT_UI_COMPONENTS */', uiComponents.replace(/^export /gm, ''))
const extensions = await readFile(path.join(root, 'src', 'extension-settings.js'), 'utf8')
const extensionPlaceholder = '/* EXTENSION_SETTINGS */'
if (source.split(extensionPlaceholder).length !== 2) throw new Error('Expected one EXTENSION_SETTINGS placeholder')
source = source.replace(extensionPlaceholder, () => extensions.replace(/^export /gm, ''))
const modelAdapter = await readFile(path.join(root, 'src', 'product-model-adapter.js'), 'utf8')
await mkdir(path.join(root, 'lib'), { recursive: true })
await writeFile(path.join(root, 'lib', 'client.js'), `${source.trimEnd()}\n\n${modelAdapter.trim()}\n`, 'utf8')

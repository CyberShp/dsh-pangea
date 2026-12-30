import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let source = await readFile(path.join(root, 'src', 'client.js'), 'utf8')
const productUi = (await Promise.all(['product-ui.css','native-spaces.css','studio.css','analysis-wizard.css','scope-browser.css','motion.css','workbench.css','workspace.css','tools.css','wait-feedback.css','analysis-wait.css','operations-wait.css','knowledge-wait.css','quick-actions.css','appearance.css'].map(file =>
  readFile(path.join(root,'src',file),'utf8')))).join('\n')
for (const [placeholder,file] of [['PRODUCT_MOTION','motion.js'],['PRODUCT_NAVIGATION','product-navigation.js'],['QUICK_ACTIONS','quick-actions.js'],['NATIVE_SPACES','native-spaces.js']]) {
  const component = await readFile(path.join(root,'src',file),'utf8')
  source = source.replace('/* '+placeholder+' */', () => component.replace(/^export /gm,''))
}
const waitMotion = await Promise.all(['wait-glyph.js','wait-reveal.js','wait-waves.js','wait-feedback.js','appearance.js','live-output.js']
  .map(file => readFile(path.join(root,'src',file),'utf8')))
source = source.replace('/* WAIT_FEEDBACK */', () => waitMotion.join('\n'))
const cssPlaceholder = "/* PRODUCT_UI_CSS */ ''"
if (source.split(cssPlaceholder).length !== 2) throw new Error('Expected one PRODUCT_UI_CSS placeholder')
source = source.replace(cssPlaceholder, () => JSON.stringify(productUi))
const uiComponents = await readFile(path.join(root, 'src', 'ui-components.js'), 'utf8')
source = source.replace('/* PRODUCT_UI_COMPONENTS */', uiComponents.replace(/^export /gm, ''))
await mkdir(path.join(root, 'lib'), { recursive: true })
await writeFile(path.join(root, 'lib', 'client.js'), `${source.trimEnd()}\n`, 'utf8')

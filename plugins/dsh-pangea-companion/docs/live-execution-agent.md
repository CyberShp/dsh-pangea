# 真机核验执行 Agent

## 入口

统一解析模块负责把原始内容转换成结构化用例，宿主负责选择工作区、环境和执行器。普通用例共用 `LiveVerificationService.startCases(batch, settings)`。方法返回核验任务，沿用服务的 `get`、`cancel` 和历史查询。下例展示传入内存的数据格式。

```js
const batch = {
  source: { kind: 'paste', id: 'local-batch-17' },
  cases: [{
    target_key: 'capacity-01',
    title: '读取已分配容量',
    domain: 'capacity',
    preconditions: ['已有测试对象归属当前测试环境'],
    steps: [{ action: '只读查询本次指定对象的实际容量', expected: '容量为 8 GiB' }],
    constraints: ['仅观察指定对象，禁止变更'],
    cleanup: ['无变更'],
  }],
}
const settings = {
  dataRoot, cwd, environment_id, provider_id, agent_model,
  execution_effort: 'low',
}
```

- 分析来源 `analysis` 由现有 `start_case` 路由按 Run、原始标识、内容摘要和变体重新取数，客户端不能覆写原始步骤。只有此路径附加该 Run 的冻结引用。
- 外部来源不依赖分析 Run，不向学习记录写回反馈。宿主可接入文件、文本和取数函数。本轮未新增导入表单或公开执行端点。
- `source.id` 使用不含凭据的来源标识。宿主为批次计算 `case_source.revision`，为每条外部用例计算 `case_hash`。不同来源、版本或执行设置不会合并成同一活动任务。相同环境仍受同一组设备锁保护。
- 外部用例需要批次内唯一的 `target_key`、标题和非空步骤。步骤支持 `{ action, expected }` 文本对，或操作文本搭配 `expected_results`。其他可选字段见 [输入校验](../src/live-case-request.js)。复杂变体按独立用例转换，简单文本变体可用 `variants` 数组。需要打桩的用例走原有打桩流程。

## 统一用例解析

宿主可先调用 `parseCaseBatch` 预览，也可以将原始批次直接交给 `startCases`。两条路径复用同一份来源校验和步骤解析逻辑。预览无需核验服务、SSH、模型或分析目录。执行时由宿主提供环境、模型、权限和连接信息。外部批次不能携带这些设置。

```js
import { parseCaseBatch } from 'dsh-pangea-companion/case-parser'

const pasted = {
  source: { kind: 'paste', id: 'clipboard-01' },
  text: '标题：库位复查\n步骤：查看 Bin7 的位置\n预期：北区\n约束：只读',
}
const sheet = { source: { kind: 'import', id: 'inventory-02' }, workbook: bytes }
const request = { source: { kind: 'api', id: 'inventory-03' } }
const opts = { domain: 'inventory' }
const preview = await parseCaseBatch(pasted, opts)
const imported = await parseCaseBatch(sheet, { ...opts, sheet: '测试用例' })
const fetched = await parseCaseBatch(request, {
  ...opts, signal,
  fetchCases: async ({ id, signal }) => {
    const response = await inventoryClient.listCases(id, { signal })
    if (!response.ok) throw new Error('用例读取失败')
    return response.json()
  },
})
// 执行前由宿主确认选中的内容。直接执行原始批次时只取数一次。
const task = await service.startCases(pasted, { ...settings, ...opts })
```

| 来源 | 输入 | 处理范围 |
| --- | --- | --- |
| 分析 | `source.kind = 'analysis'`，`cases` | 宿主按来源 Run 校验哈希、标识和变体，读取冻结资料。直接调用时要求已校验快照与 `settings.run_id` 一致。 |
| Excel | `workbook` | 传入 XLSX 字节。可选 `settings.sheet` 用于指定工作表。识别插件导出的步骤、整体预期、执行条件与关联说明。按存储值读取，编号含前导零时请用文本列。拒绝宏、外链、公式、合并单元格及旧版 XLS。 |
| 粘贴 | `text` | 支持列名表格、CSV、TSV、JSON、中文栏目或「操作，预期结果」简写。编号步骤逐行给出，多条文本用单独一行 --- 分隔。 |
| 接口 | `payload` 或 `settings.fetchCases` | 返回 JSON 文本、单条对象、数组或用 cases、test_cases、data、items 包裹的记录。由宿主指定接口、分页聚合、认证与超时，来源标识不作为 URL 使用。 |

每批只接受一种输入。已结构化的四种来源仍可传 `cases`。表格和接口字段映射见 [解析模块](../src/live-case-parser.js)。最小输入有操作和明确预期，缺少标题或编号时使用首步和批内行号。可用 `settings.domain` 补齐业务域，缺少业务域时不能通过 Skill 自动预读。携带未识别的栏目、重复标识、不完整分页、打桩要求或缺失预期时整批拒绝。XLSX 输入和标准化快照各限 8 MiB，归档总解压量限 32 MiB，最多 10000 行数据，含相关附表。接口调用端也应在反序列化前限制响应大小。批次中只放核验所需的非敏感数据。

`schema_version: 1` 的计划包含来源摘要、原始动作、步骤顺序、逐步或整体预期、条件、清理及 `first_read`。`candidate` 表示能提取对象及字段，`review` 表示须交给核验 Agent。解析器不会根据用例编号、对象表、答案或历史结果选命令。仅首个目标的第一步可进入自动预读，已授权 Skill、设备和网关仍须独立核对。自然语言只覆盖可识别的表达，审核时仍须检查条件与先后关系。执行 Agent 继续读取完整用例，宿主在任务目录另外保存 `case-plan.json`，历史任务无需迁移。

`case_parse.elapsed_ms` 包括来源读取和结构化耗时，`adapter_ms` 是其中的来源适配时间。首条业务请求从宿主收到批次开始计算，分析入口从读取 POST 前开始，包含读取 Run、预检、Skill 准备及回退模型的等待时间。传入已取得的文件字节、JSON 或快照时，调用前的外部下载时间不在服务时钟内。要计入接口耗时，使用 `fetchCases`。没有业务请求的任务不显示虚构的首请求时间。

## 提前解析与缓存

宿主可以在用户导入、粘贴或获取用例后调用 `service.prepareCases(batch, settings)`。分析入口按已校验的 Run 还原用例，外部入口沿用上一节的格式。预解析没有设备会话、预检、授权变更或核验任务。普通核验启动会重新取得用例，再按内容查缓存。只有首个目标的第一步参与自动首读。

```js
import { createCaseSemantics } from 'dsh-pangea-companion/case-semantics'
import { LiveVerificationService } from 'dsh-pangea-companion/verification'

const caseSemantics = createCaseSemantics({
  identity: providerId + '/' + modelRevision + '/text-v1',
  cacheRoot: privateAbsoluteDirectory,
  infer: ({ prompt, signal }) => textOnlyProvider.complete({ prompt, signal }),
})
const service = new LiveVerificationService({ ...hostOptions, caseSemantics })
const prepared = await service.prepareCases(batch, settings)
// 宿主确认当前快照，选择环境后再执行
const task = await service.startCases(batch, settings)
```

也可在 `parseCaseBatch` 的第二参数传入 `caseSemantics` 和 `dataRoot`。批量预解析按原顺序返回计划和逐条 `semantic` 计时，最多两条同时推断。相同输入的在途请求在同一服务中合并，一个等待者取消时保留其他订阅者。使用 `fetchCases` 时再次调用会重新获取内容，若要固定版本可传同一份已确认的 `payload`。任何重新读取、生成计划、查缓存和校验的时间仍计入当次调用。

### Desktop 接入

默认不开启额外模型调用。宿主可显式配置以下进程环境，在有相同业务域预读授权时启用。用户用例、接口响应、知识库和 Skill 不能提供这些配置。启用前应确认所选模型服务可接收用例正文并评估费用。

| 变量 | 作用 |
| --- | --- |
| `PANGEA_CASE_SEMANTIC_CLI` | 本机已配置并登录的 Codex CLI 可执行文件绝对路径。要求支持隔离只读调用的相应选项。 |
| `PANGEA_CASE_SEMANTIC_MODEL` | 独立语义模型 ID。使用 low 推理强度，核验模型和 Skill 学习模型保持各自配置。 |
| `PANGEA_CASE_SEMANTIC_CACHE` | 可选，项目外的私有绝对路径。缺省目录为用户主目录下的 .pangea-semantic-cache-v1。 |

[Desktop 适配器](../src/live-semantic-provider.js) 只把用例相关信息通过标准输入交给临时空目录中的只读 CLI。禁用 Shell、搜索、插件、多 Agent 和记忆，不挂载核验网关，拒绝包含工具调用或多个回答的结果。接口的模型调用应当仅返回文本，不能在其运行环境中提供设备权限。解析超时默认 30 秒，异常不阻断后续核验。

用户选中用例或者进入详情时，页面先确认服务端用例摘要。宿主启用且业务域匹配时，选择稳定 400 毫秒后，对首个用例发送 `prepare_case`。服务端重新核对 Run、内容摘要和变体。返回值仅有进度所需的状态和时间。执行时仍由 `start_case` 重新取数和校验，客户端不能提交自编的计划。未配置的工作区沿用原流程。即使启用了语义层，现有预检、完整 Skill、设备版本、主机、字段、对象和网关审批要求仍有效。

### 语义与计时边界

- [语义层](../src/live-case-semantics.js) 先按原始步骤和限制检查。直接可判定时走本地路径，明确受限时禁止自动读。其余支持的普通目标交给独立模型。模型返回一个原文对象和字段列表，或要求交回核验 Agent。宿主用原始首步重建证据区间，复核对象、顺序、字段和前置条件。模型不能指定命令。信息不足的结果保留复核状态，结构违规、超时或证据不符时不写入结果缓存。
- [缓存](../src/live-semantic-cache.js) 按项目、内容、策略和模型版本隔离，只保存最小意图或复核决定。模型升级时宿主应更换 `identity`。缓存使用私有文件和完整性校验，不作加密存储。对象名和字段名仍可能含业务信息。默认最多 512 项，每项至多 32 KiB，7 天后失效。缓存不可写时可以使用本次推断。跨进程共享已发布的文件，不承诺跨进程合并在途调用。
- `case_parse.elapsed_ms` 已包括语义处理时间。`semantic.elapsed_ms` 包括本地检查、缓存和必要的推断，`inference_ms` 仅记录本次实际推断的等待。路由为 `local`、`restricted`、`model`。状态为 `miss`（首次计算并写入）、`hit`（实际命中）、`shared`（共享在途计算）、`uncached`、`fallback` 或 `skipped`。复核决定也可命中缓存，首读是否发生应查 `first_observation` 和设备回执。
- 选中时先付出的时间在预解析响应展示，启动时的缓存查询另计。冷启动总耗时应从首次读入算到首条业务请求到达，不能删除推断耗时或用预热后的数字代替。缓存从不保存设备状态、已执行命令或核验结论。

## 执行及能力边界

1. [宿主](../src/live-verification.js) 管理环境锁、预检、SSH 凭据、网关、真实回执、结果复核、取消和清理。全量 `input.json` 仍保存在本次工作目录。执行步骤、变体和证据一律按完整任务验收。
2. [首轮输入](../src/live-execution-input.js) 给出首个用例的完整义务和保护条件。批量任务按序读取 `case-2.json` 等文件。超长的首个用例或 Skill 进入必读文件，缺失时不得操作。源码出处、资料索引等按需核对。风险核验保留全部触发和排除条件、桩点及恢复配置，核心信息仍超长时要求读原文件。按需读取是执行协议，文件权限不构成对同一操作系统用户的强隔离。
3. [执行 Agent](../src/live-execution-agent.js) 通过注入的 `launchSession` 运行，接收返回的 `{sessionId, worker}`。worker 提供 `id`、`result` 和可选的 `continuePrompt`、`readDiagnostics`、`dispose`。结果校验失败时允许修正一次，修正不能重放设备操作。适配器应遵守宿主取消信号。
4. [DSH 适配器](../src/live-execution-acp.js) 在有效 PANGEA 工作区建立独立会话。学习和核对使用可选的 `learning_model`，与执行模型共用提供方。只有执行会话挂载本次的 `liveverify`。选择 `low`、`medium` 或 `high` 时，Desktop 按选定模型公布的档位请求执行强度，未公布则沿用默认。旧运行时不会自动证明档位生效。

## 计时解释

打开核验详情的「执行设置与耗时」。记录中的 `execution_metrics.offsets_ms` 是相对任务创建时间的毫秒偏移。全程包含预检、资料准备、执行和清理，排除创建任务前的模型校验。各间隔可重叠。

- `session_ready` 和 `prompt_sent` 由 ACP 传输报告。首个事件与首次工具调用分开统计。
- `input_read_start` 和 `input_read_end` 仅记录可识别的首次输入文件读取，含部分常见命令。执行器可能没有上报，内联阅读也没有独立的读取事件。空值表示无法观测。
- `first_request` 是网关接受的首次执行类请求，排除宿主预检、查询网关状态及登记清理。它可能被安全检查拦截。`first_receipt` 取第一条对应类型的 worker 回执时间。成功执行仍需检查回执及最终证据。
- 从提示到首请求还包括模型服务等待、工具选择与调度，无法据此计算模型内部推理时长。事件记录只保留时间、计数和状态，避免另存提示、命令或回显。
- `last_turn_end` 是 ACP 报告的最后一个回合结束时刻。发起修正时清空该值，避免把修正推理算进退出时间。`process_exit` 只在收到进程实际退出事件时记录，早退、未上报或跨任务的事件不用于计算末轮退出耗时。
- `dispose_start` 到 `dispose_end` 为宿主等待执行器释放会话的区间，可与进程退出时间重叠。释放抛错时显示异常。单凭释放返回无法证明整个进程树已退出。`cleanup_start` 到 `cleanup_end` 包含宿主清理和复查，结束后的证据处理、学习记录保存另计。旧记录缺少事件时略过对应区间。

释放会话时，宿主仍持有设备锁。兼容网关和配套的统一网关在分派前停止接受新请求，包括追加清理登记。已被设备接受的命令不靠此机制撤销。宿主仍等待会话释放、复核证据、执行登记的恢复操作后再解锁。旧版统一网关缺少请求入口检查时，插件只能在执行前拦截新的 exec、interactive、bg-start 和 http。旧版的清理登记在回调前已经生效，须同时更新统一网关才能阻止迟到的登记。

## 模块入口

| 包入口 | 输入及职责 | 限制 |
| --- | --- | --- |
| dsh-pangea-companion/case-parser | 将四类来源转换为同一结构并给出首读候选 | 预览不执行命令，权限和模板由宿主校验。 |
| dsh-pangea-companion/case-semantics | 接入语义解析与缓存，支持提前生成候选 | 模型不持有设备网关，宿主执行时重新校验。 |
| dsh-pangea-companion/skill-library | 冻结文本，独立学习并另开会话复核，保存可复用正文 | 无需分析任务、测试用例和设备连接。审核通过仅说明资料经过核对。 |
| dsh-pangea-companion/business-engine | 从选中的 Skill 匹配第一条只读命令，由宿主注入网关调度函数，追踪同一次观察 | 只处理首次确定性观察，最多调用一次。后续判断、操作和恢复仍由核验流程负责。 |
| dsh-pangea-companion/verification | LiveVerificationService 管设备锁、预检、核验会话、回执、证据复核、恢复和取消 | 核验 Agent 可接收多种来源的结构化快照。学习与执行使用不同会话，只有执行会话挂载设备网关。 |

### 准备和复用项目 Skill

宿主可以选择一组手册或工具文本，提前学习一次。新建分析时已经选了工具仓库的，也可以调用 freezeRunSkillLibrary 转存。该函数只读取指定 Run 的冻结手册及清单中 reason 为 test_tool_reference 的文本。不会遍历整个仓库、下载 LFS 对象或执行参考代码。项目库按来源、业务域、版次和材料内容计算 ID，正文复核缓存还区分阵列型号。资料改变后重新冻结。不要把任何密钥或现场数据作为材料提交。

~~~js
import { freezeSkillLibrary, freezeRunSkillLibrary, learnProjectSkills } from 'dsh-pangea-companion/skill-library'
import { createLiveSkillLearner, createLiveVerificationRunner, LiveVerificationService } from 'dsh-pangea-companion/verification'

const library = await freezeSkillLibrary({
  dataRoot, domain: 'bins', version: '7.0', sourceId: 'documentation-v7',
  materials: [{ kind: 'manual', name: 'reference.md', text: manualText },
    { kind: 'tool', name: 'tools/reader.py', text: toolText }],
})
// 若材料来自新建分析，改用以下调用创建 library
// await freezeRunSkillLibrary({ dataRoot, runId, domain: 'bins', version: '7.0' })

const learn = createLiveSkillLearner(runtime)
await learnProjectSkills({
  dataRoot, cwd, libraryId: library.id, environment: { firmware_version: '7.0' },
  providerId, model, learn, signal,
})
const service = new LiveVerificationService({
  environments, ssh, runWorker: createLiveVerificationRunner(runtime), learnSkills: learn,
})
await service.startCases(batch, { ...settings, skill_library_id: library.id })
~~~

以上为宿主调用示例。项目库缺失、正文被改或范围不符会阻止使用。已有手工 Skill 优先。显式指定库后可在不传 learnSkills 的情况下复用已审缓存。未提前准备且提供了学习器时，首次核验可能等待学习和复核。外部快照不能指定资料路径、连接、命令授权或学习器。分析用例原有的 Run 内学习保留兼容。新建分析不会自动将每个工具仓库发布到项目资料库。独立学习生成纯文本，旧版 Run 的可选脚本机制单独处理。

### 首条只读命令

默认关闭宿主预读。宿主构造服务时可传 readGrants，或在启动进程前设置 PANGEA_LIVE_READ_GRANTS 为同格式 JSON 数组。每条记录包含 skillDigest（审核过的完整 SKILL.md 的 SHA-256）、domain、environmentId、host、version、target（仅 host）、objectScope（对象标识数组或整个授权范围 all），以及可选的 port（默认 22）和 user。授权应尽量使用限定对象范围并指定账号。原文必须与载入的完整文本一致。资料、用例、模型和团队指南均无权自授许可。切换授权须重建服务。生产环境使用配套的统一网关版本，旧版本不能自动预读。

对于普通自然语言，宿主仅尝试预读首个目标的第一步，完整匹配只读动作、对象和已知描述范围。未覆盖的自然语言、多个可选模板、未知操作时点、条件不明、额外指令或资料不全，均留给 Agent 判断。词表范围有限，不能保证同义改写仍能自动匹配。模板的工具名、查询动词和资源段来自 Skill。首读不可触发写入、执行脚本、重试、绕开危险命令检查或跨越预检。

对于自身就有明确「对象、字段、预期数字」的无条件单对象只读用例，import、paste 和 api 还可以提交如下格式。禁止通过删除附加条件把复杂用例强转成该形式。

~~~js
const batch = {
  source: { kind: 'api', id: 'inventory-v7' },
  cases: [{ target_key: 'inventory-capacity', domain: 'bins',
    observation: { object: 'Z-98', field: '容量', equals: 24 } }],
}
~~~

项目 skills/bins/SKILL.md 中的声明示例

~~~text
storectl show bin ID 只读，返回货架的容量。
storectl get section NAME 只读，返回分区编号、位置。
~~~

此时字段「容量」只匹配第一条，宿主用对象替换 ID。预期 24 只用于核验，不参与命令拼接。多个字段同名、声明不完整、未获授权均跳过预读。该格式不接受自带命令、步骤、标题、清理要求、审批要求或其他额外字段。含有这些要求的用例使用完整步骤格式。结构化观察同样交给核验 Agent 根据现场读数判定。

first_observation.status 为 applied 时，提示含已执行观察及原回执，第一步须引用该编号，后续步骤不能复用为新证据。提交和终审都核对引用。时点提示仅用于防止误重读，不能解锁写权限。网关失败时停止本次执行，不在不确定状态下再发同一命令。核验详情显示「任务启动至 Skill 首条只读请求」。这是宿主发出的业务请求，通常早于模型分派，不能据此推断模型响应变快。

### 团队知识指引

宿主可向服务传入 `teamKnowledge`，或在同插件内提供 `team-knowledge.js` 并配置 `PANGEA_KNOWLEDGE_HOME`。缺少该组件时仍可单独运行。普通用例同一批次须有相同且明确的业务域。业务域是 1–64 字符的显示名称，可含空格、点和斜线，如 `RoCE v2`、`802.1Q` 和 `NVMe/TCP`，不接受首尾空白及 ASCII 控制字符。名称不决定文件路径或预读授权。

未指定资料库时，自动选取优先使用匹配的本地 Skill。显式指定 `task_hints.team_guides` 后优先使用所选指南，仍按专题或共享类别、部署、型号、版次和摘要核对适用范围。只供隔离复演或专用宿主使用的内容不可用作普通指南。团队正文不会成为自动首读模板或发布到项目库。手工提交的团队参考文本不具有在线发布版的撤回能力。

宿主固定发布版后，在执行期间、接受设备请求前及确认结果前复核。一个任务内的并发复核共享正在进行的检查，完成后下一次请求重新检查。遇到明确的短暂网络故障或 CodeHub 返回 HTTP 408、429、500、502、503、504 时，复核最多重试两次，依次等待 250 和 750 毫秒。等待期间不放行新操作，不重发设备命令。发现撤回、版本不符或权限错误时立即停止，重试后仍无法核实也会停止。设备已接受的动作无法据此撤销，宿主仍执行已登记的清理和恢复。

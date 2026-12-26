# dsh-pangea-companion

`dsh-pangea-companion` 是 PANGEA 在 DeepSeek Harness 中的伴生插件：分析使用已注册的外部 ACP Agent，监听冻结 Run 的产物和生命周期，并保留独立的用例执行能力。

分析插件不自行生成阶段、结果或报告：它只负责创建唯一 Skill Run、启动已选择的执行 Agent、读取真实状态并展示诊断。用例执行仍使用 `pangea-data/executor-runs/` 中的独立 Executor Run，和分析生命周期分开。

## 当前能力

- 自动从当前 DSH workspace 向上发现 `pangea-data/runs/`。
- `pangea_status`：读取当前或指定 Run 的阶段、质量状态、分析进度、风险/用例/证据数量和读取健康状态，模型侧输出中文。
- 自动选择最新的非终态 Run；没有活动 Run 时回退到最新 Run。用户点选历史 Run 时按明确 `run_id` 读取，不会回退到当前最新任务。
- 将当前 DSH 会话与 PANGEA Run 做最小只读关联；外部 ACP worker 另按 Run 保存可回看的 Agent 会话记录。
- 会话删除后仍按 Run 保留最小关联摘要；历史 Run 不依赖原 DSH 会话继续存在。
- 当前 Run 返回结构化明细：风险、测试用例、证据、业务流程、复核问题；历史 Run 保持轻量摘要。
- 通过稳定 `system / runs` API 检查后端兼容性、分页列出全部 Run，并支持新建和显式确认停止；停止时即使 ACP 或 PANGEA API 一侧不可用，也会保留错误并继续尝试其余取消动作。
- 模块、风险、分支和覆盖率分析只支持 NGA、CodeAgent 或 OpenCode；内部 API 不再用于新建、启动或恢复分析。历史任务与结果仍可查看、停止或删除，资料提取和普通讨论的模型设置独立保留。
- 新建分析选择主仓和起始目录。引擎支持时，可展开“关联源码仓”，勾选其他已登记仓库。规划和分析按需追查关联仓，已保存的证据可按仓名、路径和行号查看。分析单元、覆盖目标和打桩修改仍归主仓。切换主仓后需重新选择关联仓。
- “新建分析”选择外部 Agent 后自动读取其可用模型。读取中、读取失败、模型列表为空或选择已失效时，不能进入确认页或提交；切换工作区、Agent 或刷新模型后需重新确认就绪状态。默认选项必须解析为列表中的具体模型 ID，和显式选择一样冻结到任务，续跑继续使用该模型。
- 模型列表来自 ACP 会话，读取不发送分析 Prompt，不创建 PANGEA Task/Run，也不读取手工模型目录。后端在创建和启动前验证模型发现结果，阻止绕过页面或使用过期选择进入 planning。
- 历史外部 Run 若未保存具体模型 ID，不能把当前默认模型套入原 worker 身份；恢复时保留已有结果并明确提示选择模型新建。已固定模型的任务继续沿用原模型与会话绑定。
- NGA 与 CodeAgent 的新建及已有启动配置统一带上 `--skip-safe-check`，避免工作目录信任询问阻塞无人值守执行；OpenCode 参数保持不变。Claude Code 已退出支持列表，旧任务和会话记录仍保留，显式选择旧执行器会提示改选受支持执行器。
- “Agent Runtime”默认只展示本机 Agent 状态；命令、参数和诊断收在折叠的高级设置中。仅自定义安装或启动异常时需要打开。启动配置仍保存到 `$DSH_HOME/dsh-pangea-companion/acp-runtime-v1.json`，修改后重启 Harness；模型无需在这里填写。
- 外部 Agent 使用独立 `external-acp` 模型路由，不调用内部 API；模型或 effort 未配置、Provider 未注册、命令无法解析时禁止创建分析。
- 外部 Job 持久化展示 Job ID、ACP Session、PID、开始时间、运行时长、最后活动和消息输出；取消、失败、进程丢失与恢复检查都有明确终态。
- 外部 Agent 正常退出但 Skill Run 没有通过 `finalize` 且没有正式报告时仍判失败，不把 exit code 0 当作分析成功。
- 建立 `风险 ↔ 测试用例 ↔ 证据` 关联，便于从风险追到测试和源码证据，再按访问路径返回。
- 只读同源接口 `GET /api/pangea-companion/state`，供 Web UI 使用。
- 通过 `ctx.pangea` 向统一工作台注册“分析”和“执行”两页，不再直接注册 Better Sidebar Tab。
- `dsh-pangea` 是客户端页面的必需 peer dependency；通用侧栏只由基座接入。
- 当前 Agent 工作目录或其上级目录存在 `.agents/pangea/dsh.md` 时，`subagent-report` 静默投递，由原生 `subagent-settled` 在子 Agent 真正结束后唤醒根 Agent；其他工作区保持 DSH 默认行为。
- ACP Agent 的启动失败会写入持久化 launch log，并在任务总览中显示失败阶段、错误码和原始错误；不会静默回退到内部 API。
- 在“执行”页维护主机 alias、阵列 alias、自动化仓库 ID 和设备绑定；SSH 用户名/密码继续使用 `dsh-ssh` 的 `~/.dsh/dsh-ssh.json`。
- 在用例列表中多选测试用例和执行环境，一键创建真实 DSH 执行会话；执行会话按独立 Executor Graph 生成计划并运行。
- 提供 `pangea_environment_get`、`pangea_ssh_exec/start/read/stop/interactive` 工具，支持普通命令、持续 IO 后台任务和同一阵列 PTY 内的 `diagnose_usr → attach → dtoe` 交互。
- 在当前分析 Run 下展示对应的 Executor Run、计划、结果和 `UNRESOLVED` 原因。

## 设备管理、环境组网和真机核验

### 设备管理

在「直连配置」保存 SSH 连接后，点「设备管理 → 从直连导入」选择主机或阵列，也可以手动添加。设备库支持按名称、管理地址、型号和组网搜索，可按类型筛选。设备只保留采集字段和连接引用，认证信息由直连配置加密保存。

- Linux 主机点「采集主机信息」。主机通过一次 SSH 读取 DMI、PCI、网口、FC HBA 和逻辑接口，结合可用的 `ip`、`lspci`、`dmidecode`、`ethtool` 和 sysfs 定位卡件。选择「接线面」可查看实际网口与链路，选择「正面示意」可查看机箱外观。bond 和 VLAN 单独列在逻辑接口里。
- 机型自动匹配 FusionServer 2288H V5、2288H V6 标准八槽、1288H V6 和 TaiShan 200 2280。网纹只表示候选位置。其他型号按通用布局显示，虚拟机显示虚拟接口。缺少槽位的网口仍可接线。点「修正识别结果」可切换机型，选中网口后点「修正槽位和端口」可填写实物标记。重新采集时保留同一网口的手工位置和接线。
- 主机详情或接线图中选中网口，点「闪灯定位」。默认持续闪灯，设备管理和环境组网顶部都有「停止闪灯」。可改选 15 秒、5 分钟或 15 分钟。定位在桌面端使用独立的 SSH 终端执行 `ethtool -p`，切页或刷新界面不影响定位。退出桌面程序或断开该 SSH 会话会中断定位。每台主机一次定位一个口，需网卡驱动支持及当前账号有权限。FC、虚拟机、逻辑接口和本次未采到的网口没有闪灯入口。
- Dorado 选择机型、介质和阵列直连配置。可勾选同一阵列其他控制器的连接，每控一个，最多四个。点「采集卡件和端口」，核对接口面后点「保存设备」。旧设备在重采后可看到已识别的登录控制器。
- 手动更换卡件时，同槽同名端口保留原接线。若新卡缺少已接线的口，界面列出涉及的组网和对端，先处理这些接线即可。

阵列每条 SSH 连接依次读取 `head -n 16 /proc/osp/bsp`、`anytest intfboardallinfo` 和 `anytest sysshowport`。Slot ID 的 0 至 3 对应 A 至 D 控，BoardID 是本控槽号。以 5000 V6 NVMe 为例，Slot ID 1 的 BoardID 0 对应 `B.IOM0`，slot-port 为 `B0-0` 的端口对应 `B.IOM0.P0`。卡件显示设备返回的 Model 和 RunningState，端口保留原始 PortId。H/L 面板首次需按实物确认对应位置，后续采集复用。

当前模板覆盖 2000、2100、5600K、18800K 及 3000、5300、5000、5500、5600、6000、6800、8000、18000、18500、18800 的 V6 机型。未收录的机型可用「其他阵列（自定义）」。有模板的阵列也可选「其他卡件」，填写型号和端口数。模板不校验卡件兼容性。

### 环境组网

在设备库勾选设备，点图上两个物理口接线。线头直接落在主机网口和阵列卡件插口上，悬停高亮接线，接线清单可以定位到对应插口。选中连线可编辑「标签与备注」或改接。点击「保存组网」保存当前方案。「更多」可将当前草稿另存为副本或导出 SVG 接线图。副本需要单独保存，与原图共用设备资料，接线独立。

采集会更新已绑定设备，不会一并提交组网草稿。图下可切换接线清单和最近采集变化，点击变化可定位设备或端口。变化对比以同一设备前后两次成功采集为准，重新读取页面后只保留最近快照。部分采集时未读到的口保留接线，灯态转为未知。全部失败时保留上次快照。

#### 主机与阵列直连

在「环境组网 → 识别接线」中先核对已有的 LLDP、Bond4 成员信息和唯一邻居 MAC。仍无法定位时，点「逐口探测」，只勾选已知直接连接阵列的主机物理口，再点「确认直连并探测」。探测使用二层广播，经交换机转发也可能到达阵列。接线建议需人工复核并加入草稿，保存后才会生效。

- 默认的「标记帧」模式每台主机发起一次请求。每次向各相关控制器的独立临时目录上传一份内置 Linux x86_64 或 ARM64 静态 tcpdump，在两端校验 SHA-256。同一控制器的所有目标口共用本次上传，不覆盖或使用阵列已有的 tcpdump。来源和许可见 [构建说明](vendor/tcpdump/BUILD.md) 与 [许可](vendor/tcpdump/LICENSES.txt)。
- 阵列端需允许在 /tmp 下执行临时程序，并具备抓包权限及 timeout、sha256sum、mkfifo 等工具。只在本次采集且映射已复核的在线物理口接收入方向的标记帧，关闭混杂模式请求，不写抓包文件。主机需支持 Python 3 和二层发包，跳过当前 SSH 管理路径。每个选中口发 3 帧，只有唯一阵列口命中本轮标记才提出建议。
- 上传最长 25 秒。客户端探测限时 75 秒，设备侧另设 90 秒保护。成功、失败、超时、取消和 SSH 输入关闭均触发设备侧进程回收并删除本次文件。未取得全部控制器的清理回执时不采用本次建议。断线、断电或系统异常时可能无法确认清理，请在对应控制器核对本次 /tmp/pangea-link-* 临时目录和进程，勿批量删除或终止其他任务。
- 若现场不允许临时上传，可手动改用「收发计数」，分两轮核对 7 帧、13 帧物理口计数增量。两种模式都无需在测试口配置 IP，探测失败不会自动改用另一种模式。

### 真机核验

在新建核验、单条或批量用例核验中选择已保存的组网。各选一台测试主机和存储阵列，单端组网只选已有的一端。多控阵列可单独选择 SSH 登录控，业务端口所属控跟随目标路径。

展开「已保存接线」，可用清单或「图上选线」指定本次目标和对照路径。经过交换机时手动逐段选到另一端。摘要列出物理口、交换机进出口和阵列端口，选好两条路径后可「互换目标与对照」。

主机有多层接口时，按本次采集到的成员和上下层关系带入业务接口。例如，物理口 `ens2f0` 是 `bond0` 的成员，业务地址配在 `bond0.100` 上，目标路径显示物理口，业务接口显示 VLAN。多个接口或地址都可用时，可分别为目标、对照选择。两条路径共用接口时，摘要会标出共用部分。

「本次核验条件」可修改自动带入的参数。手填值只用于本次任务，接线不授予额外操作权限。任务成功启动后，同一客户端可在同一组网和设备上「沿用上次路径」。客户端记住接线和所选接口名，IP 按最新采集结果重新匹配。

「网络恢复核对」比较任务预检和清理后的实测 Link、IP，优先看本次目标和对照，未选路径时按本次指定端口或所选设备的接线核对。按路径同时核对物理口、中间的 bond、选定的 VLAN 和阵列口。共用接口只核对一次。结果优先展示变化和未确认项，可展开其余项目查看前后数值。批量任务在整批结束后核对一次，业务结果仍按用例展示。

## 内置 SSH MCP

在「设置 → MCP 服务」中选择环境管理里已保存的直连环境。分析执行器和讨论助手分别启用，默认均关闭。切换环境会关闭两个开关。已选环境的连接信息或其他配置有更新时，重新选择并启用后生效。

分析和讨论只获得 `liveverify` 的 `exec` 工具，目标限于所选环境已配置的测试主机（`host`）或阵列（`array`）。`commands` 按顺序执行，单条最多 30 秒，首错停止。每次执行前重新核对开关和环境版本，复用宿主保存的 SSH 凭据、环境占用检查、危险命令和已配置管理网络保护。此工具以所选账号的权限执行命令，请按实际需求启用。

真机核验仍按任务自动挂载独立的 `liveverify`，由核验流程负责预检、证据记录和清理。上面的开关不影响该流程。

## 打桩代码同步

在「打桩管理 → 代码同步」中为每个仓库选择同步来源。默认开启「打桩前自动同步」，从远端 `master` 取最新代码。点「刷新分支」可改选其他分支，选择后自动保存。关闭自动同步后，先点「立即同步」或「同步全部仓库」。分支有更新时需要重新同步。

同步在独立副本中合并个人分支的本地提交、远端提交和所选来源的最新代码。未提交的改动留在原目录。同步本身不推送，出包或恢复时才推送到指定的个人分支。发生冲突时，按提示在个人分支解决冲突并提交，再重新同步。

恢复时依据本工作区的出包记录移除上次打桩修改，保留个人开发提交和同步来的代码。请保留工作区中的出包记录和 `.pangea/fi-sync` 目录，后续出包、复用和恢复会用到同步时保存的版本。

## 数据读取规则

Companion 只读取冻结 Codetalks Skill Run 的 Markdown 和内部索引：

1. `内部索引/运行状态.json` 是唯一生命周期真相；状态为 `running` 时，当前步骤严格来自 `current_step`。
2. `活文档/` 是运行中产物，按冻结 `workflow-manifest.json` 的步骤归属展示；例如 Step 03 本身允许生成 `03–07` 号广度盘点文档，不代表 Step 04–07 已完成。
3. `正式输出/` 只在 Step 09/finalize 成功后作为交付展示；缺失或不完整时标记为未完成，不从文件名猜测成功。
4. 旧版 Run 从自己的冻结 manifest 读取版本；当前 2.0 请求与 `codetalks-skill 1.3.0` Run 额外展示 Skill SHA-256、资产和方法论冻结信息。

Reader 不创建风险、用例、复核结论或报告，也不读取旧 `progress.json`、`final-state.json`、`agent-results/` 作为分析结果来源。

## Reader 与生命周期

Reader 对每个 Run 只做确定性文件读取，不从自然语言或文件名推断阶段：

- `内部索引/运行状态.json` 的 `status`、`current_step` 和 `completed_steps` 映射为页面生命周期；`validation_failed` 显示为“未完整结束”。
- `workflow-manifest.json` 决定 Markdown 产物属于哪个步骤。Step 03 的广度盘点可以一次产生 `03–07` 号文档，只有 `complete-step 03` 成功后才会进入 Step 04。
- 运行中只读 `活文档/` 和内部索引；Step 09/finalize 成功后才展示 `正式输出/` 报告。
- 文件缺失、状态损坏或旧 Run 不含新字段时返回明确的 `reader_warnings`；不会用空列表冒充“没有风险/用例”。
- 历史 Run 列表只读取轻量摘要；用户明确选择 `run_id` 时直接读取该 Run，即使它不在当前分页首屏，也不会跳到最新 Run。

## PANGEA 侧边栏页面

Companion 在 PANGEA 产品导航中注册工作台、分析、环境配置和 Agent Runtime 页面：

- “分析”页内部固定导航：`总览 / 流程 / 风险 / 用例 / 业务流 / 证据 / 复核`，任何页面都能直接跳转；总览是默认入口。
- “执行”页用于维护执行环境和查看独立 Executor Run。
- 总览显示后端兼容性、完整 Run 分页、当前 Run 进度和停止入口；“新建分析”表单接受仓库、目标、资产、执行 Agent、模型和 effort。
- “流程”页显示冻结 Skill 的 Step 01–09 生命周期、Markdown 产物、核心规则 ACK、独立 Judge 和未解决事项；不显示已删除的 analysis action/bind/validate/settle 状态机。
- “业务流”页展示结构化步骤、证据和 Mermaid 文本，支持搜索。
- “运行过程 → Agent 会话”查看当前 Run 的外部 ACP 会话，覆盖 planning、单元分析、review 与原 worker 的定向修正。内置 DSH 会话仍由原生会话页面展示。
- 即使原 DSH 会话已删除，历史 Run 的风险、用例、证据、复核和报告仍可查看；Companion 不保存 DSH 执行时间线。
- 详情页固定提供 `← 返回`，使用页面栈按真实访问路径退回；例如 `风险 → 用例 → 风险` 可以逐级返回，不会钻进死胡同。
- 总览顶部显示 Reader 数据状态、数据源和报告对账结果。
- Reader 判定 `trusted=false` 时，详情页也持续显示告警；风险/用例空列表会明确提示“当前列表不可信”，不会显示普通的“没有数据”。
- 总览里的风险、用例、证据、复核问题卡片可直接进入对应列表。
- 风险列表支持关键词搜索和严重度筛选；风险详情展示触发条件、系统结果、外部观察、排除条件、上游语义核对、证据和关联用例。
- 测试用例列表支持搜索；详情展示前置条件、执行步骤、预期结果、观察点、清理动作，并可跳回关联风险。
- 证据列表支持搜索；详情展示源码/资料位置、观察结论和关联风险。
- 复核页分别展示独立发现、对照复核的确认/驳回结论，以及最终仍有效的问题。
- 风险、用例和证据详情页可把当前对象及其直接关联内容加入 DSH 会话输入框，支持综合判断、证据检查、改写测试语言和查找覆盖缺口。
- 风险详情会把“系统结果”拆成可选结论；可以勾选任意数量的源码证据，只核对当前结论与选中证据，或把这组局部上下文转成定向测试。
- 风险详情在同一张源码卡片中提供多证据选择器，默认预览首条可读取证据；切换时不离开当前风险。证据详情预览当前证据，源码片段显示真实行号，并轻量标出 PANGEA 指向的行范围。
- “连同源码加入会话”会把当前对象、关联项和可见源码片段一起写入 DSH 草稿，不会自动发送。
- 证据详情可经 `ctx.pangea.openFile()` 在 Better Sidebar 中打开完整文件；总览可直接打开 Markdown 正式报告。当前文件接口不支持指定光标行号，因此 Companion 在自己的预览卡片中完成准确行号定位，不伪装成编辑器已跳转。
- 切换历史 Run 时自动回到该 Run 的总览，避免保留上一个 Run 的详情导航状态。
- 当前 Run 使用顺序轮询：上一轮读取结束后才安排下一轮，不会堆叠请求；切换 Run 或工作区会取消旧请求，避免旧结果覆盖新页面。
- 首次加载、后台同步失败和无工作区分别显示明确状态；短暂同步失败时保留上一次可信结果。
- 界面直接使用 DSH 官方语义颜色变量，跟随浅色、深色与宿主主题，不注入独立皮肤。

## Run 关联摘要保存范围

Companion 的最小运行摘要保存在 DSH 用户目录：

```text
$DSH_HOME/dsh-pangea-companion/monitor-v1.json
```

未设置 `DSH_HOME` 时使用 `~/.dsh/dsh-pangea-companion/monitor-v1.json`。

只保存：

- Run ID、关联过的 DSH 会话 ID、工作区和活动时间；
- PANGEA 阶段与分析进度摘要。

不会保存 Agent 运行/空闲变化、工具调用、子 Agent 或工作流成员轨迹；这些信息由 DSH 原生轨迹负责。

上述 `monitor-v1.json` 摘要不保存提示词、工具参数、工具结果全文、源码或证据内容。外部 ACP 会话使用下述独立记录，不依赖 DSH 主会话继续存在。

## 外部 Agent 会话查看

`source-first-v1` Run 的“运行过程”提供 Agent 会话入口。会话列表按最近更新时间倒序展示当前 Run 的会话；选中会话后可查看宿主发送的指令、Agent 消息、工具输入与输出、权限处理及请求结束原因。流式内容按原序号拼接，工具更新按 `toolCallId` 关联，再把最新更新的内容块放在最前面。窗口只读，打开或刷新不会派发 Prompt；停止与继续仍由原有 Run 控制负责。

- NGA、OpenCode、CodeAgent 共用 ACP 事件通路；只记录执行器实际发送的事件，不能展示执行器未上报的内部调用。
- 原会话续接追加同一会话历史，review 的盲审和对照阶段、worker 的定向修正保留 action 关联。
- 记录在当前 Run 本地保存。凭据字段脱敏；写入错误、截断和历史缺失明确显示，不改变 Agent 执行或分析结论。
- 旧 Run 没有正文时显示元信息与“无历史记录”，不以 launch log 摘要代替全文。恢复原会话时若执行器提供历史回放，则明确标记为回放、原始回合时间未知；未采集且执行器未回放的内容无法补回。
- 首次读取最新一页；加载更早历史时继续同步最新输出。切换 Run 或会话后，迟到响应不能覆盖当前会话；列表刷新不会自动切换已选会话。
- `turn_end` 的协议停止原因与宿主暂停事件分开显示；`cancelled` 只证明本次请求已取消，尚未结束的工具仍保持待确认状态。
- 回合已返回但工具记录没有终态时，显示“工具记录尚无结束确认”，并附“工具结束确认诊断”：列出未闭合工具 ID、上报状态、更新时间和可复制的诊断 JSON。`pending`、空参数或 `end_turn` 均不能单独证明工具已执行或已结束，不据此清除记录、重新派发任务。
- 支持诊断的 Desktop ACP provider 对照 JSON 解析后的入站通知与 SDK 实际接受的工具事件；新增记录仅保存身份、状态、时间和字段存在性，不包含命令或输入输出正文。`unaccepted_tool_events` 表示尚未确认接收，不等同于校验拒收；判定时需同时查看 `validation_errors`、采样时刻及截断/采集缺失标志。无法解析为 JSON 的原始字节不在此采集范围，旧版本未记录的事件也不能补回。
- CodeAgent 的正式回合以真实 `end_turn` 返回、但仍缺少工具终态时，每个 action 最多自动恢复一次：先要求 Desktop provider 提供所拥有进程树已停止的显式证明，再读取保存结果；匹配当前 revision 的完整结果交给原验证流程，否则在执行器支持时恢复原会话，先核对已保存结果和临时文件，再继续未完成部分。原工具记录保持不变，不把 `pending` 或空输入改成成功。缺少停止证明、停止超时或失败、读取保存结果失败时仍暂停，不自动重放工具。这是宿主的恢复机制，不表示已经修复 CodeAgent 缺失终态事件的原因。

只读接口均位于 `GET /api/pangea-companion/workbench`，要求明确的 `cwd`、`data_root`、`run_id`：`view=agent-sessions` 返回会话列表；`view=agent-session&session_id=...` 返回该会话事件分页。`cursor` 是服务端返回的不透明游标，调用方不得用消息数量代替。

首次请求可使用 `cursor=latest`；后续实时同步使用 `next_cursor`，更早历史使用 `before:<history_cursor>` 与 `has_history`。两条游标独立推进，旧数字游标接口继续兼容。分页内的事件保持原序，展示倒序只在完整内容块上进行。

“运行过程”的默认信息区为“阶段进展”：展示所选阶段的具体产出、草稿/已接受/已交付状态、明确记录的待处理事项和分析范围。不可读取的结果不当作零成果，旧阶段保留历史上下文；实时对话统一在会话管理中查看。

复核结论按裁决、摘要、依据与修正事项分项展示，已知字段和状态使用中文；任意历史正文、源码引文、未知字段与编号保留原文。新冻结 Run 的复核规则要求解释性正文使用中文，不改写已有 Run 的冻结规则。

## 边界

依赖方向固定为：

```text
pangea-agent direct Skill API    <- Run creation and state reads - dsh-pangea-companion
pangea-agent executor Graph      <- DSH execution session follows actions (only for test execution)
dsh-ssh host configuration       <- aliases/passwords - Companion SSH tools
```

禁止 Companion：

- 直接修改 Skill Run 的状态、Markdown、语义结果或正式报告。
- 在 DSH 内另建一套 planning / analysis / review / closure 状态机。
- 把 DSH 或 Companion 依赖反向引入 `pangea-agent`。

因此卸载 DSH 或 Companion 后，冻结的 Skill Run 仍可由 pangea-agent 读取；用例执行的 Executor Graph 仍是独立边界。

## 用例执行准备

1. 使用 dsh-ssh 配置主机和阵列 alias，可使用密码登录。
2. 将内部 Python 自动化仓库放到 `pangea-data/test-automation/<automation_id>/`。
3. 在 Companion“执行”页创建或选择执行环境。
4. 回到“用例”页勾选用例和环境，点击“一键执行”。

Companion 的交互 SSH 当前支持直接连接；若 dsh-ssh alias 配置了 ProxyJump，执行前会明确报 `UNRESOLVED/EXECUTION_FAILED`，不会改用另一条连接路径。

## 在 DSH 中讨论 PANGEA 对象

在“分析”页签中打开一条风险、测试用例或证据，点击“加入当前会话”。Companion 会把当前对象、直接证据和关联项写入当前 DSH 输入框，但不会自动发送。你可以检查内容、继续补充问题，然后由 DSH 回答。

风险或证据存在可读取的本地源码时，页面还会出现“源码片段”卡片。一条风险有多条证据时，可在卡片顶部原地切换文件和行号。

风险详情中的“定向核对与测试”提供两层选择：

1. 从“系统结果”拆出的结论中选择一条；
2. 勾选一条或多条源码证据。

“核对选中证据”只把这条结论和已选源码加入草稿；“转成定向测试”还会加入风险的触发条件与外部观察，用来生成前置条件、操作步骤、观察点和预期结果。两种动作都不会混入未选择的证据。普通“加入当前会话”仍会加入当前对象、全部直接证据和关联项。

在独立证据详情中，仍可点击“检查这段源码”，只核对该证据的观察结论与当前源码。

这个动作只修改当前会话的草稿，不写入 PANGEA 目录，也不改变 Run 状态。

## 安装

克隆仓库并进入项目目录：

```bash
git clone https://github.com/CyberShp/dsh-pangea.git
cd dsh-pangea
```

如果还装着旧版 bridge，先卸载：

```bash
npx @deepseek-ai/dsh plugin --profile web remove dsh-pangea-bridge
```

只安装 PANGEA 基座。它会自动安装固定版本的 Better Sidebar、Companion 和 Asset
Catalog；本地路径要使用 `file:` 前缀：

```bash
npx @deepseek-ai/dsh plugin --profile web add "file:$PWD/plugins/dsh-pangea"
```

硬刷新 DSH Web 后，Better Sidebar 的 `+` 菜单会直接显示“分析”和“执行”；不再有
外层 `PANGEA` 包装入口。

推荐把 DSH workspace 直接设置为 `pangea-agent` 根目录，这样 Companion 能自动发现：

```text
pangea-agent/
└── pangea-data/
    └── runs/
```

## 用例表格导出

CSV 与 Excel 固定按以下顺序导出八列：用例ID、标题、类型、前置条件、操作步骤、预期结果、观察点、清理动作（环境恢复）。首行即表头，每条用例占一行；常用类型显示中文。

逐步操作和预期使用相同编号分列，旧用例的整体预期按原文保留。操作入口放入操作步骤，参数组合的输入与预期也分别放在这两列。Excel 冻结首行并开启单元格自动换行。

完整分析原文、共用操作说明、覆盖清单和追溯信息可在工作台查看；表格只提取上述用例字段，不展开共用说明原文。

## 离线报告与诊断

在报告页的“交付文件”中导出 ZIP，解压后阅读 report.html 或 report.md。主文档中的流程图由冻结记录重绘，无法唯一匹配的图在正文和 diagnostics.json 中标注。仅调整图片引用时，original-report.md 保存原始 Markdown，仍可能引用原目录的图片。便携版还会处理旧报告三图诊断中的本机路径。路径发生改写时，便携包不附带含本机路径的原件，manifest.json 中的 original_text_included 为 false。清单分别记录源文件、导出的主文档和快照的 SHA-256。

界面默认隐藏快照中已知字段的本机路径。Run 内的文件会标为 run-relative，外部绝对路径会省略。取消勾选可导出原始快照，离开报告后恢复默认。接口的 report-bundle 格式仍默认保留原始字段，传入 portable_paths=1 启用路径处理。

**分享前请核对正文、原始附件和源码证据。** 路径处理不会清除自由文本里的敏感信息。排障时可单独导出诊断包，查看插件版本、Run 状态、质量状态和读取健康度。无法确定的计数为 null。

## 离线质量评测

在插件目录运行。命令只读已完成的 Run，不调用模型，不改写任务或回填结果。

**准备独立样本。** 使用 pangea-agent 提交 0fe94fa 的合成打印队列夹具，生成目录必须尚不存在。

```sh
node scripts/quality-samples.mjs "$AGENT/verification/fixtures/worker-business-semantics" "$OUT"
```

每轮只交给分析器一个 inputs/Qxx/queue 仓库，仓库 ID 为 queue。冻结 CONTRACT.md 和对应的 queue.c 或 queue.lua，保持文件字节与目录结构一致。labels、原夹具 oracle.json、对照实现和补丁都留在评测端，排除在模型上下文及知识检索范围外。Q01、Q04 是 C、Lua 参考实现，Q02、Q03 为同一退订错误的 Lua、C 变体。四份样本只适合检查这类行为。对比模型时固定同一份输入，每组分别运行至少三次。

**核对结果。** RUN 指向数据目录的 runs/运行编号，评审文件保存在 Run 以外。示例针对 Q03，其他任务可另建对应样本清单。准备时冻结目标及设置、输入文件与评审对象的指纹。评分时核对编号及指纹。自定义样本使用独立的 id、source_sha256、issues 和 branches，其中后两项是预先确定的唯一编号数组。未启用风险分析的任务只评业务分支，issues 应为空。

```sh
node scripts/evaluate-quality.mjs prepare "$RUN" > review.json
# 在 review.json 填写复核结果后评分
node scripts/evaluate-quality.mjs score "$RUN" "$OUT/labels/Q03.json" review.json > score.json
node scripts/evaluate-quality.mjs compare a1.json a2.json a3.json -- b1.json b2.json b3.json
```

| 评审项 | 填写和统计规则 |
| --- | --- |
| reviewer、configuration | 填 human、model 或 fixture。记录执行器、模型、规则、知识快照的版本标识，使用字母、数字、点、下划线、冒号或连字符。版本及费用由评审方提供，工具无法独立认证。 |
| risks | confirmed 关联已知 issue_id。额外的真实问题使用 new:编号。误报填 false_positive，未评填 unreviewed，两者的 issue_id 为 null。同一问题只计一次找回，误报占比的分母为已复核的发现条数。 |
| cases | execution 按复核结果选 as_is、edited、blocked 或 unreviewed。分别统计可原样执行、需改动、受阻和未评的条数。adoption 单独选 accepted、rejected 或 unreviewed。可执行用例的 branches 可填写多个有效业务分支编号，按分支去重。评审意见不等同于设备实测通过。 |
| usage | 用实际记录填写 model_calls、retries、elapsed_ms。账单用 bill 对象的 amount 和 currency（如 USD）。没有数据时保留 null，不用会话次数代替模型调用次数。每条有效发现成本按账单金额除以去重的已确认问题数计算。 |

**核对原样分支覆盖。** 评审时只标注实际步骤和观察结果能验证的分支。例如，重置后应查询状态或复用原资源并确认旧状态不再起作用。只在 cleanup 中重置，或只检查重置命令返回成功，均不标注该分支。程序沿用评审标注，不根据用例文本推断覆盖。

`cases.as_is_covered`、`as_is_missing` 和 `as_is_branch_rate` 只统计原样可执行的用例。原有 `covered`、`missing` 和 `branch_rate` 仍包含修订后可执行的用例。对照结果中 `as_is_branch_rounds` 列出每个分支原样覆盖的轮数，同轮重复命中只算一次。旧评分文件缺少原样覆盖信息时，该组相应指标为 null。

`edited_only` 只列本轮修订后才覆盖的分支。若另一条原样用例也覆盖了同一分支，该分支不计入。仍有用例待评时返回 null。对照结果中的 `edited_only_rounds` 按分支统计这样的轮数，可从同时保存 `covered` 和原样覆盖信息的旧评分文件复算。

**单独核对多对象预期。** 对同一次选择或推进涉及多个对象的用例，按对象和观察时点核对原文中的状态及累计量。未命中的对象仍可能在本次操作中完成。独立变体、重置后同号复用不计作同时操作多个对象。

在每条用例的 `multi_object` 标注 `correct`（逐项正确）、`incorrect`（至少一处冲突）、`unknown`（适用但缺判据）、`not_applicable`（不适用）或 `unreviewed`（待评，旧标注缺字段时同样处理）。预期错误不能标为原样可执行。若只是前置操作重复，预期仍可正确，执行性另评。

单轮 `cases.multi_object` 和分组 `multi_object` 均保留五项计数。分组按用例合并计数，`correct_rate` 为正确数除以正确与错误总数。有待评、缺判据或没有适用用例时，正确率为 null。组内含缺少该指标的旧评分文件时，整组该项为 null。

对照读取评分 JSON，要求同一样本、任务、评价来源及组内配置，组间只改一个因素，且 Run 编号不能重复。请保留原始输出以备追溯，不要重命名同一个 Run 充当多轮。除明确按次数汇总的项目外，输出为各轮指标的算术平均，任一轮缺失该指标时显示 null。gained、lost 只统计一组每轮都出现而另一组从未出现的业务分支。样本较少时仅作观察。

## 开发与验证

```bash
cd plugins/dsh-pangea-companion
npm test
```

真实 Cordis 启动集成与打包后验收共用 `tests/cordis-launch.integration.mjs`。设置 `PANGEA_TEST_APP_ROOT` 为已准备好依赖的 Desktop app 根目录后运行 `npm run test:cordis`；同一环境变量也会让普通 `npm test` 执行该集成。未设置时，普通测试明确显示这一项跳过，不能据此声称完整集成通过；专用命令缺少配置会失败。

当前测试覆盖：分析结果读取、报告/结构化计数核对、独立与对照复核合并、历史 Run 摘要、Run 分页/新建/停止、资产草稿传递、会话关联、环境保存、真实 DSH 执行会话启动、Executor Run 展示、SSH 工具注册和证据交互。

风险方法 v1：独立只读检查账本、风险原样引文及外部观测；空 narrative 继续展示 trigger。检查记录不进入用例说明/导出，comparison 复核记录保持阶段隔离。

### UI/UX 开发分支：范围预览与用例评审

新建分析要求明确选择源码范围并预览实际命中文件。`source_scope` 为真实存在的非根下级目录相对路径数组，不接受全仓、文件、绝对路径或越界路径；工具源码选择遵守相同限制。历史已冻结 Run 继续使用原冻结范围，不迁移或重写数据。范围校验和预览位于 `src/repositories/scope.js`，复用 Agent 的只读 `source-scope-preview`；提交前重新确认 `scope_preview_id` / `expected_scope_revision`。工作台与冻结引擎版本需配套。

用例用户决定独立存放在 `<dataRoot>/.pangea/case-reviews/<runId>.json`，通过 `/api/pangea-companion/case-reviews` GET/POST 读取和 CAS 保存。源码 Run 保持只读。`projection_id` 或唯一 `test_case_id` 用于持久身份，重复/缺失身份只允许阅读和全部导出。内容变化后需重新评审。

`/api/pangea-companion/export` 的 GET 保持全量兼容；POST 支持 `all/filtered/selected/adopted`，需 `case_set_revision`，采纳范围另需 `review_revision`。空范围、失效身份或版本冲突不会扩大为全部。CSV/XLSX 始终保持原八列。

浏览器开发预览使用真实 React 组件与隔离 fixture；源码范围、评审与导出走实际本地 API，其余 Agent/分析数据为示例，不代表完成真实分析。可运行 `scripts/preview-ui.mjs`，使用 `--desktop`、`--agent`、`--python` 指定配套工程/解释器。`scripts/verify-ui-browser.mjs` 使用外部开发测试工具 Playwright（`--playwright` 可指定其模块路径）；不增加产品依赖。截图和断言输出默认保存到 Desktop 的 `.pangea-build/uiux-verification`。Windows 使用系统字体；Linux 截图可通过 `--tools` 指向含 `@fontsource/noto-sans-sc` 的开发工具目录。

引擎范围一致性回归在 `tests/source-scope-engine.test.mjs`，以 `PANGEA_TEST_PYTHON` / `PANGEA_AGENT_ROOT` 指向锁定的配套引擎。桌面集成与内网验收记录见 Desktop `feature-specs/2026-10-21-uiux-development.md`。

### 仓内追查（repository-local-v1）

新建分析显式传递 `source_investigation_policy: repository-local-v1`，要求配套引擎声明该合同能力；旧引擎不静默降级。所选目录是分析起点，本次选中的代码仓是调查边界。Agent 可沿依赖关系追查同仓库其他目录，不调查未选仓库或仓外目录，不自动扩大单元与全仓分析义务。旧任务、旧 Run 及由它们派生的任务保留原策略。

DSH 绑定源码工具和 ACP 初始/续跑指令沿用同一合同。搜索续页使用返回游标，检查真实搜索范围、过滤、失败及扫描完成状态；未完成扫描不得把零命中解释为全仓不存在。模型审核仍保持禁用。

引擎将补查源码保存在本 Run 的 `inputs/source`，并记录 `inputs/source-supplemental.json`。任务信息展示初始范围与补充文件；补查不增加初始文件计数。离线报告包附带经过哈希/长度及路径校验的补充源码原文与带行号页面，原仓库离线也能查阅。没有引入多版本刷新或新的资料体系。

### 测试工具代码参考（第一轮）

新建分析的“输入资料”中可选“测试工具代码”，从已登记仓库选择目录或文件（支持同仓库其他目录与跨仓库）。此区域独立于被测源码范围，不要求手写工具说明；先预览展开后的仓库、文件清单、参考角色及排除原因，再创建分析。取消目录选择不改变原选择，移除全部工具恢复原有创建流程。无需 Desktop 原生文件选择器。

工具预览通过 `test-tool-scope-preview`，输入 `test_tool_sources: [{repo_id, paths}]`，创建时传递 `expected_test_tool_revision`。预览凭据确认**展开文件集合**，不是对文件内容的版本审批；创建 Run 时冻结当时读取的内容。创建前文件集合改变或预览过期需重新确认。参考文件不扩张被测 `source_scope`，此流程不执行工具。

操作说明复用 note 与 case 外壳 `relates_to`：同单元真实 `record_id` 字符串，或显式 `{unit_id, record_id}`。case 详情按精确记录身份展开关联说明；未解析的记录引用保留待核实提示，其他单元说明不会冒充专属操作依据。旧任务未带工具输入时按原样展示。

回归：`npm test`；真实后端隔离集成可设置 `PANGEA_TEST_PYTHON`、`PANGEA_AGENT_ROOT` 后运行 `node --test tests/test-tool-reference.test.mjs`（只读源码并创建临时冻结 Run，不调用 Agent 模型、不执行参考工具）。

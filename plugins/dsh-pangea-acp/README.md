# dsh-pangea-acp

PANGEA 的独立 ACP Host 插件，版本 0.1.0。它直接使用 ACP SDK，私有进程后端支持停止和恢复取证。旧版 DSH 的 subagent、subagent-acp、subprocess、subprocess-local 四份依赖补丁不再参与调用。

## 如何挂载

- 独立基座加载 `dsh-pangea-acp`，提供 `ctx.pangeaAcp`。配置只读自宿主的 `PANGEA_ACP_RUNTIME_CONFIG`。接入方需要为每个命令提供可信路径。列表里有提供方不代表 CLI 路径、登录或额度可用。
- 产品组合只加载 `dsh-pangea-acp/product`。这一入口等 `pangeaAcpPolicy` 和 `pangeaUpdateAdmission` 就绪，接入扩展授权和更新准入。两个入口不能同时挂载。Windows 工作台启动时通过私有通道传入当前用户的配置目录，仅提供给相应的外部 CLI。工作目录和任务临时目录仍由宿主指定。
- Windows 正常启动工作台时，宿主可预先通过 `dsh-pangea-acp/desktop` 的 `installDesktopAgents({profile, discover})` 传入用户环境。各 CLI 通过自己的配置目录读取登录状态和模型。启动探测、执行和恢复沿用同一份筛选规则，保留任务工作目录和临时目录。宿主环境和公开的执行器配置都不保存这份用户环境。
- 服务不注册 DSH 外部子 Agent，不接管 DSH 本地委派。业务 Run、授权、模型选择和恢复资格由 Companion 与资产插件负责。此包不会把外部 CLI 变成单独的模型 API。

## 调用契约

| 方法 | 行为 |
|---|---|
| listProviders、getProvider | 提供已配置 ID 和稳定的提供方对象。未启用的 ID 不回退到其他模型 |
| refreshProviders | 合并并发探测，成功时一并更新可用列表和后续启动环境，仅返回已注册 ID。启动配置未变的执行器保留原对象，已有任务继续运行。未安装探测回调时返回当前列表 |
| refreshProviders | 重新发现本机执行器。相同配置保留实例，变更只影响新请求。返回已注册的 ID |
| discoverModels | 在指定工作目录单独探测，关闭子进程，不发业务消息 |
| open | 建立会话但不发提示，调用方落盘绑定后才调用 worker.prompt |
| start | 兼容旧调用方的开场握手或业务首轮。直接执行路径使用 beforeFirstPrompt 并等绑定成功。只有显式传入的首轮会发送一次 |
| resume | 必须指定原任务 ID 与原远端会话 ID。对端不支持加载时拒绝。恢复不自动发话，恢复资格和停止证据先由调用方核验 |
| worker.result、ready | 首轮的结果，后续业务成果仍由 Graph 审核接收 |
| worker.continuePrompt | 同时只允许一个请求。未结束的工具、身份冲突、上下文不足和更新冻结会阻止新发话 |
| worker.cancelTurn | 协议取消，等待对端返回。取消通知本身不证明停止 |
| worker.stopExecution、quiesceForRecovery | 核验进程组或 Windows Job。仅根进程退出不能证明整树停止 |
| worker.readDiagnostics、readOutput | 取得本轮证据和增量文本。事件通过 request.onSessionEvent 交给业务方，日志仍由调用方脱敏 |
| drain、dispose | 停接并收尾。dispose 为宿主最终关闭，重复调用共用同一关闭过程 |

## 代码边界

- `src/config.js` 与 `src/launch-args.js` 保留 NGA、CodeAgent、OpenCode 启动差异。
- `src/service.js` 管理在途启动、会话占用、升级准入和关闭。`src/provider.js` 检查工作目录和启动参数。
- `src/worker.js`、`src/tools.js`、`src/protocol.js` 处理传输、模型配置、工具终态和多轮请求。SDK 0.25.1 的会话通知校验器通过生成文件路径加载，升级 SDK 时须单独复验。
- `src/policy.js` 检查临时路径、编辑权限与核验网关。临时目录不等于 shell 沙箱。分析授权使用产品侧同一模块签发的句柄，禁止客户端传任意连接参数。
- `src/process/` 负责本插件启动的进程。POSIX 证明限于受管进程组。Windows 批处理与 Job 还需真机测试。

## 复验与来源

在隔离目录用 Node 24.24.0 安装锁定依赖后执行 `npm test`。测试使用本地 JSON-RPC 对端，不消费真实模型额度。源自 PANGEA Desktop c7d5bc4 及 DeepSeek Harness 0.1.1-rc.2 的 ACP 行为，保留 DeepSeek MIT 许可文件。

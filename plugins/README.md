# Plugins

每个 DSH 插件放在本目录下的独立子目录中。

## 当前插件

- `dsh-pangea/`：PANGEA 工作台基座；在 Better Sidebar 中提供唯一的 PANGEA 入口和 `ctx.pangea` 页面注册服务，本身不读取或改变 PANGEA 数据。
- `dsh-pangea-companion/`：PANGEA 伴生工作台；提供只读 Run 状态、执行环境与 Executor 会话、可信结果导航、证据/报告浏览，并内置仅对 PANGEA 工作区生效的 `subagent-report` 静默投递策略。
- `dsh-pangea-asset-catalog/`：通过分析引擎管理资产导入、提取、审核、方法论和归档。

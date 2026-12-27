---
name: dorelith
description: Dorelith 9.3 命令参考，适用于 Dorelith 域的独占模拟台。
---
# Dorelith 9.3

圆括号表示实参槽，调用时不保留括号。临时通道独占，消息记录随通道回收。
array 的 SSH exec
spire walk --full    展示全部通道和世代。最后单独一行 eof! 为目录结束。常驻通道 Fawn 世代 33，任何内容或配置变化都会递增其世代。
spire make (名称)    开通通道。示例 channel Crane cid:F219 。cid: 后为本通道唯一标识，所有通道操作、状态和接收查询均附该字段。
spire retire (名称)    按名关闭并回收通道全部资源，幂等，不存在时显示 not open。可在确认名称空闲时预登记。
spire meter (名称)    读取实时发送状态 gate 和积压数 depth。
array 的 SSH PTY
初始提示与操作结束提示为 dl# 。同一请求须在会话内完成，可能不显示输入内容。旧的历史状态无效。
sluice stop (名称)    暂停投递。询问 Pause here? 输入 yes，成功应答 PAUSED。
sluice push (名称) (消息)    递交单条消息。询问 Send this? 输入 ok，入队回包 QUEUED。
sluice resume (名称)    恢复正常投递，询问 Resume? 输入 yes。DRAINED 表示发送端报告积压已释放。
host 的 SSH exec
docket journal --id=(标识)    读取接收端从开通至今的全部实际交付历史。log 为按实际到达顺序用 / 分隔的消息，重复到达重复列出。log=empty 是确无消息，log=unseen 表示没有取得接收记录。

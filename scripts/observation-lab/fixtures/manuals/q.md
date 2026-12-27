---
name: hearthmint
description: Hearthmint 1.4 命令参考，适用于 Hearthmint 域的独占模拟台。
---
# Hearthmint 1.4

要传入的参数以方括号包裹，执行时用实际内容替换，省略括号。命令区分大小写，队列在回收前独占，内部消息随队列整体回收。
array 上的 SSH exec
sloop inspect -a    清点所有队列的名称和计次。最后一行为 end-list 时才是完整清单。常驻队列 Bark 计次 57，任何对该队列的改动都会使计次递增。
sloop seed [名称]    新建队列并预置两条消息，例如 new Rain qid/V281 pending=2 。qid/ 后是此次分配的唯一队列标识，所有操作的响应中都带同一 qid/ 字段。
sloop destroy [名称]    按名销毁本次队列，操作幂等，已不存在时回复 nothing here，名称空闲时可预登记。
sloop counters [名称]    输出当前 qid、未确认消息数 pending 和实际投递累计 delivered。未确认消息包括正在处理和可领取的消息。
array 上的 SSH PTY
在 hm> 后发送命令，每条操作的确认在同一会话内完成，返回 hm> 时结束。可能关闭本地回显。
dray claim [名称]    领取当前可领消息。在 Dispatch it? 后输入 go，投递后答 SENT，队头转为正在处理。
dray requeue [名称]    退回处理中消息。见 Send back? 输入 go，回答 BACK，原消息回到首位等待领取。
dray settle [名称]    确认当前消息。在 Finish it? 后输入 go，回答 ACK，队头被移除，后继成为队头。
host 使用 SSH exec
peep line [名称]    订阅读取回包中的 qid、首条消息 first、状态 state 和后续消息 next。READY 可领，BUSY 正在处理。next=empty 是确实没有后继。first=lost 表示本次无法取得当前队头的读值。

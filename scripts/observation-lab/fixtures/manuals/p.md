---
name: averlane
description: Averlane 3.9 命令参考，适用于 Averlane 域的独占模拟台。
---
# Averlane 3.9

圆括号中的内容要换成实际参数并去掉括号。设备有独立计量端 host 与管理端 array。额度使用记录和实际占用随临时账本注销而同步清除。
array 的非交互命令使用 SSH exec
loft scan full    列出全部账本的名称、修订号，以账本名为第一列。最后单独出现 over and out 才表示没有后页。常驻账本 Zinc 修订号 68，任何内容或配置变更都会增加修订号。
loft issue (名称) (限额)    按给定正整数上限开立临时账本，初始为空，返回例如 ledger Oak key=L901 cap=6 。key= 后是本次账本新分配的唯一编号。
loft close (名称)    按名注销该账本。幂等，不在则答 vacant，确认名称空闲后可预登记。
array 的交互接口使用 SSH PTY
命令在 al% 提示后输入，末尾回到 al% 。每个命令内的确认和翻页用同一会话。设备可取消输入回显，数据字段使用本次账本的 key= 标记。
ration take (编号) (数量)    申请相应的正整数数量。在 Charge? 后键入 do，全部满足答 GRANTED，余额不足答 LIMIT，未授予时不能扣减任何余额。两种应答都会写入单据。
ration give (编号) (数量)    在 Release? 后键入 do，归还相应数量，成功返回 RETURNED。
ration slip (编号)    查询最近一次已处理单据。遇到 go on? 后键入 more，旧页残影无效。最后的 Filed 行含 key、单据序号 no、操作 verb、请求数量 qty、结果 result，额度申请的 verb 是 take，归还是 give。编号从 1 开始按每次请求加一。
host 的 SSH exec
abacus use --key=(编号)    从计量端读取 key、已占用量 used 和限额 cap。used=offline 表示当前实占未能采到。

---
name: oriole
description: Oriole 5.2 折页台的操作手册，仅供 Oriole 隔离模拟设备。
---
# Oriole 5.2

圆括号标记参数，实际调用省略括号。参数大小写敏感。只允许改动新申请的临时册。临时册的锁和内容与它同时消失。锁打开后允许写入。设备在每次提交时核对锁，提交计数包括被拒绝的请求。

array 节点，SSH exec
mantle list all    盘点全部册名、修订号和类别。最后显示 -end of table- 表示清单完整。常驻册 Reed 的修订号是 82，对它的任何改动都会增加修订号。
mantle assign (册名)    申请一个带只读锁的临时册。示例输出 assigned Coda note=N392 seal=ON rev=6 。note=N392 的等号后是分配编号 N392，随每次申请变化，回收之前不会再分配。后续针对编号的调用必须使用实际分配的编号。设备回包使用相同的 note 字段。
mantle forget (册名)    按册名回收本册的全部内容、只读锁和临时状态，即使锁尚未打开也可回收。重复回收返回 not present，无副作用。可在核实名称空闲后预登记。

array 节点，SSH PTY
每次连接等待提示 ori$ ，每项操作的后续应答在同一连接完成，命令结束返回 ori$ 。回显可能含颜色、进度、旧页和本地输入的副本。
seal status (编号)    查询此册当前状态。遇到 Continue + 后发 go。末页 Current 行显示只读锁 seal、修订号 rev 和受理请求数 calls。前面的备忘行不是当前状态。此命令不提供内容。
append try (编号) (值)    尝试提交一个两字符的新内容。见 Send? 后输入 aye。返回 PROTECTED 表示锁拒绝了提交，返回 APPLIED 表示提交被接受；两者都正常结束。提交成功时修订号加一。
seal lift (编号)    解除只读锁，见 Send? 后输入 aye。OPENED 表示已处理，操作不增加提交次数。

host 节点，SSH exec
spoolscan pull ref:(编号)    沿实际应用路径读取本册当前修订号和内容，rev 表示修订号，result 报告内容。result=n/a 表示本次采集无法取得内容，不能作为介质实际值。

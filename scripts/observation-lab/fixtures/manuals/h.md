---
name: cresset
description: Cresset 1.7 设备接口手册，适用 Cresset 域的隔离模拟设备。
---
# Cresset 1.7 操作手册

节点 array 上提供两种接口。括号表示参数位置，实际输入不保留括号。每个对象只有一份在线内容，至多一份临时编辑副本，副本与其主对象一起回收。分配和读取过程中使用的 ticket/H859 是示例编号，实际编号现场分配，所有回执里会带上同一编号。名称和参数区分大小写。

array SSH exec 接口
etch roster    输出独占台上所有主对象、在线版本和编辑状态。目录由 ==complete== 封尾。永久项 Sprig 版本 29 状态 NONE，其他变更会递增其版本，未分配时无其他对象。
etch checkout (名称)    创建临时对象，返回如 checked River ticket/H859 live=D4 version=8 。编号全局唯一，后续以编号寻址。
etch live (编号)    从在线介质直接读取实际数据内容和在线版本。live=unknown 表示数据未能读取。
etch stage (编号) (内容)    暂存新内容，返回 STAGED。此时不应发布或改变在线版本。仅接受两个字母数字字符。
etch dispose (名称)    按名回收主对象连同临时副本，若已释放则无动作，核实名称空闲后允许幂等预登记。

array SSH PTY 编辑台
起始和操作结束提示为 crs> 。按提示在同一会话内作答。会话可能关闭键盘回显，正文含有历史播报、颜色和原位刷新。
edit discard (编号)    撤销待发布副本。看到 Abandon draft? 后输入 YES，返回 REMOVED 表示已受理。没有发布动作。
edit panel (编号)    显示该对象的编辑状态。收到 sheet 2: 后输入 show。末屏 Effective 后是本次状态，可能是 DRAFT、NONE 或 UNAVAILABLE，candidate 是编辑副本内的新内容，NONE 时为 - 。UNAVAILABLE 表示本次状态采集失败。该页不读在线介质。

---
name: tavoline
description: Tavoline 8.1 命令参考，适用于 Tavoline 域的独占模拟台。
---
# Tavoline 8.1

系统使用离散步点。只有步进命令会使时间前进，其余操作不改变步点。映射和记录附属于新容器，容器回收时同时消失。花括号标明入参，实际输入去掉花括号。
array 节点使用 SSH exec
latchbox enumerate    盘点全部容器与类别，清单终止行为 Table sealed 。初始只含永久容器 Lark。
latchbox attach {名称}    申请临时容器。示例 attached Glen tag!T841 pulse=0 source=H1 。tag! 右侧为本轮分配的全局唯一标识，所有对象命令都以原字段报告该标识。
latchbox tick {名称} {数量}    推进指定数量的虚拟拍，数量为正整数。回答 TICKED 仅表示已推进，不提供状态。达到到期点时设备自动撤回映射。
latchbox detach {名称}    按名幂等回收容器及其所有附属状态，不存在时返回 absent，可在核实名称空闲后预登记。
array 节点使用 SSH PTY
起始及结束提示为 tv# 。回答与命令在同一会话。可能无本地输入副本，注意翻页前的信息来自旧检查。
lease install {名称} {拍数}    启动限期映射。看到 Apply! 后输入 run，受理后返回 INSTALLED，起效后实读值为 T6。
lease renew {名称} {拍数}    续期当前映射。看到 Apply! 后输入 run，返回 RENEWED。到期点以当前虚拟步点加拍数计算。
lease check {名称}    查询容器映射状态与到期点。遇到 Tap space: 后输入 go。末页 Now 行依次报告当前步点 pulse、状态 mode 和最近到期点 end。已到期时仍保留到期点。
host 节点使用 SSH exec
portico look {名称}    从实际业务路径读取当前内容，seen 为实读值。seen=NO_VIEW 表示本次未能采到读取结果。

---
name: iloria
description: Iloria 3.6 设备接口手册，适用 Iloria 域的隔离模拟设备。
---
# Iloria 3.6 操作手册

独占系统有一块 array 控制板和一个业务客户端 host。管理入口和数据路径分离。命令严格区分大小写，花括号中的字样为变量，使用时移除括号，等号等保留。一个资料区内有两套只读版本，版本跟随区一起释放，没有其他生命周期。控制板显示选中的版本，客户端走独立的数据通道。

array 的 SSH exec 接口
archway index complete   列出全部资料区、修订号和类型，目录最后显示 List is final 。控制板固有区 Elm 修订号 43，内容或配置有任何改变时都会递增该号。
archway issue {区名}   创建有两套预置版本的临时资料区。示例：granted Grove slot:L614 route=RED 。slot:L614 表示现场分配身份，所有接口用这一字段报告对象。唯一编号是冒号右边的 L614，现场必须使用本轮返回的实际值。RED 的内容代号为 Q6，BLUE 的内容代号为 J2。
archway relinquish {区名}   释放整个临时资料区。不存在时返回 no lease，按名称幂等，核实名称空闲后可以预登记。

array 管理终端，使用 SSH PTY
等到 ilr% 才可输入。每条操作的后续应答在同一个终端完成，结束仍返回 ilr% 。键入显示会随连接策略而变化，历史行显示的是上次会话数据。
path choose {编号} {目标}   将当前版本切到给定目标 RED 或 BLUE，看到 Type pick: 后输入 pick。SELECTED 代表控制板受理并完成，切换是同步操作，不表明客户端实际收到的内容。
path describe {编号}   查看该区当前选择和本次切换次数。遇到 Page B> 后输入 fwd 。末页 Live map 行的 route 和 count 是当前选项及本轮成功选择总数，初始为 RED、0。该表只报告控制状态。

host 的 SSH exec 接口
leafcat --slot={编号}   通过应用路径实际读取当前资料，输出身份、命中的版本和资料内容。命中版本由 edition 报告，body 是实读内容，body=unread 说明本次内容无法取得。

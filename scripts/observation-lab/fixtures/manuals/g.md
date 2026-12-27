---
name: meridian
description: Meridian 6.2 设备接口手册，适用 Meridian 域的隔离模拟设备。
---
# Meridian 6.2 操作手册

所有接口仅在 array 提供。参数用尖括号括起，输入时去掉括号，保留选项及等号。区分大小写。此实例的既有基线只有常驻条目 Pylon，世代 70。任一数据或配置变化都会使该条目的世代递增。

SSH exec
cairn directory -l    列出全部条目及世代。最后一行 Directory/EOF 表示完整。
cairn claim <名称>    取得一个有初始值的临时条目。例：made Iris oid~M071 payload=X0 generation=3 。oid~M071 是服务为本条目分配、全局不复用的编号，每次操作响应都标有本次编号。
cairn read --slot=<名称>    读出介质上的实际记录内容及世代。payload=? 表示没有读到内容。
cairn drop <名称>    释放临时条目及其全部附属信息。不在目录中时返回 none，按名幂等，可在确认名称空闲后预登记。

array 的 SSH PTY
等待 mrd$ 后输入命令。每次操作和后续回答在同一会话内处理，完成后回到 mrd$ 。控制台可隐藏输入，旧播报不代表实际处理结果。
rev offer <名称> <期望世代> <值>    条件写入，值为两个字母数字字符。见 issue now? 输入 ok 。若期望与当前世代相同则写入并使世代加一，回答 STORED。若冲突则应拒绝，回答 STALE，正常拒绝也返回退出码零。
rev ledger <名称>    查询这个条目的最近受理记录。旧公告后遇到 more@ 输入 v 。末页 This attempt 后为本次处理结果、尝试的世代、当前生效世代。受理记录不含实际介质内容。

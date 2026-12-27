---
name: cavistone
description: Cavistone 2.7 命令参考，适用于 Cavistone 域的独占模拟台。
---
# Cavistone 2.7

服务端 array 的卷为独占资源。子快照通过所属卷唯一定位。参数以尖括号表示，调用时去掉括号。执行顺序由操作者控制。
array 的 SSH exec
hollow list -e    盘点全部卷与修订号。最后一行为 end.vols 才是完整目录。常驻卷 Dew 修订号 71，任何改动都会使修订号递增。
hollow form <卷名>    创建新卷，回包示例 disk Gale vid@P0712 。vid@ 后是本次独立卷的唯一标识，卷和快照的所有命令回包均用相同的 vid@ 字段。
hollow erase <卷名>    删除本卷及其快照，幂等操作，已无对象时返回 clear to reuse。可在确认卷名空闲后按名预登记。
array 的 SSH PTY，初始和结束提示为 cv% 。一次事务在同一个终端会话内结束，重绘页有历史旧值，输入可能不回显。
glint pin <卷标识>    建立快照，询问 Pin point? 输入 p，PINNED 为完成。
glint store <卷标识> <内容>    写入原卷，询问 Write it? 输入 w，STORED 为完成。写入时写入序号加一。
glint rewind <卷标识>    用所属快照回滚原卷，询问 Use image? 输入 r，RESTORED 为完成。回滚时写入序号加一。
glint summary <卷标识>    查看原卷控制状态。遇到下一页 Show live? 发送 next 。最终 Live 行的 image 为快照存在性，Y 有、N 无。writes 为写入序号。
host 的 SSH exec
slab pull -v <卷标识>    从本机原卷取数，输出卷标识和 cell 实际内容。cell=blur 表示原卷读数没有采到。
host2 的 SSH exec
fossil read <卷名>    从本机的快照路径取数，输出所属卷标识与 copy 实际内容。copy=nil 表示快照确实不存在。

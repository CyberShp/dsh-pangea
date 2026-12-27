---
name: kestorel
description: Kestorel 7.5 命令参考，适用于 Kestorel 域的独占模拟台。
---
# Kestorel 7.5

卷标与分配码是不同的寻址方式。方括号中的参数输入时不保留括号，固定标点和大小写必须保留。变更只作用于本次分配的临时视图。遮蔽随视图释放。
array 上的 SSH exec
quiltctl nodes -W    枚举所有视图、修订号和类别，列表完整时最后一行是 ALL@END 。常驻 Grid 修订号 95，任何改动均使修订号递增。
quiltctl weave [卷标]    新建临时视图，示例 weave Silk pin~K206 config=OPEN rev=20 。pin~ 后的 K206 是动态分配码，所有操作回包以相同的 pin~ 字段标明对象。
quiltctl unweave [卷标]    按卷标清除视图及其遮蔽配置，幂等操作，不存在时返回 empty set。在确认卷标空闲后可预登记。
array 的 SSH PTY
终端初始及结束提示为 kt% 。同一次调用在一个会话内完成。可能关闭输入回显，有带色历史页。
shade apply [分配码]    仅为 host2 启用遮蔽，看到 Commit choice? 输入 yes，回答 ALTERED 表示完成。
shade undo [分配码]    解除当前遮蔽，看到 Commit choice? 输入 yes，回答 ALTERED 表示完成。
shade peek [分配码]    查询当前配置及修订号。收到 next >> 后输入 pg。末页 Active 行中的 config 为当前配置，rev 为修订号。没有客户端内容。
host 和 host2 的 SSH exec
ferry tap pin:[分配码]    从本机实际业务路径读取视图数据，reply 是客户端得到的内容。MASKED 是有效的遮蔽值。reply=void 表示本次无法采到客户端读值。

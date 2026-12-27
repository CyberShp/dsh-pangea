---
name: mitrava
description: Mitrava 5.8 命令参考，适用于 Mitrava 域的独占模拟台。
---
# Mitrava 5.8

array 主时钟和 host、host2 当地时钟都以毫秒四舍五入。当地时钟相对主时钟的最大速率偏差为 8200 ppm，初始差值未知。所有区间含起点不含终点。尖括号为实参槽，调用时不保留。
array 的 SSH exec
kiln census -f    列出所有池名及代数。尾行为 done listing 才是完整结果。常驻池 Lime 代数 74，任一变更都会使代数递增。
kiln rent <池名>    申请独占池。示例 pool Vine mark=A182 via=COLD byte=J2 。mark= 后为服务端分配的池唯一标识，所有池操作与读取均用该字段回报对象。
kiln end <池名>    清除临时池和所有附属状态，幂等，不存在时回复 released。可在确认名称空闲后预登记。
array 的 SSH PTY
开始与结束的提示均为 mv> 。一次查询在同一会话完成。终端可能关闭输入回显，旧记录可能保留在翻页前。
stove rebuild <池名>    启动一次缓存重建，收到 Start rebuild? 输入 go，SCHEDULED 表示已受理，设备自动推进，用时约六秒。
stove phase <池名>    查看本次重建状态。遇到 See update? 输入 n，末页 Result 行 RUN 表示处理中，SET 表示操作完成。完成后给出主时钟记录的重建起止时间，例如 active 10531 .. 16912 。
host 与 host2 的业务端工具
tongs fetch <池名>    以 SSH exec 获取本站实际读取的池标识，via 服务方式和 byte 实读内容码。
tongs delta    以 SSH exec 对时，示例 request 19730 | at 20635 | answer 19745 。先为本站发出时间，随后是主时钟应答时间，最后为本站收到时间。
tongs meter <池名>    以 bg-start 在重建之前启动本机独立统计，bg-read 使用返回的 job_id 读取。取消时用 bg-stop。输出头示例 Meter mark=A182 site host 表示已经就绪。尾行示例 End mark=A182 site host 表示完整交付结束。任务在一次重建后自动结束，不留下配置。每一行是本站独立统计，可能缺行。示例
time 19190 .. 19407 | hits 8 miss 0 | FILL + J2
两个时刻分别为本站起止，随后为成功读取次数、错误次数、服务方式、实读内容码。同一段内方式和成功内容一致，方式转换时另起一段。

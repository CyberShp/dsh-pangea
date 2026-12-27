---
name: brinefall
description: Brinefall 4.6 命令参考，适用于 Brinefall 域的独占模拟台。
---
# Brinefall 4.6

控制器 array、客户端 host 和 host2 各自使用独立时钟。所有时间戳都是本地毫秒四舍五入的整数。每台客户端相对控制器的速率误差不超过 8100 ppm，初始偏移未知。观察区间包含左端点，不包含右端点。圆括号表示参数，输入时去掉括号。
array 节点的 SSH exec
corral stock -v    列出全部数据区和版本，最后一行为 complete stock 。常驻区 Ripple 的版本为 38，任何变更都会使版本号增加。
corral open (区名)    申请临时数据区，示例 allocated Coast ref:B772 layout=EAST content=D3 。ref: 后是本次分配的唯一身份，所有端均以此字段标明对象。
corral surrender (区名)    幂等释放本区和本次重排记录，不在目录中时返回 no entry，可在确认区名未占用后预登记。
array 节点的 SSH PTY
终端初始提示和结束提示为 br> 。翻页、应答在同一终端内完成。键入内容可能隐藏。有历史结果及进度刷新。
balancer relayout (区名)    触发一次重排。看到 Proceed now? 后输入 yes，返回 TAKEN 表示已受理。异步操作约 5 秒后自动结束，无需恢复，临时区释放时移除记录。
balancer report (区名)    查询该区最近一次重排。遇到 more / 2: 后输入 read。末页 Ticket 行显示当前重排状态，WORKING 表示进行中。DONE 表示已结束，结束页还给出管理端实际起止时刻，示例 span [1043,5507) ms 。
host 和 host2 的客户端接口
boreal fetch (区名)    用 exec 从本机业务通道读取实际布局与内容。
boreal xstamp    用 exec 获取一次授时交换。示例 a=4321 | p=337 | b=4415 。依次是客户端发送、控制器收到、客户端收到答复的三个时刻，网络往返延迟未必对称。
boreal meter (区名)    用 bg-start 订阅本地读服务。只允许在重排受理前加入，bg-read 按 job_id 取暂存输出。示例首行 OPENED ref:B772 at host 表示此次订阅已经就绪；重排后读取区间记录，尾行示例 CLOSED ref:B772 at host 表示已自动退出。未提交重排时可用 bg-stop 取消。尾行不保证中途记录没有遗失。原生区间示例：
delta 3871..4132 | ok 9 / bad 0 | EAST : D3
两个时间分别是本机区间首尾时刻，随后是成功数、错误数、实际布局和内容标识。内容或布局改变时另起一段。所有成功读取的内容在同一段内相同。

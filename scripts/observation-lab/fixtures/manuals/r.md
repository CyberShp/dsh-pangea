---
name: seracway
description: Seracway 6.1 命令参考，适用于 Seracway 域的独占模拟台。
---
# Seracway 6.1

本系统由 array 管理，两个接收站 host、host2 的振荡器彼此独立。接收站相对管理时钟最大走时偏差均为 7600 ppm，初始偏移未知。各时刻为当地时钟四舍五入至毫秒的结果。尖括号为参数槽，实际输入时去掉括号。所有时段均含左端、不含右端。
array 以 SSH exec 调用
rotor all -x    罗列所有时钟域和代数，最后独立一行 Done listing 表示列表完整。常驻域 Cedar 代数 46，任何内容或配置变化都会增加代数。
rotor new <域名>    新开独占域。示例 domain Bay sig~S640 feed=MAIN word=V9 。sig~ 后是新域的唯一标识，整个域的命令都回报该 sig~ 字段。
rotor free <域名>    按名回收临时域及附属信息，幂等。未找到时返回 clear，可在确认域名空闲后预登记。
array 以 SSH PTY 调用
初始及结束提示均为 sw$ 。一次交互内响应所有问题，可能没有本地输入回显。翻页时旧面板仅供参考。
swing cycle <域名>    启动倒换并自动回切。回答 Run once? 时输入 y，ACCEPT 表示已受理，随后操作约五秒完成。不需要人工复位。
swing brief <域名>    查询最近一次倒换的状态。看到 Next panel? 时输入 f，最终 Current 行的 RUN 表示处理中，OVER 表示两阶段结束。结束后下一行显示管理时钟实际起止时刻，例 boundary from 5801 until 10751 。
host 和 host2 的接收工具
iris frame <域名>    用 exec 读取本站实际收到的一帧，报告域标识 sig~、源 feed 和校验字 word。
iris correlate    用 exec 进行时钟比较，例 local-out 16629 / remote-in 3316 / local-back 16680 。依次是本机发送、管理端接收、本机收到响应的三个时刻。网络两程时延可能不同。
iris trace <域名>    用 bg-start 打开本地统计，仅能在倒换受理前加入。bg-read 需指定 job_id。首行示例 Listening on host sig~S640 表示采集已就绪。倒换后返回若干段记录，尾行示例 Sealed on host sig~S640 表示自动退出。若不触发，可用 bg-stop 取消。各段是本站的原始采样，可能有缺失。实际输出示例：
from 7182 to 7395 :: frames 11 ! 0 :: feed MAIN / word V9
两个时刻为本站区间的起点和终点，随后是成功数、错误数、帧实际来源与成功帧校验字。同一段内成功帧校验字一致，发生源切换时另起一段。

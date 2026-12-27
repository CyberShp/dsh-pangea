---
name: velorum
description: Velorum 11.3 设备接口手册，适用 Velorum 域的隔离模拟设备。
---
# Velorum 11.3 操作手册

三个独立设备分别使用自己的本地时钟，以就近舍入的整数毫秒计。host 和 host2 各自相对 array 的最大速率误差上限为 7500 ppm，偏移未知。没有跨设备事件序号。方括号代表待填参数，输入时去掉括号。业务通道与 SSH 分离。

array 的 SSH exec
sundial census    盘点全部区及版本，终止标记 roster closed 。独占台常驻只读区 Finch，版本 32，任何内容或配置变化都会增加版本号。
sundial issue [名称]    申请临时数据区。返回例 issued Kite label=V332 format=OLD data=R5 。label=V332 为示例，实际由设备分配不可复用的身份，每个端的输出都保留相同身份标签。
sundial retire [名称]    幂等释放临时数据区及本次迁移记录，原先不存在时返回 absent。仅允许登记清理已经确认不存在的名称。

array 的 SSH PTY
管理台就绪和操作结束提示均为 vlm: 。颜色和进度刷新仅用于显示。键入的内容可能不显示。后续输入均在原会话完成。历史公告里的数字与本轮无关。
format carry [名称]    发起一次在线格式迁移。等到 Begin (Y/N) 后输入 Y。返回 ADMITTED 即受理。设备在约 5 秒内由 OLD 进入 MIX，最后进入 NEW 并自动完成，不需恢复动作。数据区释放时迁移一同回收。
format bulletin [名称]    查询本次迁移记录。收到 Next sheet? 后键入 more，末页 REAL 后才是本次状态。进展中为 RUNNING，结束时为 ENDED，只有结束页提供实际起止时刻，格式为 period 2173 to 6538 ms ，使用管理端时钟，左闭右开。

host 和 host2 客户端接口
sand get [名称]    用 exec 从实际业务路径读取当前数据内容、身份和格式。
sand align    用 exec 取得一次三时刻交换结果。例：sent 8302, received 8390, peer 6185 。前两个数依次是本机的发送和收到时刻，最后一个数是管理端收到时间请求的时刻。往返路径可能不对称。
sand diary [名称]    用 bg-start 接入本机持续读服务，只在迁移尚未提交时允许加入。bg-read 加 job_id 可取累计输出。会话已就绪后才出现如 JOIN host label=V332 的首行。迁移结束后服务送出尚留存的区间记录，最后印出如 LEAVE host label=V332 并自动退出；没有迁移时允许 bg-stop。关闭标记不保证中间数据都已交付。区间示例为
at 12231 +until 12520 :: read=8 error=0 :: MIX R5
两时刻分别是本机观察区间的起止（左闭右开），后面依次为成功读数、错误读数、实际格式、实际数据。每段内所有成功读均报告相同的格式和内容，有变化时会另起一段。

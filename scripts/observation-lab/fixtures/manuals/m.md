---
name: nuvop
description: Nuvop 2.8 命令参考，适用于 Nuvop 域的独占模拟台。
---
# Nuvop 2.8

尖括号是参数标记，输入不带括号。名称和参数大小写敏感。凭单仅在单元生命周期内有效，单元被释放时一并清空。
array 节点，SSH exec
hoop ls -a    列出全部单元和流水号。结尾 Ledger closed 表示完整。固有单元 Bell 流水号 19，任何改动都会增加其流水号。
hoop begin <单元名>    分配临时单元，示例 ready East unit:N319 serial=40 。unit: 后是服务分配的不重复身份，每个对象相关的回执都含有这个编号。
hoop release <单元名>    按名幂等释放本单元，已经释放时答复 gone，可在确认名称空闲后预登记。
array 节点，SSH PTY
连接时及命令结束时提示为 nuv> 。每条命令及后续回答在同一会话完成。终端保留旧播报，部分会话不显示键入。
dock post <单元名> <凭单> <载荷>    提交两个字符的载荷，见 Seal now: 后输入 ok。新凭单提交成功答复 SETTLED，同凭单内容一致时答复 REPLAY，内容不同时答复 CLASH。三者均正常退出。
dock last <单元名>    查询最近处理单据。见 Sheet II? 后输入 r。末页 Final slip 后依次显示凭单 tag、最近一次请求的载荷 proposed、接收次数 attempts 和响应 reply。接收次数包含重放和冲突，不表示持久化次数。
host 节点，SSH exec
vellum cat --base=<单元名>    从应用实际路径读取数据和当前流水号，value 表示实读值，serial 表示流水号。value=NO_SAMPLE 说明本次采集没有取得值。

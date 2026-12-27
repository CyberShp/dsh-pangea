// The journal is expert-local and may contain source text and credentials.
// Only controlled labels, counts and validated relative names reach the renderer.
const causes=[
  ['dependency','缺少运行依赖','核对工程的依赖清单和原运行环境，补齐依赖后再学习。',/ModuleNotFound|No module named|导入.+失败|缺少.*依赖|missing dependency/i],
  ['citation','独立引文未核实','复核者需要在同一会话中读到原文。检查源文件是否变化，重新学习时保留完整的引用范围。',/citation|review evidence not found|Missing exact independent/i],
  ['process','进程记录不一致','核对原工程的参数边界、工作目录和标准输入输出。记录仅供数据复演。',/process\/argv\/cwd\/streams|working directory|process metadata|stream mapping/i],
  ['entry','入口没有定位成功','检查所选用例目录和模块入口，确认初始化对象可在隔离环境构造。',/entry|invocation|binding|constructor|入口|实例化|初始化|构造/i],
  ['boundary','未取得完整的外部调用','检查程序名、参数顺序和标准输入，确认公共封装之后的实际交接位置。',/wire|callback|external evidence|transport boundary|subprocess|terminal|交接|底层|边界/i],
  ['ownership','无法确认资源归属','核对写前查询、资源标识、原有引用和恢复方法。在归属明确前保留原状。',/foreign|ownership|identity|independent recovery|observer|baseline|归属|恢复|资源|观测/i],
  ['comparison','原脚本对照未通过','按原入口复核成功、异常和清理分支，检查回显解析结果与返回类型。',/comparison|parse|mismatch|不一致|对照|解析/i],
  ['review','独立复核未通过','检查操作性质、隐藏输入和错误分支，补齐原工程中的证据后重新学习。',/independent|examiner|challenge|mutation|复核|反例|变异/i],
  ['stopped','学习已停止','重新发起时需再次选择本机资料。',/取消|abort|interrupt|中止/i],
  ['model','模型调用未完成','检查模型连接和本机 OpenCode 配置，确认可用后重试。',/OpenCode|timeout|model|provider|模型/i],
]
export function diagnosis(step){
  const text=String(step.error||step.refused||step.objection||'')
  if(!text&&step.approved!==false&&step.action!=='blocked')return
  const [code,title,help]=causes.find(row=>row[3].test(text))||
    ['insufficient','证据不足','检查用例、Topo 和独立读入口。未通过的候选不会作为独立操作发布。']
  return {code,title,help}
}
export function progressStep(message){
  if(/反例|变体的检出|资源变更生效/.test(message))return 4
  if(/已锁定|独立会话/.test(message))return 3
  if(/观测|恢复|差分|拓扑选择|注入/.test(message))return 2
  if(/回放|核对候选|出站/.test(message))return 1
  return 0
}
export function localFiles(steps){
  const paths=new Set()
  for(const s of steps)for(const t of s.tools||[]){
    if(t?.tool!=='read'||t.status!=='completed'||typeof t.file!=='string')continue
    const f=t.file
    if(f.length>220||/^(?:[\\/]|[a-z]:)|[\0-\x1f]|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(f))continue
    if(f)paths.add(f)
  }
  return Array.from(paths).slice(0,60)
}
export function groupChecks(checks) {
  const groups=new Map()
  for(const c of checks){
    const key=/观测|归属|恢复|生效|变更故障|状态投影/.test(c.name)?'资源保护':
      /独立复核|反例|变异|隐藏|操作性质/.test(c.name)?'独立复核':'原工程对照'
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(c)
  }
  return [...groups]
}

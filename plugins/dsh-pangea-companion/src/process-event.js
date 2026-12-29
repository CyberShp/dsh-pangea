// The compact record and the diagnostic label share the same event, but have
// different audiences. Keep attempts, worker output and IDs in the latter.
const phases = {
  'adapter/next': '读取下一步计划',
  'adapter/bind': '关联执行单元',
  'adapter/settle': '核对本次交付',
  'runs/execution': '读取运行进度',
}
const headings = {
  task_created:'创建分析任务', task_derived:'创建关联分析', task_prepare:'准备分析任务', task_stop:'停止分析任务', task_deleted:'删除分析任务',
  launch_requested:'提交分析请求', launch_timeout:'启动超时', launch_failed:'启动失败', session_launch_complete:'分析会话启动',
  provider_start:'启动执行器', skill_started:'启动技能', acp_provider_resolve:'读取执行器配置',
  acp_process_spawn:'启动执行进程', acp_session_created:'创建执行会话', acp_output:'执行器输出',
  acp_turn_continued:'继续当前回合', acp_turn_finished:'回合结束', acp_coordinator_finished:'调度结束',
  acp_job_settled:'任务收尾', acp_job_reconcile:'核对任务状态', acp_run_inspected:'检查分析进度',
  acp_process_cleanup:'清理执行进程', acp_workers_retained:'保留执行会话',
  source_first_started:'启动源码分析', source_first_execution:'执行源码分析', source_first_acp_request:'向执行器发送请求',
  source_first_action_attention:'需要处理分析单元', source_first_action_settled:'核对单元结果',
  source_first_cancel_confirmed:'原回合已结束', source_first_cancel_requested:'确认取消请求',
  source_first_continuation_rejected:'未能继续当前回合', source_first_extensions:'加载分析扩展',
  source_first_file_permission:'检查文件访问权限', source_first_host_call:'执行分析步骤',
  source_first_input_too_long:'输入过长', source_first_late_response:'收到延迟响应',
  source_first_prompt_ready:'准备分析输入', source_first_ready_wait:'等待执行器就绪',
  source_first_recovered:'恢复回合结束', source_first_recovering:'恢复原会话',
  source_first_saved_delivery_reconciled:'核对已保存的交付', source_first_saved_result_checked:'检查已保存结果',
  source_first_soft_budget:'规划耗时提醒', source_first_tool_event:'工具调用',
  source_first_tool_recovery:'核对执行器停止前的结果', source_first_waiting:'等待执行器响应',
  source_first_worker_bound:'关联分析会话', source_first_worker_finished:'单元执行结束',
  source_first_worker_paused:'单元已暂停', source_first_worker_started:'启动分析单元',
  source_first_zero_tool_turn:'本回合未调用工具',
}

export function processEvent(event = {}) {
  const {stage, phase, status, duration_ms:ms} = event
  const title = stage === 'source_first_host_call' && Object.hasOwn(phases,phase)
    ? phases[phase] : Object.hasOwn(headings,stage) ? headings[stage] : '运行事件'
  const tone = ['error','failed','failure'].includes(status) ? 'error'
    : status === 'start' || status === 'ok' ? status : 'info'
  // “OK” describes this operation only. No implied progress or unit acceptance.
  const note = tone === 'error' ? '失败' : tone === 'start' ? '开始' : tone === 'ok' ? '完成' : ''
  const duration = Number.isFinite(ms) && ms >= 0
    ? ms < 1000 ? `${Math.round(ms)} ms` : `${+(ms/1000).toFixed(2)} 秒` : ''
  return { title, tone, note, duration }
}

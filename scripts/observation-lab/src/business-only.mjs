// A projection for a separate business review, not a change of coverage.
// Any explicit business requirement or any independent coverage evidence
// keeps the original path. Never drop original worker observations/notes.
export function businessView(payload){
 const {initial,target}=payload
 const {coverage,...business}=initial
 if(coverage?.outcome!=='unverified'||!Array.isArray(coverage?.evidence_command_ids)||coverage.evidence_command_ids.length||
    !target.coverage_refs?.length||target.kind!=='case'||target.test_level!=='business_blackbox')return null
 const {coverage_refs,...objective}=target
 const original=JSON.stringify([objective.title,objective.steps,objective.trigger,objective.preconditions,objective.constraints,
   objective.verification_goal,objective.expected_results,objective.cleanup,objective.external_observation])
 if(/(?:覆盖率|代码覆盖|分支覆盖|覆盖编号|覆盖计数|打桩|桩点|埋点|coverage|tracepoint|分支命中|命中次数)/iu.test(original))return null
 const copy=structuredClone({...payload,initial:business,target:objective})
 return {copy,retained:structuredClone({coverage,coverage_refs})}
}
export const role='本次只裁定原用例的业务结果。独立代码覆盖由另一个字段另行保存，没有相应实录仍为未证实，不对它作结论。保留每条业务原预期和所有现场取证要求。业务本身仍有任何疑点时不得因事后收尾而通过。收尾之外所有实质缺项都必须列出。'

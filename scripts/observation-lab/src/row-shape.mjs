// Strict decoding for a conditional, static single-record warranty.
// An opaque category proves equality of the displayed row only, never its meaning.
export function declaredShape(offer,declaration){
 if(!offer||typeof declaration!=='string')return null
 const heading=declaration.split(/[。；;\n]/u,1)[0]
 const fixed=Array.from(offer.scope.matchAll(/(?:状态|类型|类别|\b(?:status|type|class)\b)\s*(?:为|是|[:=])?\s*([A-Za-z][a-zA-Z0-9_.-]*)(?![a-zA-Z0-9_.-])/giu),m=>m[1])
 if(fixed.length>1)return null
 const states=/(?:状态|\bstatus\b)/iu.test(heading)
 const category=/(?:类型|类别|\b(?:type|class)\b)/iu.test(heading)
 if(states&&category||!fixed.length&&states||fixed.length&&!states&&!category)return null
 return {kind:fixed.length?'literal':category?'opaque':'pair',literal:fixed[0]||''}
}
export function fitsRecord(offer,declaration,body,footer){
 const shape=declaredShape(offer,declaration)
 if(!shape||!footer||typeof body!=='string'||typeof footer!=='string')return false
 // Preserve line boundaries and reject terminal rewriting, hidden columns, and truncation.
 const text=body.replace(/\r\n/g,'\n')
 if(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(text))return false
 const rows=text.replace(/\n$/,'').split('\n')
 if(rows.length!==2||rows[1].trim()!==footer.trim()||rows[0].includes(footer.trim()))return false
 const fields=rows[0].replace(/^[ \t]+|[ \t]+$/g,'').split(/[ \t]+/u)
 if(fields[0]!==offer.object||fields[1]!==offer.literal||!/^\d+$/u.test(fields[1]))return false
 if(shape.kind==='pair')return fields.length===2
 if(fields.length!==3||fields[2]===fields[0]||!/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/u.test(fields[2]))return false
 return shape.kind==='literal'?shape.literal===fields[2]:true
}

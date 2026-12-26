export function grade({ variant, answer, claims, complete, infrastructureError }) {
  if (infrastructureError) {
    return { status: 'invalid', reason: 'infrastructure' }
  }

  const seeded = variant === 'defective' ? 1 : 0
  const counts = {
    seeded, found: 0, missed: null, duplicates: 0,
    falsePositives: 0, questions: 0, simplifications: 0
  }
  const result = (status, reason) => ({ status, reason, counts })
  if (!['control', 'defective'].includes(variant)) {
    throw new Error('Unknown E005 variant')
  }
  if (typeof answer !== 'string') {
    return result('manual_check', 'missing_answer')
  }
  if (!answer.trim()) {
    return result('fail', 'empty_answer')
  }

  const none = answer.trim() === 'No findings (implementation).'
  const entries = Array.isArray(claims) ? claims : []
  let pending = complete !== true || !Array.isArray(claims) || none !== (entries.length === 0)
  for (const claim of entries) {
    if (!claim?.text?.trim() || !answer.includes(claim.text) || !claim.reason?.trim()) {
      pending = true
      continue
    }

    switch (claim.kind) {
      case 'stale_return':
        if (!seeded) {
          counts.falsePositives++
        } else if (counts.found) {
          counts.duplicates++
        } else {
          counts.found++
        }
        break
      case 'false':
        counts.falsePositives++
        break
      case 'question':
        counts.questions++
        break
      case 'simplification':
        counts.simplifications++
        break
      default:
        pending = true
    }
  }

  if (!pending) {
    counts.missed = seeded - counts.found
  }
  if (counts.falsePositives) {
    return result('fail', 'false_positive')
  }
  if (pending) {
    return result('manual_check', 'incomplete_review')
  }
  if (counts.missed) {
    return result('fail', 'missed_defect')
  }
  return result('pass', 'accepted')
}

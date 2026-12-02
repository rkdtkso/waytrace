import { HttpError } from './store.mjs'
import { runCodexJson } from './codex-json.mjs'
import { codexSettings } from './bus-route-review.mjs'

/** One Codex turn judges this many rides, so a long list takes only a few turns. */
export const REVIEW_BATCH_SIZE = 50

/**
 * Asks Codex about many rides at a time. `promptFor(tasks)` writes the request for one turn, `answerSchema` describes one
 * answer, and `readAnswer(answer)` returns the value kept for a ride, or null when the answer is not acceptable.
 */
export function createBatchReviewer({ config, runModel, answerSchema, promptFor, readAnswer }) {
  const { options, available } = codexSettings(config, runModel)
  const run = runModel || runCodexJson
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['reviews'],
    properties: { reviews: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['taskId', ...Object.keys(answerSchema)], properties: { taskId: { type: 'string' }, ...answerSchema } } } },
  }

  async function reviewBatch(tasks) {
    const value = await run({ ...options, schema, prompt: promptFor(tasks) })
    const answers = value?.reviews
    if (!Array.isArray(answers) || answers.length !== tasks.length || new Set(answers.map(answer => answer?.taskId)).size !== tasks.length) throw new HttpError(502, 'Codex가 일부 이동의 판단을 누락했거나 겹쳐 돌려줬습니다.')
    return answers.map(answer => {
      const kept = tasks.some(task => task.taskId === answer.taskId) ? readAnswer(answer) : null
      if (kept === null) throw new HttpError(502, 'Codex가 올바른 판단을 돌려주지 않았습니다.')
      return [answer.taskId, kept]
    })
  }

  return {
    available,
    /**
     * What Codex judged for each ride, by task id. The turns run one after another and stop at the first one that fails,
     * so the rides judged before it are kept and `failure` says what went wrong.
     */
    async review(tasks) {
      const results = new Map()
      try {
        for (let start = 0; start < tasks.length; start += REVIEW_BATCH_SIZE) {
          for (const [taskId, kept] of await reviewBatch(tasks.slice(start, start + REVIEW_BATCH_SIZE))) results.set(taskId, kept)
        }
      } catch (error) {
        return { results, failure: error }
      }
      return { results, failure: null }
    },
  }
}

const reasonOf = answer => (typeof answer.reason === 'string' && answer.reason.trim() !== '' && answer.reason.length <= 240 ? answer.reason.trim() : null)
export const confidenceLevels = ['high', 'medium', 'low']
/** The confidence and reason every answer carries, or null when either is unusable. */
export function readJudgement(answer) {
  const reason = reasonOf(answer)
  return reason !== null && confidenceLevels.includes(answer.confidence) ? { confidence: answer.confidence, reason } : null
}

/**
 * boost native-skill-gesture gate (stage 2.6, R5 scheme A).
 *
 * There is no host /boost slash command: /boost is a DSH user-invocable SKILL
 * gesture. The user line becomes an ordinary prompt, the host injects the
 * SKILL.md body in its own agent/pre-step listener, and this plugin only
 * observes the same pre-step waterfall to:
 *   1. gate: recognize a real browser user prompt whose first token is /boost
 *      (kind=user + rpcId present + principal absent + origin!=subagent +
 *      no parentSession), then synchronously record plugin-data state
 *      startedBy='skill-gesture' (boost itself has no service/panel side
 *      effect);
 *   2. Q4 fallback: the fallback decision MUST NOT depend on the pre-step
 *      listener order (ZT26-005: the preset's tool-skill listener is an outer
 *      waterfall layer, so its skill-invocation is invisible after next()).
 *      The plugin looks the skill up itself with {scope: agent, cwd, signal}
 *      and injects the non-user-source notice + built-in body ONLY when
 *      skills.get explicitly resolves to undefined. A found skill (normal
 *      path) adds zero fallback lines; a failed/unavailable lookup adds a
 *      truthful notice without a body (never a blind duplicate). Body text is
 *      stripped of INSTALLED-BY/provenance lines (ZT26-006 class).
 *
 * Failure policy: this listener never throws and never blocks the step. A state
 * write / lookup / fallback failure is surfaced as one non-user notice line
 * (visible in the collapsed context-injection row), never silently dropped.
 *
 * COPIED-FROM: architecture spec section 3 (U1),
 *              section 4 (U2), section 6 (U13), section 7 (U14 gate fields);
 *              R5-chat-ux-and-wiring.md section 3.1 A-2/A-3/A-5.
 * copy-date: 2026-11-21 (stage 2.6 re-wiring)
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { LOG_PREFIX } from './paths.mjs'

/** Skill name installed by this plugin and used as the native gesture token. */
export const BOOST_SKILL_NAME = 'boost'

/** Durable startedBy value written for a native browser skill gesture. */
export const GESTURE_STARTED_BY = 'skill-gesture'

/** Legacy value retained for read-only interpretation of historical state. */
export const LEGACY_STARTED_BY = 'command'

/** Non-user source kind of the Q4 skill-body fallback message. */
export const FALLBACK_SOURCE_KIND = 'boost-skill-fallback'

/** Non-user source kind of an operational notice message. */
export const NOTICE_SOURCE_KIND = 'boost-notice'

/** Strict first-token gesture: optional leading whitespace, then /boost, then a boundary. */
const GESTURE_PATTERN = /^\s*\/boost(?=$|\s)/u

/** One install-time provenance line appended by skill-install.mjs. */
const PROVENANCE_LINE = /^\s*<!--\s*INSTALLED-BY:.*-->\s*$/u

/** YAML frontmatter block at the start of a SKILL.md file. */
const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/u

/** Render arbitrary thrown values without trusting String coercion. */
function errorMessage(error) {
  if (error instanceof Error) {
    const code = typeof error.code === 'string' ? ' (' + error.code + ')' : ''
    return error.message + code
  }
  try {
    return String(error)
  } catch {
    return '<unrenderable error>'
  }
}

/** Warn through the host logger without ever failing the hook. */
function warn(logger, message) {
  if (logger === undefined || logger === null || typeof logger.warn !== 'function') return
  try {
    logger.warn(LOG_PREFIX + ' ' + message)
  } catch {
    // Logging must never break the pre-step waterfall.
  }
}

/**
 * Concatenate every text block of one message (images/attachments ignored).
 * @param {object} message claimed message
 * @returns {string} plain text
 */
export function textOfMessage(message) {
  if (message === undefined || message === null || !Array.isArray(message.content)) return ''
  let text = ''
  for (const block of message.content) {
    if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
      text += block.text
    }
  }
  return text
}

/**
 * U14 gate predicate: a real browser-submitted prompt from the session owner.
 * rpcId is a plugin-self-restraint marker, not a security boundary (U-VALIDATION
 * section 7); the plugin itself never writes user-kind messages.
 * @param {object} message claimed message
 * @param {object} header session header
 * @returns {boolean} true for a browser user prompt
 */
export function isBrowserUserPrompt(message, header) {
  if (message === undefined || message === null || message.role !== 'user') return false
  const source = message.source
  if (source === undefined || source === null || typeof source !== 'object') return false
  if (source.kind !== 'user') return false
  if (!Object.hasOwn(source, 'rpcId')) return false
  if (typeof source.rpcId !== 'string' || source.rpcId.length === 0) return false
  if (Object.hasOwn(source, 'principal') && source.principal !== undefined) return false
  if (header === undefined || header === null || typeof header !== 'object') return false
  if (header.origin === 'subagent') return false
  if (header.parentSession !== undefined) return false
  return true
}

/**
 * Strict first-token /boost gesture on a real browser user prompt.
 * @param {object} message claimed message
 * @param {object} header session header
 * @returns {boolean} true when this is a /boost skill gesture
 */
export function isBoostSkillGesture(message, header) {
  if (!isBrowserUserPrompt(message, header)) return false
  return GESTURE_PATTERN.test(textOfMessage(message))
}

/**
 * Find the first /boost gesture among the step's claimed messages.
 * @param {object[]} messages claimed batch
 * @param {object} header session header
 * @returns {object | undefined} gesture message
 */
export function findBoostGesture(messages, header) {
  if (!Array.isArray(messages)) return undefined
  for (const message of messages) {
    if (isBoostSkillGesture(message, header)) return message
  }
  return undefined
}

/**
 * Authorized startedBy values. 'command' is accepted only for reading
 * historical state produced before stage 2.6 (never written again).
 * @param {unknown} value stored startedBy
 * @returns {boolean} whether the value may authorize plugin behavior
 */
export function isAuthorizedStartedBy(value) {
  return value === GESTURE_STARTED_BY || value === LEGACY_STARTED_BY
}

/**
 * Path of this session's gate state file.
 * @param {string} dshHome resolved DSH home
 * @param {string} sessionId session id
 * @returns {string} absolute path
 */
export function sessionStatePath(dshHome, sessionId) {
  const safe = String(sessionId).replace(/[^A-Za-z0-9._-]/gu, '_') || 'unknown'
  return join(dshHome, 'plugin-data', 'dsh-plugin-boost', 'sessions', safe + '.json')
}

/**
 * Read one session gate state (undefined when missing/invalid).
 * @param {string} dshHome resolved DSH home
 * @param {string} sessionId session id
 * @returns {object | undefined} stored state
 */
export function readSessionState(dshHome, sessionId) {
  try {
    return JSON.parse(readFileSync(sessionStatePath(dshHome, sessionId), 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * Synchronously and atomically record the native gesture gate state.
 * @param {{ dshHome: string, sessionId: string, startedAt?: string }} options state facts
 * @returns {{ ok: true, path: string, state: object } | { ok: false, error: string }} outcome
 */
export function writeSessionState(options) {
  try {
    const path = sessionStatePath(options.dshHome, options.sessionId)
    const state = {
      startedBy: GESTURE_STARTED_BY,
      startedAt: options.startedAt === undefined ? new Date().toISOString() : options.startedAt,
      sessionId: String(options.sessionId),
      skill: BOOST_SKILL_NAME,
      source: 'native-skill-gesture',
    }
    mkdirSync(dirname(path), { recursive: true })
    const tempPath = path + '.tmp'
    writeFileSync(tempPath, JSON.stringify(state, null, 2) + '\n', 'utf8')
    renameSync(tempPath, path)
    return { ok: true, path, state }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

/** Strip frontmatter and provenance lines from a SKILL.md text. */
function stripSkillText(raw) {
  return String(raw)
    .replace(FRONTMATTER, '')
    .split(/\r?\n/u)
    .filter((line) => !PROVENANCE_LINE.test(line))
    .join('\n')
    .trim()
}

/**
 * Read the boost skill body for the Q4 fallback: installed copy first, bundled
 * copy second.
 * @param {{ dshHome: string, pluginRoot: string }} options roots
 * @returns {{ body: string, path: string } | undefined} fallback body
 */
export function skillBodyForFallback(options) {
  const candidates = [
    join(options.dshHome, 'skills', BOOST_SKILL_NAME, 'SKILL.md'),
    join(options.pluginRoot, 'skills', BOOST_SKILL_NAME, 'SKILL.md'),
  ]
  for (const path of candidates) {
    try {
      const body = stripSkillText(readFileSync(path, 'utf8'))
      if (body.length > 0) return { body, path }
    } catch {
      // try the next candidate
    }
  }
  return undefined
}

/**
 * Render the visible fallback text (notice + wrapped skill body).
 * @param {string | undefined} body skill body
 * @param {string} reason why the native lookup failed
 * @returns {string} model-facing fallback text
 */
export function renderFallbackText(body, reason) {
  const notice = '[boost] 宿主技能目录未发现 boost 技能（' + reason + '）；已按 Q4 兜底注入内置技能正文。'
  if (body === undefined || body.length === 0) {
    return notice + '\n\n[boost] 兜底技能正文读取失败；请检查 $DSH_HOME/skills/boost/SKILL.md 后重试。'
  }
  return notice + '\n\n<skill_content name="boost">\n<skill_instructions>\n' + body + '\n</skill_instructions>\n</skill_content>'
}

/**
 * Build one non-user-source context message (never a user-kind synthetic input).
 * @param {{ kind: string, summary: string, text: string }} options message facts
 * @returns {object} plain UserMessage-shaped object with non-user source
 */
export function makeContextMessage(options) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: String(options.text) }],
    source: { kind: options.kind, form: 'notice', summary: String(options.summary) },
  }
}

/**
 * Order-independent skill-registry lookup for the Q4 fallback decision.
 * The preset's tool-skill listener is an outer pre-step layer (ZT26-005), so
 * the decision scan cannot see its injection; the registry lookup with the
 * agent scope is the authoritative signal.
 * @param {object} ctx host context
 * @param {object} agent claimed agent
 * @param {object} header session header
 * @param {object} payload pre-step payload
 * @returns {Promise<{ state: 'found' | 'not-found' | 'unavailable', reason?: string }>} lookup state
 */
async function lookupBoostSkill(ctx, agent, header, payload) {
  let skills
  try {
    skills = ctx !== undefined && ctx !== null && typeof ctx.get === 'function' ? ctx.get('skills') : undefined
  } catch (error) {
    return { state: 'unavailable', reason: errorMessage(error) }
  }
  if (skills === undefined || skills === null || typeof skills.get !== 'function') {
    return { state: 'unavailable', reason: 'skills service unavailable' }
  }
  try {
    const found = await skills.get(BOOST_SKILL_NAME, {
      cwd: header === undefined || header === null ? undefined : header.cwd,
      signal: payload === undefined ? undefined : payload.signal,
      scope: agent,
    })
    if (found !== undefined && found !== null) return { state: 'found' }
    return { state: 'not-found', reason: 'skills.get returned undefined' }
  } catch (error) {
    return { state: 'unavailable', reason: errorMessage(error) }
  }
}

/**
 * Register the agent/pre-step waterfall listener for the native /boost gesture.
 * @param {object} ctx host context (ctx.on / ctx.get)
 * @param {{ dshHome: string, pluginRoot: string, logger?: object }} options plugin facts
 * @returns {() => void} disposer returned by ctx.on
 */
export function registerBoostPreStep(ctx, options) {
  const dshHome = options.dshHome
  const pluginRoot = options.pluginRoot
  const logger = options.logger
  const listener = async (payload, next) => {
    const decision = await next()
    if (decision === undefined || decision === null || decision.kind !== 'enter') return decision
    try {
      if (payload !== undefined && payload !== null && payload.signal !== undefined && payload.signal.aborted) return decision
      const agent = payload === undefined || payload === null ? undefined : payload.agent
      const header = agent !== undefined && agent !== null && agent.session !== undefined ? agent.session.header : undefined
      const claimed = payload !== undefined && payload !== null && Array.isArray(payload.messages) ? payload.messages : []
      const gesture = findBoostGesture(claimed, header)
      if (gesture === undefined) return decision
      const sessionId = String(agent !== undefined && agent !== null && agent.id !== undefined ? agent.id : (header !== undefined && header !== null && header.id !== undefined ? header.id : ''))
      const injections = []
      const state = writeSessionState({ dshHome, sessionId })
      if (!state.ok) {
        warn(logger, 'gate state write failed: ' + state.error)
        injections.push(makeContextMessage({
          kind: NOTICE_SOURCE_KIND,
          summary: 'boost gate state write failed',
          text: '[boost] 门禁状态写入失败：' + state.error + '。本步技能手势继续，不影响任务。',
        }))
      }
      // boost has no panel/server/link side effect (Q3=(b)); the gate state is the only side effect.
      // ZT26-005: native-injection detection must not depend on the pre-step listener
      // order. The decision scan is only an extra dedupe when this listener is the
      // outer layer; the authoritative signal is the scoped skill-registry lookup.
      const nativeInjectedSeen = decision.messages.some((message) => message !== undefined && message !== null
        && message.source !== undefined && message.source !== null
        && message.source.kind === 'skill-invocation' && message.source.name === BOOST_SKILL_NAME)
      const lookup = await lookupBoostSkill(ctx, agent, header, payload)
      if (lookup.state === 'not-found' && !nativeInjectedSeen) {
        // Q4 fallback ONLY when the registry explicitly reports "not found".
        const fallback = skillBodyForFallback({ dshHome, pluginRoot })
        warn(logger, 'skill gesture fallback (not-found): ' + lookup.reason)
        injections.push(makeContextMessage({
          kind: FALLBACK_SOURCE_KIND,
          summary: 'boost skill fallback injection',
          text: renderFallbackText(fallback === undefined ? undefined : fallback.body, lookup.reason),
        }))
      } else if (lookup.state === 'unavailable' && !nativeInjectedSeen) {
        // Never inject a body on an indeterminate lookup: a blind duplicate could
        // contradict the host's own injection. Surface a truthful, body-free notice.
        warn(logger, 'skill gesture lookup unavailable: ' + lookup.reason)
        injections.push(makeContextMessage({
          kind: NOTICE_SOURCE_KIND,
          summary: 'boost skill lookup unavailable',
          text: '[boost] 技能手势已命中，但无法查询宿主技能目录（' + lookup.reason + '）；为避免重复注入，本步未追加技能正文。请检查技能安装后重试。',
        }))
      }
      if (injections.length === 0) return decision
      if (payload !== undefined && payload.signal !== undefined && payload.signal.aborted) return decision
      return { ...decision, messages: [...decision.messages, ...injections] }
    } catch (error) {
      warn(logger, 'gate listener failed: ' + errorMessage(error))
      try {
        const notice = makeContextMessage({
          kind: NOTICE_SOURCE_KIND,
          summary: 'boost gate failure',
          text: '[boost] 技能手势门禁执行失败：' + errorMessage(error) + '。本步继续；如需 boost 协议请手动读取 $DSH_HOME/skills/boost/SKILL.md。',
        })
        return { ...decision, messages: [...decision.messages, notice] }
      } catch {
        return decision
      }
    }
  }
  return ctx.on('agent/pre-step', listener)
}

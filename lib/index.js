/**
 * dsh-plugin-boost host entry (ESM, stage 2.6 R5 scheme A).
 *
 * apply() only:
 *   1. installs skills/boost/SKILL.md into $DSH_HOME/skills/boost/ (U15: the
 *      skill must exist before any session; idempotent + provenance-aware);
 *   2. registers the agent/pre-step slash-gesture gate (native /boost skill
 *      gesture: records startedBy='skill-gesture' and provides the Q4
 *      skill-body fallback notice).
 *
 * There is no host /boost slash command (R5 scheme A): /boost is the native
 * DSH user-invocable skill gesture. There is no client half, no server, no
 * pane-tab, no timer and no child process.
 *
 * COPIED-FROM: R5-chat-ux-and-wiring.md section 1.1 / 3.1 A-5;
 *              U-VALIDATION.md section 10 items 1-4, 7-8; PLAN v2 section 1.7.
 * copy-date: 2026-11-21 (stage 2.6 re-wiring)
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOG_PREFIX, resolveDshHome } from './paths.mjs'
import { registerBoostPreStep } from './pre-step.mjs'
import { ensureSkillInstalled } from './skill-install.mjs'

/** Cordis plugin identity for the host row. */
export const name = 'boost'

/** No host service is required: skills is optional (Q4 fallback covers absence). */
export const inject = []

/** Plugin package root: this entry lives in <root>/lib/index.js. */
const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Warn through the host logger without ever failing activation. */
function safeWarn(logger, message) {
  if (logger === undefined || logger === null || typeof logger.warn !== 'function') return
  try {
    logger.warn(LOG_PREFIX + ' ' + message)
  } catch {
    // Logging must never fail activation.
  }
}

/**
 * Install the bundled skill at apply time, then register the pre-step gate.
 * @param {{ on: Function, get?: Function, logger?: object }} ctx host context
 * @returns {void}
 */
export function apply(ctx) {
  const dshHome = resolveDshHome(process.env)
  const logger = ctx === undefined || ctx === null ? undefined : ctx.logger
  let initial
  try {
    initial = ensureSkillInstalled({ dshHome, pluginRoot: PLUGIN_ROOT, logger })
  } catch (error) {
    initial = {
      installed: false,
      skipped: false,
      reason: 'install-exception',
      warn: true,
      message: error instanceof Error ? error.message : String(error),
    }
  }
  if (initial !== undefined && initial.warn === true) {
    safeWarn(logger, '技能自安装未完成：' + initial.reason + (initial.message === undefined ? '' : '（' + initial.message + '）'))
  }
  registerBoostPreStep(ctx, { dshHome, pluginRoot: PLUGIN_ROOT, logger })
}

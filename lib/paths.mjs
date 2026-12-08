/**
 * boost path resolution: DSH_HOME and the boost skill install location.
 *
 * Rules (PLAN v2 §1.7):
 *   $DSH_HOME = process.env.DSH_HOME ?? join(os.homedir(), '.dsh')
 *   skill     = $DSH_HOME/skills/boost/SKILL.md
 *
 * COPIED-FROM: architecture spec §1.7 (lines 255-266)
 *              architecture spec §A.5
 * copy-date: 2026-11-19 (v2 B1)
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Log prefix reserved for this plugin (PLAN §1.4). */
export const LOG_PREFIX = '[boost]'

/** Skill name; also its directory name and frontmatter name (PLAN §1.7). */
export const SKILL_NAME = 'boost'

/**
 * Resolve the DeepSeek Harness config root.
 * @param {Record<string, string | undefined>} [env] environment snapshot
 * @returns {string} absolute DSH home path
 */
export function resolveDshHome(env = process.env) {
  const explicit = env === undefined || env === null ? undefined : env.DSH_HOME
  if (typeof explicit === 'string' && explicit.trim().length > 0) return explicit.trim()
  return join(homedir(), '.dsh')
}

/**
 * Directory that owns this plugin's skill.
 * @param {string} dshHome resolved DSH home
 * @returns {string} $DSH_HOME/skills/boost
 */
export function boostSkillDir(dshHome) {
  return join(dshHome, 'skills', SKILL_NAME)
}

/**
 * Exact SKILL.md path this plugin installs.
 * @param {string} dshHome resolved DSH home
 * @returns {string} $DSH_HOME/skills/boost/SKILL.md
 */
export function boostSkillPath(dshHome) {
  return join(boostSkillDir(dshHome), 'SKILL.md')
}

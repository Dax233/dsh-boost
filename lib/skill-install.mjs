/**
 * Idempotent self-installation of skills/boost/SKILL.md into
 * $DSH_HOME/skills/boost/SKILL.md, with provenance kept OUT of the model-visible
 * skill text (ZTB26-003) and a cross-plugin sidecar schema (ZTC26-007).
 *
 * Installed layout:
 *   $DSH_HOME/skills/boost/SKILL.md          = bundled SKILL.md verbatim (no marker)
 *   $DSH_HOME/skills/boost/.dsh-managed.json = sidecar provenance facts
 *
 * Sidecar (unified schema):
 *   {
 *     managedBy: 'dsh-plugin-boost',
 *     version, installedAt,
 *     bodySha256, bodyBytes,   // body AFTER frontmatter (trimmed)
 *     sourceSha256,            // SHA256 of the whole bundled SKILL.md file
 *     history: [...]           // previous managed bodies / migrated legacy markers
 *   }
 *
 * The installed SKILL.md bytes are byte-identical to the bundled file, so the
 * native skill-invocation body is 100% verbatim. Four judgement states
 * (PLAN §1.7; ZTB26-003/ZT26-007):
 *   1. target absent                              -> write SKILL + sidecar (installed)
 *   2. no in-body marker AND body == bundled      -> repair sidecar only (identical)
 *   3. managed sidecar (new schema) matches the
 *      installed body; OR legacy sidecar/marker
 *      matches and is same-release/known         -> rewrite SKILL + sidecar (upgraded-from-provenance)
 *   4. anything else                              -> no write (user-modified, warn)
 *
 * Legacy compatibility: installed files from earlier releases carried the marker
 * inside SKILL.md (INSTALLED-BODY-SHA256 at the end, or older "SHA256:<hex>" near
 * the top), and earlier sidecars used {schemaVersion, plugin, ...}. Those are
 * recognized read-only, migrated into history, and removed from the SKILL text.
 * The legacy in-body marker hash is a whole-file hash (marker lines removed,
 * trailing whitespace trimmed); it is kept separate from the new frontmatter-body
 * hash used by the sidecar.
 *
 * COPIED-FROM: architecture spec §1.7, §2.2, §5.2;
 *              v2/sandbox/audit/S26B-ZERO-TRUST.md ZTB26-003;
 *              v2/sandbox/audit/S26C-ZERO-TRUST.md ZTC26-006/007
 * copy-date: 2026-11-23 (unified sidecar schema)
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { boostSkillPath, LOG_PREFIX } from './paths.mjs'

/** Scoped plugin identity used by legacy marker parsing. */
export const PLUGIN_NAME = '@dsh-agy/dsh-plugin-boost'

/** Unified sidecar managedBy value (cross-plugin schema, short plugin name). */
export const MANAGED_BY = 'dsh-plugin-boost'

/**
 * Unified body algorithm (three plugins, ZTD26-02): the host injects the
 * installed SKILL.md with its YAML frontmatter removed and the remainder
 * trimmed. bodySha256/bodyBytes are computed from those UTF-8 bytes.
 */
export const BODY_ALGORITHM = 'frontmatter-stripped + trim, UTF-8'

/** Provenance key kept for the verify-skill four-state JSON contract. */
export const PROVENANCE_KEY = 'INSTALLED-BODY-SHA256'

/** Sidecar filename inside the installed skill directory. */
export const SIDECAR_FILENAME = '.dsh-managed.json'

/**
 * Known historical body hashes (legacy whole-file marker hashes and previous
 * bundled frontmatter-stripped body hashes). Used to recognize and auto-upgrade
 * pre-sidecar or sidecarless historical installations cleanly.
 */
export const KNOWN_HISTORICAL_BODY_SHA256S = Object.freeze([
  '39f37025469614d00c1f58b89ca41d7248c1db5e79a55c9aea8bf1f5bd626a19',
  '628436df7d887ea08ee4d350a32671ac4a8e58d5bb527d8ccfa4ab3273b8b5aa',
  'fa9a9ce558999ade9fe65b2661e55b7524c87d6186c63c9c1aa1b98cd5c51b91',
  '7cf6eddc49806b9c7f2d57b521bd56842287432d7b4a3ed0857e09836f6aed87',
  'fbdb1599bfc62b1360be44a293a702ab83bd9bbd23eef777b0d62187048057ea',
  'd523c151e543eae3f90010e254a49776f305b0b9b250526c900044abf9d2bd1b',
])

/** Temporary suffix of the atomic writes (same directory, renamed over target). */
const TEMP_SUFFIX = '.tmp'

/** Any legacy in-body provenance line, for stripping/hash and migration. */
const PROVENANCE_ANY_LINE = /^\s*<!--\s*INSTALLED-BY:.*-->\s*$/u

/** Legacy in-body marker: INSTALLED-BODY-SHA256:<hex>. */
const PROVENANCE_LINE = /^\s*<!--\s*INSTALLED-BY:\s*@dsh-agy\/dsh-plugin-boost@([^\s]+)\s+INSTALLED-BODY-SHA256:\s*([0-9a-f]{64})\s*-->\s*$/u

/** Older legacy in-body marker: SHA256:<hex> near the top of the file. */
const LEGACY_PROVENANCE_LINE = /^\s*<!--\s*INSTALLED-BY:\s*@dsh-agy\/dsh-plugin-boost@([^\s]+)\s+SHA256:\s*([0-9a-f]{64})\s*-->\s*$/u

/** Path of the bundled skill inside the plugin package. */
function bundledSkillPath(pluginRoot) {
  return join(pluginRoot, 'skills', 'boost', 'SKILL.md')
}

/** Read the plugin version without importing package.json (link installs have no bundler). */
export function readPluginVersion(pluginRoot) {
  const packageJsonPath = join(pluginRoot, 'package.json')
  const parsed = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
  return typeof parsed.version === 'string' && parsed.version.length > 0 ? parsed.version : '0.0.0'
}

/** Read the bundled skill body that ships in this package. */
export function readBundledSkill(pluginRoot) {
  return readFileSync(bundledSkillPath(pluginRoot), 'utf8')
}

/**
 * Normalize legacy whole-file hashing: trailing whitespace is ignored.
 * @param {unknown} content candidate text
 * @returns {string} content without trailing whitespace
 */
export function normalizeSkillContent(content) {
  return String(content).replace(/[ \t\r\n]+$/u, '')
}

/**
 * Drop every legacy in-body provenance line from a text.
 * @param {unknown} content candidate text
 * @returns {string} text without provenance lines
 */
export function stripProvenanceLines(content) {
  return String(content)
    .split(/\r?\n/u)
    .filter((line) => !PROVENANCE_ANY_LINE.test(line))
    .join('\n')
}

/**
 * Legacy whole-file body hash (marker lines removed, trailing whitespace
 * ignored). Used only to recognize/migrate pre-sidecar marker installs.
 * @param {unknown} content candidate text
 * @returns {string} lowercase hex digest
 */
export function bodySha256(content) {
  return createHash('sha256')
    .update(normalizeSkillContent(stripProvenanceLines(content)), 'utf8')
    .digest('hex')
}

/**
 * Host-injected skill body: BODY_ALGORITHM ('frontmatter-stripped + trim').
 * This is the exact text the host injects and the value the unified sidecar
 * records as bodySha256/bodyBytes.
 * @param {unknown} content SKILL.md text
 * @returns {string} body text
 */
export function skillBodyText(content) {
  const raw = String(content)
  let body = raw
  if (raw.startsWith('---')) {
    const frontmatter = /^---\r?\n(?:[\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u.exec(raw)
    if (frontmatter !== null) body = raw.slice(frontmatter[0].length)
  }
  return body.trim()
}

/**
 * SHA256 of the host-injected body (BODY_ALGORITHM: frontmatter-stripped + trim).
 * @param {unknown} content SKILL.md text
 * @returns {string} lowercase hex digest
 */
export function skillBodySha256(content) {
  return createHash('sha256').update(skillBodyText(content), 'utf8').digest('hex')
}

/**
 * UTF-8 byte length of the host-injected body (BODY_ALGORITHM).
 * @param {unknown} content SKILL.md text
 * @returns {number} UTF-8 byte length
 */
export function skillBodyBytes(content) {
  return Buffer.byteLength(skillBodyText(content), 'utf8')
}

/**
 * SHA256 of the whole SKILL.md file bytes (as read; used for sourceSha256).
 * @param {unknown} content SKILL.md text
 * @returns {string} lowercase hex digest
 */
export function sourceSha256(content) {
  return createHash('sha256').update(String(content), 'utf8').digest('hex')
}

/**
 * Full-content identity hash (trailing whitespace ignored). Used by tests to
 * prove a skip never rewrites SKILL.md.
 * @param {unknown} content candidate text
 * @returns {string} lowercase hex digest
 */
export function hashSkillContent(content) {
  return createHash('sha256').update(normalizeSkillContent(content), 'utf8').digest('hex')
}

/**
 * Parse a legacy in-body marker (read-only; migration support).
 * @param {unknown} content installed SKILL.md text
 * @returns {{ version: string, hash: string, line: string, format: 'provenance' | 'legacy-sha256' } | undefined} marker facts
 */
export function parseProvenance(content) {
  const lines = String(content).split(/\r?\n/u)
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]
    const current = PROVENANCE_LINE.exec(line)
    if (current !== null) return { version: current[1], hash: current[2], line, format: 'provenance' }
    const legacy = LEGACY_PROVENANCE_LINE.exec(line)
    if (legacy !== null) return { version: legacy[1], hash: legacy[2], line, format: 'legacy-sha256' }
  }
  return undefined
}

/**
 * Installed SKILL.md content: the bundled file verbatim (ZTB26-003).
 * @param {string} bundledContent bundled SKILL.md text
 * @param {string} [version] unused backward-compatible parameter
 * @returns {string} installed SKILL.md content
 */
export function renderManagedSkill(bundledContent, version) {
  return String(bundledContent)
}

/** Path of the provenance sidecar next to an installed SKILL.md. */
export function managedSidecarPath(skillPath) {
  return join(dirname(skillPath), SIDECAR_FILENAME)
}

/**
 * Read the sidecar; bodySha256/bodyBytes must follow BODY_ALGORITHM
 * (frontmatter-stripped + trim). Also accepts the earlier {schemaVersion,
 * plugin} schema for migration. Undefined when absent/invalid.
 * @param {string} skillPath installed SKILL.md path
 * @returns {object | undefined} sidecar facts
 */
export function readSidecar(skillPath) {
  try {
    const parsed = JSON.parse(readFileSync(managedSidecarPath(skillPath), 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return undefined
    if (typeof parsed.bodySha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(parsed.bodySha256)) return undefined
    if (typeof parsed.version !== 'string') return undefined
    const unified = parsed.managedBy === MANAGED_BY
    const legacySchema = parsed.schemaVersion === 1 && parsed.plugin === PLUGIN_NAME
    if (!unified && !legacySchema) return undefined
    return parsed
  } catch {
    return undefined
  }
}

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

/** Warn through the host logger when one was supplied; never throw. */
function warn(logger, message) {
  if (logger === undefined || logger === null || typeof logger.warn !== 'function') return
  try {
    logger.warn(LOG_PREFIX + ' ' + message)
  } catch {
    // A logger failure must not break the command or plugin activation.
  }
}

/** Four-state facts shared by every outcome (verify-skill JSON contract). */
function provenanceFields(bundledContent) {
  return {
    bodySha256: skillBodySha256(bundledContent),
    bodyBytes: skillBodyBytes(bundledContent),
    sourceSha256: sourceSha256(bundledContent),
    provenance: PROVENANCE_KEY + ':' + skillBodySha256(bundledContent),
  }
}

/** Atomic write: write a sibling temp file, then rename it over the target. */
function writeAtomic(targetPath, content) {
  mkdirSync(dirname(targetPath), { recursive: true })
  const tempPath = targetPath + TEMP_SUFFIX
  writeFileSync(tempPath, content, 'utf8')
  try {
    renameSync(tempPath, targetPath)
  } catch (error) {
    try {
      rmSync(tempPath, { force: true })
    } catch {
      // Best effort cleanup; the original failure is the one that matters.
    }
    throw error
  }
}

/**
 * Build the unified sidecar object for one installation. bodySha256/bodyBytes
 * use BODY_ALGORITHM (frontmatter-stripped + trim); sourceSha256 is the whole
 * SKILL.md file SHA.
 */
function buildSidecar(options) {
  const content = options.bundledContent
  return {
    managedBy: MANAGED_BY,
    version: options.version,
    installedAt: new Date().toISOString(),
    bodySha256: skillBodySha256(content),
    bodyBytes: skillBodyBytes(content),
    sourceSha256: sourceSha256(content),
    history: Array.isArray(options.history) ? options.history : [],
  }
}

/** Sidecar summary exposed to callers/tests/CLI (BODY_ALGORITHM fields). */
function sidecarSummary(sidecar, skillPath) {
  return {
    path: managedSidecarPath(skillPath),
    managedBy: typeof sidecar.managedBy === 'string' ? sidecar.managedBy : undefined,
    version: sidecar.version,
    installedAt: sidecar.installedAt,
    bodySha256: sidecar.bodySha256,
    bodyBytes: sidecar.bodyBytes,
    sourceSha256: sidecar.sourceSha256,
    history: Array.isArray(sidecar.history) ? sidecar.history : [],
  }
}

/** Result for an install attempt that could not touch the target. */
function failureResult(reason, targetPath, error, logger, fields, message) {
  const detail = message === undefined ? errorMessage(error) : message
  warn(logger, '技能自安装失败（' + reason + '）：' + detail)
  return {
    installed: false,
    skipped: false,
    reason,
    warn: true,
    path: targetPath,
    ...(fields === undefined ? {} : fields),
    message: detail,
  }
}

/** Write SKILL.md verbatim + unified sidecar, and report the outcome; never throws. */
function commitManagedSkill(targetPath, bundledContent, version, reason, history, fields, logger) {
  try {
    writeAtomic(targetPath, bundledContent)
    const sidecar = buildSidecar({ version, bundledContent, history })
    writeAtomic(managedSidecarPath(targetPath), JSON.stringify(sidecar, null, 2) + '\n')
    return {
      installed: true,
      skipped: false,
      reason,
      path: targetPath,
      bytes: Buffer.byteLength(bundledContent, 'utf8'),
      ...fields,
      sidecarPath: managedSidecarPath(targetPath),
      sidecar: sidecarSummary(sidecar, targetPath),
    }
  } catch (error) {
    return failureResult('write-failed', targetPath, error, logger, fields)
  }
}

/** Repair/write the sidecar without touching SKILL.md (identical path). */
function ensureSidecarCurrent(targetPath, version, bundledContent, logger) {
  const existing = readSidecar(targetPath)
  const currentNew = existing !== undefined
    && existing.managedBy === MANAGED_BY
    && existing.version === version
    && existing.bodySha256 === skillBodySha256(bundledContent)
    && existing.sourceSha256 === sourceSha256(bundledContent)
  if (currentNew) return { ok: true, sidecar: sidecarSummary(existing, targetPath) }
  let history = []
  if (existing !== undefined) {
    if (existing.managedBy === MANAGED_BY && Array.isArray(existing.history)) {
      history = existing.history
    } else {
      history = [{ version: existing.version, bodySha256: existing.bodySha256, installedAt: existing.installedAt, source: 'previous-sidecar-legacy-schema' }]
    }
  }
  try {
    const sidecar = buildSidecar({ version, bundledContent, history })
    writeAtomic(managedSidecarPath(targetPath), JSON.stringify(sidecar, null, 2) + '\n')
    return { ok: true, sidecar: sidecarSummary(sidecar, targetPath) }
  } catch (error) {
    warn(logger, '技能 sidecar 写入失败：' + errorMessage(error))
    return { ok: false, error: errorMessage(error) }
  }
}

/**
 * Ensure $DSH_HOME/skills/boost/SKILL.md is the current plugin-managed version.
 * Never throws: every filesystem/parse failure becomes a warn result.
 * @param {{
 *   dshHome?: string,
 *   pluginRoot?: string,
 *   logger?: object,
 *   knownHistoricalBodySha256s?: readonly string[],
 * }} [options] known legacy hashes are injectable for tests
 * @returns {object} install outcome (four-state fields + sidecar facts)
 */
export function ensureSkillInstalled(options = {}) {
  const dshHome = options.dshHome
  const pluginRoot = options.pluginRoot
  const logger = options.logger
  const known = new Set((options.knownHistoricalBodySha256s === undefined
    ? KNOWN_HISTORICAL_BODY_SHA256S
    : options.knownHistoricalBodySha256s).map((value) => String(value).toLowerCase()))
  const targetPath = boostSkillPath(dshHome)
  let bundledContent
  try {
    bundledContent = readBundledSkill(pluginRoot)
  } catch (error) {
    return failureResult('missing-bundled-skill', targetPath, error, logger)
  }
  const fields = provenanceFields(bundledContent)
  let version
  try {
    version = readPluginVersion(pluginRoot)
  } catch (error) {
    return failureResult('missing-package-version', targetPath, error, logger, fields)
  }
  let existing
  try {
    existing = existsSync(targetPath) ? readFileSync(targetPath, 'utf8') : undefined
  } catch (error) {
    return failureResult('read-failed', targetPath, error, logger, fields)
  }
  if (existing === undefined) {
    return commitManagedSkill(targetPath, bundledContent, version, 'installed', [], fields, logger)
  }
  const existingSkillBodySha256 = skillBodySha256(existing)
  const existingLegacyBodySha256 = bodySha256(existing)
  const hasInBodyMarker = String(existing).split(/\r?\n/u).some((line) => PROVENANCE_ANY_LINE.test(line))
  if (!hasInBodyMarker
    && existingSkillBodySha256 === fields.bodySha256
    && existing === bundledContent) {
    // SKILL.md is already the verbatim bundled body; only repair the sidecar.
    const repaired = ensureSidecarCurrent(targetPath, version, bundledContent, logger)
    return {
      installed: false,
      skipped: true,
      reason: 'identical',
      path: targetPath,
      ...fields,
      ...(repaired.sidecar === undefined ? {} : { sidecarPath: repaired.sidecar.path, sidecar: repaired.sidecar }),
    }
  }
  const sidecar = readSidecar(targetPath)
  const isUnifiedSidecar = sidecar !== undefined && sidecar.managedBy === MANAGED_BY
  if (isUnifiedSidecar && sidecar.bodySha256 === existingSkillBodySha256) {
    // Any sidecar written by this plugin vouches for the installed directory;
    // upgrading across releases therefore needs no manual fingerprint entry.
    const replaced = {
      version: sidecar.version,
      bodySha256: sidecar.bodySha256,
      sourceSha256: sidecar.sourceSha256,
      installedAt: sidecar.installedAt,
      source: 'previous-sidecar',
    }
    const history = (Array.isArray(sidecar.history) ? sidecar.history : []).concat([replaced])
    return commitManagedSkill(targetPath, bundledContent, version, 'upgraded-from-provenance', history, fields, logger)
  }
  const isLegacySchemaSidecar = sidecar !== undefined && sidecar.managedBy !== MANAGED_BY
  if (isLegacySchemaSidecar && sidecar.bodySha256 === existingLegacyBodySha256) {
    const history = [{
      version: sidecar.version,
      bodySha256: sidecar.bodySha256,
      installedAt: sidecar.installedAt,
      source: 'previous-sidecar-legacy-schema',
    }]
    return commitManagedSkill(targetPath, bundledContent, version, 'upgraded-from-provenance', history, fields, logger)
  }
  const marker = parseProvenance(existing)
  if (marker !== undefined
    && existingLegacyBodySha256 === marker.hash
    && (marker.version === version || known.has(marker.hash))) {
    const history = [{
      version: marker.version,
      bodySha256: marker.hash,
      source: 'legacy-marker',
      format: marker.format,
      installedAt: new Date().toISOString(),
    }]
    return commitManagedSkill(targetPath, bundledContent, version, 'upgraded-from-provenance', history, fields, logger)
  }
  if (!hasInBodyMarker && (known.has(existingSkillBodySha256) || known.has(existingLegacyBodySha256))) {
    const matchedHash = known.has(existingSkillBodySha256) ? existingSkillBodySha256 : existingLegacyBodySha256
    const history = [{
      version: sidecar !== undefined && typeof sidecar.version === 'string' ? sidecar.version : '0.1.0',
      bodySha256: matchedHash,
      source: 'historical-body-sha256',
      installedAt: new Date().toISOString(),
    }]
    return commitManagedSkill(targetPath, bundledContent, version, 'upgraded-from-provenance', history, fields, logger)
  }
  warn(
    logger,
    '检测到用户改写的技能文件，未覆盖：' + targetPath + '（如需重装请先移走该文件）',
  )
  return {
    installed: false,
    skipped: false,
    reason: 'user-modified',
    warn: true,
    path: targetPath,
    ...fields,
    message: 'existing skill file has no matching plugin provenance or has been edited by the user',
  }
}

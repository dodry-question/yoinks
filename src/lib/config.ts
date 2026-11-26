import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** What yoinks remembers between runs. Everything is opt-out: the defaults
 * embed tags/cover art, and only the flags or the in-app toggles change that. */
export type Settings = {
  embedMetadata: boolean
  embedThumbnail: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  embedMetadata: true,
  embedThumbnail: true,
}

export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  const xdg = env.XDG_CONFIG_HOME?.trim()
  const base = xdg && path.isAbsolute(xdg) ? xdg : path.join(os.homedir(), '.config')
  return path.join(base, 'yoinks')
}

export function settingsPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(configDir(env), 'config.json')
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) as Record<string, unknown>
    return {
      embedMetadata: asBoolean(raw.embedMetadata) ?? DEFAULT_SETTINGS.embedMetadata,
      embedThumbnail: asBoolean(raw.embedThumbnail) ?? DEFAULT_SETTINGS.embedThumbnail,
    }
  } catch {
    // missing or malformed config is not an error — start from the defaults
    return {...DEFAULT_SETTINGS}
  }
}

/** Persist a partial update and return the merged settings. Best effort: a
 * read-only home directory must never break a download. */
export function saveSettings(patch: Partial<Settings>): Settings {
  const next = {...loadSettings(), ...patch}
  try {
    fs.mkdirSync(configDir(), {recursive: true})
    const file = settingsPath()
    const tmp = `${file}.tmp`
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`)
    fs.renameSync(tmp, file)
  } catch {
    // settings are a convenience — never let them break a download
  }
  return next
}

/** Expand the `$HOME` / `~` forms that user-dirs.dirs uses. */
function expandHome(value: string, home = os.homedir()): string {
  if (value === '~') return home
  if (value.startsWith('~/')) return path.join(home, value.slice(2))
  if (value === '$HOME') return home
  if (value.startsWith('$HOME/')) return path.join(home, value.slice(6))
  return value
}

/** Parse xdg-user-dirs' `XDG_DOWNLOAD_DIR="$HOME/Downloads"` line. Exported
 * for tests; returns undefined when the file has no usable entry. */
export function parseUserDirs(text: string, home = os.homedir()): string | undefined {
  for (const line of text.split('\n')) {
    const match = /^\s*XDG_DOWNLOAD_DIR\s*=\s*"([^"]*)"/.exec(line)
    if (!match?.[1]) continue
    const dir = expandHome(match[1], home)
    // relative entries are ignored by xdg-user-dirs itself — don't trust them
    if (path.isAbsolute(dir)) return dir
  }
  return undefined
}

/** The real Downloads folder: XDG_DOWNLOAD_DIR from user-dirs.dirs when set,
 * otherwise ~/Downloads. Localized names (e.g. ~/Загрузки) are respected. */
export function downloadsDir(env: NodeJS.ProcessEnv = process.env): string {
  const direct = env.XDG_DOWNLOAD_DIR?.trim()
  if (direct) {
    const expanded = expandHome(direct)
    if (path.isAbsolute(expanded)) return expanded
  }
  try {
    const configHome = env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config')
    const parsed = parseUserDirs(fs.readFileSync(path.join(configHome, 'user-dirs.dirs'), 'utf8'))
    if (parsed) return parsed
  } catch {
    // no user-dirs.dirs — fall through to the conventional path
  }
  return path.join(os.homedir(), 'Downloads')
}

/** `-o` wins over the configured Downloads folder; `~` is expanded. */
export function resolveOutputDir(outputDir?: string): string {
  if (!outputDir) return downloadsDir()
  return path.resolve(expandHome(outputDir))
}

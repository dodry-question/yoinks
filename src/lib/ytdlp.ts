import {spawn, type ChildProcess} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createReadStream, createWriteStream} from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {formatBytes} from './format.js'

const YOINKS_DIR = path.join(os.homedir(), '.yoinks', 'bin')
const RELEASE_BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download'
// YouTube changes often enough that an old yt-dlp fails with "Requested
// format is not available" — don't trust a system binary that has gone stale
const MAX_AGE_DAYS = 60

function ytDlpAssetName(): string {
  if (process.platform === 'win32') return 'yt-dlp.exe'
  if (process.platform === 'darwin') return 'yt-dlp_macos'
  return process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux'
}

// async on purpose: a spawnSync here blocks the event loop, which freezes
// ink mid-frame — the user hits enter and sees nothing until it returns
function commandWorks(cmd: string, args: string[]): Promise<boolean> {
  return new Promise(resolve => {
    let child
    try {
      child = spawn(cmd, args, {stdio: 'ignore', timeout: 10_000})
    } catch {
      resolve(false)
      return
    }
    child.on('error', () => resolve(false))
    child.on('close', code => resolve(code === 0))
  })
}

function commandOutput(cmd: string, args: string[]): Promise<string | undefined> {
  return new Promise(resolve => {
    let child
    try {
      child = spawn(cmd, args, {stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000})
    } catch {
      resolve(undefined)
      return
    }
    let out = ''
    child.stdout.on('data', chunk => (out += chunk))
    child.on('error', () => resolve(undefined))
    child.on('close', code => resolve(code === 0 ? out.trim() : undefined))
  })
}

/** yt-dlp versions are dates ("2026.10.21", sometimes with a build suffix).
 * true = fresh, false = too old, undefined = not runnable. */
async function isFresh(cmd: string): Promise<boolean | undefined> {
  const version = await commandOutput(cmd, ['--version'])
  if (version === undefined) return undefined
  const match = /^(\d{4})\.(\d{2})\.(\d{2})/.exec(version)
  if (!match) return true
  const released = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return Date.now() - released <= MAX_AGE_DAYS * 86_400_000
}

function runQuiet(command: string, args: string[]): Promise<void> {
  return new Promise(resolve => {
    let child
    try {
      child = spawn(command, args, {stdio: 'ignore'})
    } catch {
      resolve()
      return
    }
    child.on('error', () => resolve())
    child.on('close', () => resolve())
  })
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

/** The release publishes SHA2-256SUMS next to the binaries. Verify the copy we
 * just downloaded — a tampered download must never become an executed binary. */
async function verifyYtDlpChecksum(file: string, asset: string, signal?: AbortSignal): Promise<void> {
  const response = await fetch(`${RELEASE_BASE}/SHA2-256SUMS`, {signal})
  if (!response.ok) {
    throw new Error(`Could not verify yt-dlp (${response.status} fetching checksums). Check your connection and try again.`)
  }
  const rows = (await response.text()).split('\n').map(line => line.trim())
  const expected = rows
    .map(row => row.split(/\s+/))
    .find(parts => parts[1] === asset || parts[1] === `*${asset}`)?.[0]
    ?.toLowerCase()
  if (!expected) throw new Error(`The yt-dlp release has no checksum for ${asset} — refusing to run it.`)
  const actual = await sha256File(file)
  if (actual !== expected) {
    throw new Error('Downloaded yt-dlp failed its checksum check — refusing to run it.')
  }
}

async function fetchYtDlp(local: string, signal?: AbortSignal): Promise<void> {
  const asset = ytDlpAssetName()
  const response = await fetch(`${RELEASE_BASE}/${asset}`, {signal})
  if (!response.ok || !response.body) {
    throw new Error(`Could not download yt-dlp (${response.status}). Check your connection and try again.`)
  }
  const tmp = `${local}.download`
  try {
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(tmp), {signal})
    await verifyYtDlpChecksum(tmp, asset, signal)
    await fs.chmod(tmp, 0o755)
    await fs.rename(tmp, local)
  } catch (error) {
    await fs.rm(tmp, {force: true}).catch(() => {})
    throw error
  }
}

/**
 * Resolve a usable yt-dlp binary: a fresh system install first, then our own
 * copy (self-updated when stale), downloading a verified binary if needed.
 * A stale system install is the last resort — better than nothing offline.
 */
export async function ensureYtDlp(onStatus: (message: string) => void, signal?: AbortSignal): Promise<string> {
  const system = await isFresh('yt-dlp')
  if (system) return 'yt-dlp'

  const local = path.join(YOINKS_DIR, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp')
  const own = await isFresh(local)
  if (own) return local

  if (own === false) {
    onStatus('updating yt-dlp…')
    await runQuiet(local, ['-U'])
    if (await commandWorks(local, ['--version'])) return local
  }

  onStatus('first run: fetching yt-dlp…')
  try {
    await fs.mkdir(YOINKS_DIR, {recursive: true})
    await fetchYtDlp(local, signal)
    return local
  } catch (error) {
    // offline with an older system binary still beats refusing to start
    if (system === false && !signal?.aborted) return 'yt-dlp'
    throw error
  }
}

/**
 * Find ffmpeg for stream merging / mp3 extraction: system install first,
 * ffmpeg-static as fallback. Returns undefined if neither exists — yt-dlp
 * still works for single-file formats without it.
 */
let ffmpegPathPromise: Promise<string | undefined> | undefined

export async function findFfmpeg(): Promise<string | undefined> {
  ffmpegPathPromise ??= (async () => {
    if (await commandWorks('ffmpeg', ['-version'])) return undefined // on PATH, yt-dlp finds it itself
    try {
      const mod = await import('ffmpeg-static')
      const ffmpegPath = (mod.default ?? mod) as unknown as string | null
      if (ffmpegPath && (await commandWorks(ffmpegPath, ['-version']))) return ffmpegPath
    } catch {
      // ffmpeg-static not installed or unsupported platform
    }
    return undefined
  })()
  return ffmpegPathPromise
}

export type VideoInfo = {
  id?: string
  title: string
  uploader?: string
  duration?: number
  webpage_url?: string
  extractor_key?: string
  formats?: RawFormat[]
}

type RawFormat = {
  format_id: string
  ext?: string
  vcodec?: string
  acodec?: string
  height?: number
  width?: number
  abr?: number
  tbr?: number
  filesize?: number
  filesize_approx?: number
}

export type ProbeResult = {
  info: VideoInfo
  /** Raw -J output saved to disk so downloads can skip re-extraction via --load-info-json. */
  infoJsonPath: string
}

// YouTube's default clients increasingly hand out signed URLs that 403 without
// a PO token. The mweb client sidesteps that for most public videos, so retry
// once through it when the default path fails — see the yt-dlp PO Token guide.
const YOUTUBE_MWEB_FALLBACK_ARGS = ['--extractor-args', 'youtube:player-client=mweb']

function isForbiddenError(message: string): boolean {
  return /HTTP Error 403/i.test(message)
}

function runYtDlpJson(ytdlp: string, url: string, extraArgs: string[], signal?: AbortSignal): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(ytdlp, ['-J', '--no-playlist', '--no-warnings', ...extraArgs, url], {signal})
    let out = ''
    let stderr = ''
    child.stdout.on('data', chunk => (out += chunk))
    child.stderr.on('data', chunk => (stderr += chunk))
    child.on('error', reject)
    child.on('close', code => {
      if (code !== 0) {
        reject(new Error(cleanYtDlpError(stderr) || `yt-dlp exited with code ${code}`))
      } else {
        resolve(out)
      }
    })
  })
}

export async function probe(ytdlp: string, url: string, signal?: AbortSignal): Promise<ProbeResult> {
  let stdout: string
  try {
    stdout = await runYtDlpJson(ytdlp, url, [], signal)
  } catch (error) {
    if (!(error instanceof Error) || signal?.aborted || !isForbiddenError(error.message)) throw error
    stdout = await runYtDlpJson(ytdlp, url, YOUTUBE_MWEB_FALLBACK_ARGS, signal)
  }

  let info: VideoInfo
  try {
    info = JSON.parse(stdout) as VideoInfo
  } catch {
    throw new Error('Could not parse video info from yt-dlp.')
  }

  const infoJsonPath = path.join(os.tmpdir(), `yoinks-info-${process.pid}-${Date.now()}.json`)
  await fs.writeFile(infoJsonPath, stdout)
  return {info, infoJsonPath}
}

export type DownloadChoice = {
  label: string
  kind: 'video' | 'audio'
  args: string[]
}

export type ChoiceOptions = {
  /** write tags (title/artist/date…) into the file */
  embedMetadata?: boolean
  /** embed the thumbnail as cover art */
  embedThumbnail?: boolean
}

const MAX_VIDEO_CHOICES = 8

// Prefer H.264/AAC at the same resolution: yt-dlp's default ranking picks AV1
// or VP9 + Opus, which lands in an mp4 that QuickTime, iOS and some editors
// refuse to open. This is a preference (a sort), never a hard filter — a
// video that only exists as AV1 still downloads.
const COMPATIBLE_SORT = ['-S', 'res,fps,vcodec:h264,acodec:aac']

export function buildChoices(info: VideoInfo, options: ChoiceOptions = {}): DownloadChoice[] {
  const {embedMetadata = false, embedThumbnail = false} = options
  const formats = info.formats ?? []
  const choices: DownloadChoice[] = []

  const audioOnly = formats.filter(f => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none'))
  const bestAudio = [...audioOnly].sort((a, b) => (b.abr ?? b.tbr ?? 0) - (a.abr ?? a.tbr ?? 0))[0]
  const audioSize = bestAudio?.filesize ?? bestAudio?.filesize_approx

  const videos = formats.filter(f => f.vcodec && f.vcodec !== 'none' && f.height)
  const heights = [...new Set(videos.map(f => f.height as number))].sort((a, b) => b - a)

  for (const height of heights.slice(0, MAX_VIDEO_CHOICES)) {
    const candidates = videos.filter(f => f.height === height)
    const best = [...candidates].sort((a, b) => scoreVideo(b) - scoreVideo(a))[0]
    const muxed = best.acodec && best.acodec !== 'none'
    const size = (best.filesize ?? best.filesize_approx ?? 0) + (muxed ? 0 : audioSize ?? 0)
    const sizeLabel = size > 0 ? ` · ~${formatBytes(size)}` : ''
    const args = [
      '-f',
      `bv*[height=${height}]+ba/b[height=${height}]/bv*[height<=${height}]+ba/b`,
      '--merge-output-format',
      'mp4',
      ...COMPATIBLE_SORT,
    ]
    if (embedMetadata) args.push('--embed-metadata')
    if (embedThumbnail) args.push('--embed-thumbnail')
    choices.push({kind: 'video', label: `${height}p · mp4${sizeLabel}`, args})
  }

  if (choices.length === 0) {
    const args = ['-f', 'bv*+ba/b', '--merge-output-format', 'mp4', ...COMPATIBLE_SORT]
    if (embedMetadata) args.push('--embed-metadata')
    if (embedThumbnail) args.push('--embed-thumbnail')
    choices.push({kind: 'video', label: 'best available · mp4', args})
  }

  const audioSizeLabel = audioSize ? ` · ~${formatBytes(audioSize)}` : ''
  const audioArgs = ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0', ...COMPATIBLE_SORT]
  if (embedMetadata) {
    // split an "Artist - Title" title into the two tags; when the title does
    // not match, yt-dlp keeps the original one
    audioArgs.push('--parse-metadata', 'title:(?P<artist>.+?) - (?P<title>.+)', '--embed-metadata')
  }
  if (embedThumbnail) audioArgs.push('--embed-thumbnail')
  choices.push({
    kind: 'audio',
    label: `audio only · mp3${audioSizeLabel}`,
    args: audioArgs,
  })

  return choices
}

function scoreVideo(f: RawFormat): number {
  let score = f.tbr ?? 0
  if (f.ext === 'mp4') score += 10_000
  if (f.vcodec?.startsWith('avc')) score += 5_000
  return score
}

export type DownloadProgress = {
  downloadedBytes: number
  totalBytes?: number
  speed?: number
  eta?: number
  part: number
  /** How many files this download resolves to (video+audio merges are 2). */
  totalParts: number
}

export type DownloadHandlers = {
  onProgress: (progress: DownloadProgress) => void
  onProcessing: () => void
}

const PROGRESS_PREFIX = 'YOINK|'
const PROGRESS_TEMPLATE = `${PROGRESS_PREFIX}%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s`

export type DownloadOpts = {
  ytdlp: string
  ffmpegLocation?: string
  url: string
  /** When set, reuse the probe's metadata instead of re-extracting — starts much faster. */
  infoJsonPath?: string
  choice: DownloadChoice
  outDir: string
}

let activeChild: ChildProcess | undefined
process.on('exit', () => activeChild?.kill('SIGTERM'))

export async function download(
  opts: DownloadOpts,
  handlers: DownloadHandlers,
  signal?: AbortSignal,
): Promise<string> {
  try {
    return await runDownload(opts, [], handlers, signal)
  } catch (error) {
    if (!(error instanceof Error) || signal?.aborted || !isForbiddenError(error.message)) throw error
    // the default client's URLs 403'd (usually a missing PO token) — retry once
    // against mweb, which serves most public videos without one
    return runDownload(opts, YOUTUBE_MWEB_FALLBACK_ARGS, handlers, signal)
  }
}

function runDownload(
  opts: DownloadOpts,
  extraArgs: string[],
  handlers: DownloadHandlers,
  signal?: AbortSignal,
): Promise<string> {
  const args = [
    ...(opts.infoJsonPath ? ['--load-info-json', opts.infoJsonPath] : [opts.url]),
    ...opts.choice.args,
    ...extraArgs,
    '--no-playlist',
    '--no-warnings',
    '--newline',
    // --print implies --quiet, which suppresses progress bars and the
    // [Merger]/[ExtractAudio] lines we detect the processing phase from
    '--no-quiet',
    '--progress',
    '--progress-template',
    `download:${PROGRESS_TEMPLATE}`,
    '--print',
    'after_move:filepath',
    '--no-simulate',
    // keep the id in the name: two videos called "video" must not overwrite
    // each other, and yt-dlp sanitizes the title part for us
    '-o',
    path.join(opts.outDir, '%(title).60s [%(id)s].%(ext)s'),
  ]
  if (opts.ffmpegLocation) args.push('--ffmpeg-location', opts.ffmpegLocation)

  return new Promise((resolve, reject) => {
    const child = spawn(opts.ytdlp, args, {signal})
    activeChild = child

    let stderr = ''
    let filepath = ''
    let part = 0
    let totalParts = 1
    let lastDownloaded = 0
    let buffer = ''
    // every file yt-dlp writes this run, so a cancel can clean up after itself
    const destinations: string[] = []

    // Clean up at abort time, not on 'close': a grandchild (ffmpeg mid-merge)
    // can hold the inherited stdio open and delay 'close' for its whole run.
    signal?.addEventListener('abort', () => void removePartials(destinations), {once: true})

    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString()
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line) continue
        if (line.startsWith(PROGRESS_PREFIX)) {
          const [downloaded, total, totalEstimate, speed, eta] = line.slice(PROGRESS_PREFIX.length).split('|')
          const downloadedBytes = toNumber(downloaded) ?? 0
          if (downloadedBytes < lastDownloaded) part++
          lastDownloaded = downloadedBytes
          handlers.onProgress({
            downloadedBytes,
            totalBytes: toNumber(total) ?? toNumber(totalEstimate),
            speed: toNumber(speed),
            eta: toNumber(eta),
            part,
            totalParts,
          })
        } else if (line.includes('Downloading 1 format(s):')) {
          // "[info] xxx: Downloading 1 format(s): 395+251" — each id is one file
          totalParts = (line.split('format(s):')[1] ?? '').trim().split('+').length
        } else if (
          line.includes('[Merger]') ||
          line.includes('[ExtractAudio]') ||
          line.includes('[EmbedThumbnail]') ||
          line.includes('[Metadata]')
        ) {
          const merging = /^\[Merger\] Merging formats into "(.+)"$/.exec(line)?.[1]
          const extracting = /^\[ExtractAudio\] Destination: (.+)$/.exec(line)?.[1]
          const target = merging ?? extracting
          if (target) destinations.push(target)
          handlers.onProcessing()
        } else if (line.startsWith('[download] Destination: ')) {
          destinations.push(line.slice('[download] Destination: '.length))
        } else if (path.isAbsolute(line)) {
          filepath = line
        }
      }
    })
    child.stderr.on('data', chunk => (stderr += chunk))
    child.on('error', reject)
    child.on('close', code => {
      activeChild = undefined
      if (signal?.aborted) {
        // sweep once more for Destination lines that streamed past the abort
        void removePartials(destinations)
        reject(new Error('Download cancelled.'))
        return
      }
      if (code === 0 && filepath) {
        resolve(filepath)
      } else {
        reject(new Error(cleanYtDlpError(stderr) || `Download failed (yt-dlp exit code ${code}).`))
      }
    })
  })
}

/** Delete what a cancelled yt-dlp run left behind: the destination itself, its
 * `.part` file, range fragments (`.part-Frag*`) and the legacy `.ytdl`. Only
 * files derived from a Destination line are touched. */
async function removePartials(destinations: string[]): Promise<void> {
  const files = new Set<string>()
  for (const dest of destinations) {
    files.add(dest)
    files.add(`${dest}.ytdl`)
    try {
      const dir = path.dirname(dest)
      const base = path.basename(dest)
      for (const name of await fs.readdir(dir)) {
        if (!name.startsWith(base)) continue
        const rest = name.slice(base.length)
        // ours: the file itself and yt-dlp's suffix family, never "video-notes.txt"
        if (rest === '' || rest.startsWith('.') || rest.startsWith('-')) files.add(path.join(dir, name))
      }
    } catch {
      // directory vanished mid-sweep — nothing left to clean
    }
  }
  await Promise.allSettled([...files].map(file => fs.rm(file, {force: true})))
}

function toNumber(value: string | undefined): number | undefined {
  if (!value || value === 'NA' || value === 'None') return undefined
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : undefined
}

function cleanYtDlpError(stderr: string): string {
  const lines = stderr
    .split('\n')
    .map(l => l.trim())
    .filter(l => l.startsWith('ERROR:'))
  const last = lines.at(-1)
  return last ? last.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/, '') : ''
}

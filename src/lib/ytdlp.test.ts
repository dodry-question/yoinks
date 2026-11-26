import assert from 'node:assert/strict'
import test from 'node:test'
import {buildChoices, type VideoInfo} from './ytdlp.js'

const info: VideoInfo = {
  id: 'abc123',
  title: 'Some Video',
  formats: [
    {format_id: '140', ext: 'm4a', acodec: 'mp4a.40.2', abr: 128, filesize: 1_000_000},
    {format_id: '137', ext: 'mp4', vcodec: 'avc1.640028', acodec: 'none', height: 1080, tbr: 4000, filesize: 9_000_000},
    {format_id: '136', ext: 'mp4', vcodec: 'avc1.4d401f', acodec: 'none', height: 720, tbr: 2000, filesize: 5_000_000},
  ],
}

const audio = (choices: ReturnType<typeof buildChoices>) => choices.find(choice => choice.kind === 'audio')!

test('tags and cover art are off unless asked for', () => {
  const choices = buildChoices(info)
  for (const choice of choices) {
    assert.ok(!choice.args.includes('--embed-metadata'), `${choice.label} must not embed metadata by default`)
    assert.ok(!choice.args.includes('--embed-thumbnail'), `${choice.label} must not embed a cover by default`)
  }
})

test('video choices carry the metadata flags when enabled', () => {
  const choices = buildChoices(info, {embedMetadata: true, embedThumbnail: true})
  const videos = choices.filter(choice => choice.kind === 'video')
  assert.equal(videos.length, 2)
  for (const choice of videos) {
    assert.ok(choice.args.includes('--embed-metadata'))
    assert.ok(choice.args.includes('--embed-thumbnail'))
  }
})

test('the audio choice writes id3 tags and cover art, parsing the title first', () => {
  const args = audio(buildChoices(info, {embedMetadata: true, embedThumbnail: true})).args

  assert.ok(args.includes('--embed-metadata'))
  assert.ok(args.includes('--embed-thumbnail'))
  assert.ok(args.includes('--parse-metadata'))
  assert.ok(
    args.indexOf('--parse-metadata') < args.indexOf('--embed-metadata'),
    'the title must be parsed before the tags are written',
  )
  // the ordering of the extraction flags must not change
  assert.deepEqual(args.slice(0, 5), ['-f', 'ba/b', '-x', '--audio-format', 'mp3'])
})

test('cover art can be enabled without tags', () => {
  const args = audio(buildChoices(info, {embedThumbnail: true})).args
  assert.ok(args.includes('--embed-thumbnail'))
  assert.ok(!args.includes('--embed-metadata'))
  assert.ok(!args.includes('--parse-metadata'))
})

test('a media url with no video formats still gets a fallback choice', () => {
  const choices = buildChoices({title: 'Audio only', formats: info.formats!.slice(0, 1)}, {embedMetadata: true})
  assert.equal(choices.length, 2)
  assert.equal(choices[0]!.label, 'best available · mp4')
  assert.ok(choices[0]!.args.includes('--embed-metadata'))
})

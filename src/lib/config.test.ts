import assert from 'node:assert/strict'
import test from 'node:test'
import {DEFAULT_SETTINGS, parseUserDirs} from './config.js'

test('defaults embed both tags and cover art', () => {
  assert.deepEqual(DEFAULT_SETTINGS, {embedMetadata: true, embedThumbnail: true})
})

test('reads XDG_DOWNLOAD_DIR from user-dirs.dirs', () => {
  const text = [
    '# This file is written by xdg-user-dirs-update',
    'XDG_DESKTOP_DIR="$HOME/Desktop"',
    'XDG_DOWNLOAD_DIR="$HOME/Downloads"',
  ].join('\n')
  assert.equal(parseUserDirs(text, '/home/ada'), '/home/ada/Downloads')
})

test('respects a localized or absolute download dir', () => {
  assert.equal(
    parseUserDirs('XDG_DOWNLOAD_DIR="$HOME/Загрузки"', '/home/ada'),
    '/home/ada/Загрузки',
  )
  assert.equal(parseUserDirs('XDG_DOWNLOAD_DIR="/mnt/data/incoming"', '/home/ada'), '/mnt/data/incoming')
})

test('ignores relative and missing entries', () => {
  assert.equal(parseUserDirs('XDG_DOWNLOAD_DIR="Downloads"', '/home/ada'), undefined)
  assert.equal(parseUserDirs('', '/home/ada'), undefined)
  assert.equal(parseUserDirs('XDG_DOWNLOAD_DIR="$HOME/Downloads"', '/home/ada'), '/home/ada/Downloads')
})

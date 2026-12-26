/**
 * Blocks personal information and secrets from leaving this machine.
 *
 *   node scripts/check-private-info.mjs commit          staged files and the commit identity
 *   node scripts/check-private-info.mjs push <url>      everything a push would publish (git feeds stdin)
 *   node scripts/check-private-info.mjs text [file...]  release notes, issue text (stdin without files)
 *
 * This repository is public, so the personal terms never go in it: they come from this Mac's own
 * account and from TERMS_FILE. Without that file only the owner's pushes are refused; other
 * contributors are left alone.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const TERMS_FILE = path.join(os.homedir(), '.config/openn/private-terms.txt')
const OWNER = 'maxiida'
const OWNER_EMAIL = '252996464+maxiida@users.noreply.github.com'
const MAX_BUFFER = 1024 ** 3

const SECRETS = [
  /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----\s+[A-Za-z0-9+/=]{40}/,
  /\bgh[opsu]_[A-Za-z0-9]{36}/,
  /\bgithub_pat_[A-Za-z0-9_]{60}/,
  /\bsk-[A-Za-z0-9_-]{32}/,
  // How a Tauri updater private key starts; the brackets keep this line from matching itself.
  /dW50cnVzdGVkIGNvbW1lbnQ6IHJzaWduIGVuY3J5cHRlZCBzZWNyZXQga2V[5]/,
]

const git = (args, input) =>
  execFileSync('git', args, { input, maxBuffer: MAX_BUFFER })

const read = (command, args) => {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : ''
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// Content is scanned as latin1 so binary files work too; this spells a term the same way.
const asBytes = (value) => Buffer.from(value, 'utf8').toString('latin1')

const fail = (lines) => {
  console.error(`\n❌ Private information check failed\n${lines.join('\n')}\n`)
  process.exit(1)
}

const machineTerms = () => {
  const words = read('id', ['-F']).split(/\s+/).filter(Boolean)
  const orders = words.length > 1 ? [words, [...words].reverse()] : []
  return [
    os.userInfo().username,
    read('scutil', ['--get', 'LocalHostName']),
    read('scutil', ['--get', 'ComputerName']),
    read('git', ['config', '--global', 'user.email']),
    ...orders.map((order) => order.join(' ')),
  ].filter((term) => term.length >= 4 && term !== OWNER && term !== OWNER_EMAIL)
}

const loadPatterns = () => {
  const listed = fs
    .readFileSync(TERMS_FILE, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
  if (listed.length === 0) fail([`  ${TERMS_FILE} is empty.`])
  const terms = [...new Set([...listed, ...machineTerms()])].map((term) => {
    // "First Last" also matches FirstLast, first-last and first.last.
    const words = term.split(/\s+/).map((word) => escapeRegExp(asBytes(word)))
    // Keeps a short name from matching inside a longer, unrelated word.
    return `(?<![A-Za-z])${words.join('[\\s._-]*')}`
  })
  return [new RegExp(terms.join('|'), 'i'), ...SECRETS]
}

const scan = (patterns, where, content) => {
  const text = Buffer.isBuffer(content)
    ? content.toString('latin1')
    : asBytes(content)
  return patterns.flatMap((pattern, index) => {
    const match = pattern.exec(text)
    if (!match) return []
    const line = text.slice(0, match.index).split('\n').length
    const found =
      index === 0
        ? `"${Buffer.from(match[0], 'latin1').toString('utf8')}"`
        : 'a secret key or token'
    return [`  ${where}, line ${line}: ${found}`]
  })
}

/** Reads the objects in batches, so a first push of the whole history does not fill memory. */
const scanObjects = (patterns, objects) => {
  const problems = []
  for (let start = 0; start < objects.length; start += 2000) {
    const batch = objects.slice(start, start + 2000)
    const output = git(
      ['cat-file', '--batch'],
      `${batch.map(({ id }) => id).join('\n')}\n`,
    )
    let offset = 0
    for (const { id, name } of batch) {
      const headerEnd = output.indexOf(10, offset)
      const [, type, size] = output
        .toString('latin1', offset, headerEnd)
        .split(' ')
      if (size === undefined) fail([`  Could not read ${id}.`])
      const body = output.subarray(headerEnd + 1, headerEnd + 1 + Number(size))
      offset = headerEnd + 2 + Number(size)
      // File names are checked through `name`.
      if (type === 'tree') continue
      const where =
        type === 'blob' ? name : `${type} ${id.slice(0, 8)} (author or message)`
      problems.push(...scan(patterns, where, body))
    }
  }
  return problems
}

const scanNames = (patterns, names) =>
  [...new Set(names)].flatMap((name) =>
    scan(patterns, `file or branch name ${name}`, name),
  )

const checkCommit = (patterns) => {
  const problems = ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'].flatMap((name) =>
    scan(patterns, name, git(['var', name])),
  )
  if (!git(['var', 'GIT_COMMITTER_IDENT']).includes(`<${OWNER_EMAIL}>`)) {
    problems.push(`  The commit identity is not ${OWNER}'s noreply address.`)
  }
  const staged = git([
    'diff',
    '--cached',
    '--raw',
    '--no-abbrev',
    '--no-renames',
    '--diff-filter=d',
    '-z',
  ])
    .toString('utf8')
    .split('\0')
  const objects = []
  for (let i = 0; i + 1 < staged.length; i += 2) {
    const [, mode, , id] = staged[i].split(' ')
    // A submodule has no content here.
    if (mode !== '160000') objects.push({ id, name: staged[i + 1] })
  }
  return [
    ...problems,
    ...scanNames(
      patterns,
      objects.map(({ name }) => name),
    ),
    ...scanObjects(patterns, objects),
  ]
}

const checkPush = (patterns, url) => {
  const refs = fs
    .readFileSync(0, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split(' '))
  const ids = refs.map(([, id]) => id).filter((id) => !/^0+$/.test(id))
  if (ids.length === 0) return []
  // Asks the remote itself: remote-tracking branches would still describe a replaced repository.
  const published = git(['ls-remote', url])
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t')[0])
  const known = git(
    ['cat-file', '--batch-check=%(objectname)'],
    `${published.join('\n')}\n`,
  )
    .toString('utf8')
    .split('\n')
    .filter((line) => line && !line.endsWith(' missing'))
  const objects = git(
    ['rev-list', '--objects', '--stdin'],
    `${[...ids, ...known.map((id) => `^${id}`)].join('\n')}\n`,
  )
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => ({ id: line.split(' ')[0], name: line.slice(41) }))
  return [
    ...scanNames(patterns, [
      ...refs.map(([, , remoteRef]) => remoteRef),
      ...objects.map(({ name }) => name).filter(Boolean),
    ]),
    ...scanObjects(patterns, objects),
  ]
}

const checkText = (patterns, files) =>
  files.length > 0
    ? files.flatMap((file) => scan(patterns, file, fs.readFileSync(file)))
    : scan(patterns, 'text', fs.readFileSync(0))

const [mode, ...args] = process.argv.slice(2)
if (!['commit', 'push', 'text'].includes(mode)) {
  fail(['  Usage: check-private-info.mjs commit | push <url> | text [file...]'])
}
if (!fs.existsSync(TERMS_FILE)) {
  const ownerPush =
    mode === 'push' && new RegExp(`[/:]${OWNER}/`, 'i').test(args[0])
  if (ownerPush || mode === 'text') fail([`  ${TERMS_FILE} is missing.`])
  process.exit(0)
}

const patterns = loadPatterns()
const problems =
  mode === 'commit'
    ? checkCommit(patterns)
    : mode === 'push'
      ? checkPush(patterns, args[0])
      : checkText(patterns, args)
if (problems.length > 0) {
  const rest = problems.length - 20
  fail([
    ...problems.slice(0, 20),
    ...(rest > 0 ? [`  … and ${rest} more`] : []),
    '',
    'Stopped before anything was sent. Remove it and try again.',
  ])
}
console.log('✅ Private information check passed')

import dayjs from 'dayjs'
import i18n from 'i18next'
import { dump } from 'js-yaml'

import {
  createProfile,
  deleteProfile,
  getClashMode,
  getProfiles,
  importProfileWithFallbacks,
  patchClashMode,
  patchProfilesConfig,
} from '@/services/cmds'
import { isValidUrl } from '@/utils/network'
import parseUri from '@/utils/uri-parser'

/** Called with 0 finished steps up front, then after each step. */
export type MvpStepReporter = (done: number, total: number) => void

const wait = (duration: number) =>
  new Promise((resolve) => setTimeout(resolve, duration))

/** Keeps the core in Rule mode, the only mode the app offers. */
export const ensureMvpMode = async () => {
  if ((await getClashMode())?.toLowerCase() !== 'rule') {
    await patchClashMode('rule')
  }
}

export const isProfileUpdatedToday = (profile: IProfileItem) =>
  profile.updated !== undefined &&
  dayjs.unix(profile.updated).isSame(dayjs(), 'day')

export const formatTrafficAmount = (bytes: number, language: string) => {
  const gb = bytes / 1024 ** 3
  if (gb < 1) {
    const mb = new Intl.NumberFormat(language, { maximumFractionDigits: 0 })
    return `${mb.format(bytes / 1024 ** 2)} MB`
  }
  const format = new Intl.NumberFormat(language, {
    maximumFractionDigits: gb < 100 ? 1 : 0,
  })
  return `${format.format(gb)} GB`
}

// The backend warns at the same share (`LOW_TRAFFIC_SHARE` in feat/profile.rs).
const LOW_TRAFFIC_RATIO = 0.1

/** Null when the provider does not report traffic. */
export const getTrafficUsage = (profile?: IProfileItem) => {
  const { upload = 0, download = 0, total = 0 } = profile?.extra ?? {}
  if (total <= 0) return null
  const used = upload + download
  const remaining = Math.max(0, total - used)
  return {
    remaining,
    total,
    low: remaining / total < LOW_TRAFFIC_RATIO,
  }
}

export const formatProfileUpdated = (updated?: number) => {
  if (!updated) return i18n.t(($) => $.mvp.subscriptions.updated.never)
  const time = dayjs.unix(updated)
  const now = dayjs()
  if (time.isSame(now, 'day')) {
    return i18n.t(($) => $.mvp.subscriptions.updated.today, {
      time: time.format('HH:mm'),
    })
  }
  if (time.isSame(now.subtract(1, 'day'), 'day')) {
    return i18n.t(($) => $.mvp.subscriptions.updated.yesterday, {
      time: time.format('HH:mm'),
    })
  }
  return i18n.t(($) => $.mvp.subscriptions.updated.date, {
    date: time.format(
      time.isSame(now, 'year')
        ? i18n.t(($) => $.mvp.subscriptions.updated.dateFormat)
        : i18n.t(($) => $.mvp.subscriptions.updated.dateFormatWithYear),
    ),
  })
}

export const activateMvpProfile = async (uid: string) => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const outcome = await patchProfilesConfig({ current: uid })
    if (outcome.status === 'valid') return
    if (outcome.status !== 'busy') {
      throw new Error(`Profile activation rejected: ${outcome.status}`)
    }
    await wait(250)
  }

  throw new Error('Profile activation remained busy')
}

const importAndActivateSubscription = async (
  url: string,
  onStep?: MvpStepReporter,
) => {
  onStep?.(0, 2)
  const before = await getProfiles()
  const existingIds = new Set((before.items ?? []).map((item) => item.uid))

  await importProfileWithFallbacks(url)

  const after = await getProfiles()
  const imported =
    (after.items ?? []).find((item) => !existingIds.has(item.uid)) ??
    [...(after.items ?? [])].reverse().find((item) => item.url === url)

  if (!imported) {
    throw new Error('Imported profile was not found after import')
  }
  onStep?.(1, 2)

  await activateMvpProfile(imported.uid)
  await ensureMvpMode()
  onStep?.(2, 2)
  return imported
}

const decodeBase64Url = (value: string) => {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    '=',
  )
  return atob(padded)
}

const unwrapLink = (payload: string) => {
  const trimmed = payload.trim()
  const shadowrocketPrefix = 'shadowrocket://add/'

  if (trimmed.toLowerCase().startsWith(shadowrocketPrefix)) {
    return decodeURIComponent(trimmed.slice(shadowrocketPrefix.length))
  }

  if (trimmed.toLowerCase().startsWith('sub://')) {
    return decodeBase64Url(trimmed.slice('sub://'.length))
  }

  return trimmed
}

// Names the config below, or the core itself, already uses.
const RESERVED_NODE_NAMES = ['PROXY', 'DIRECT', 'REJECT', 'GLOBAL']

/** Reads one or more node links. Unsupported ones are skipped as long as another one works. */
const parseNodeLinks = (value: string) => {
  const names = new Set(RESERVED_NODE_NAMES)
  const nodes: IProxyConfig[] = []
  let lastError: unknown = new Error('No node link found')
  // Node names may contain spaces, so only a space before the next `scheme://` separates links.
  for (const link of value.trim().split(/\s+(?=[a-z][a-z0-9+.-]*:\/\/)/i)) {
    try {
      // The parser would read a mistyped subscription link as an HTTP proxy.
      if (/^https?:/i.test(link)) throw new Error('Not a node link')
      const node = parseUri(link)
      let name = node.name
      for (let n = 2; names.has(name); n += 1) name = `${node.name} ${n}`
      names.add(name)
      nodes.push({ ...node, name })
    } catch (error) {
      lastError = error
      console.warn('[Proxy MVP] Skipped a node link:', error)
    }
  }
  if (nodes.length === 0) throw lastError
  return nodes
}

/** Whether the text is a subscription link or at least one supported node link. */
export const isMvpImportLink = (text: string) => {
  try {
    const value = unwrapLink(text)
    return isValidUrl(value) || parseNodeLinks(value).length > 0
  } catch {
    return false
  }
}

/** Imports what a provider hands out, pasted or scanned: a subscription link or node links. */
export const importAndActivateMvpLink = async (
  text: string,
  onStep?: MvpStepReporter,
) => {
  const value = unwrapLink(text)
  if (isValidUrl(value)) {
    return importAndActivateSubscription(value, onStep)
  }

  onStep?.(0, 2)
  const nodes = parseNodeLinks(value)
  const fileData = dump(
    {
      proxies: nodes,
      'proxy-groups': [
        {
          name: 'PROXY',
          type: 'select',
          proxies: nodes.map((node) => node.name),
        },
      ],
      rules: ['MATCH,PROXY'],
    },
    { forceQuotes: true },
  )

  const uid = await createProfile(
    {
      type: 'local',
      name: nodes[0].name,
      desc: 'Node link import',
      option: { with_proxy: false, self_proxy: false },
    },
    fileData,
  )
  onStep?.(1, 2)

  try {
    await activateMvpProfile(uid)
  } catch (error) {
    // The core refused the nodes, so the profile would only sit in the list unusable.
    await deleteProfile(uid).catch(() => undefined)
    throw error
  }
  await ensureMvpMode()
  onStep?.(2, 2)
}

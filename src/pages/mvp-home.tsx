import { Activity01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Badge,
  Box,
  Button,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material'
import { GearIcon, PlusIcon, ReloadIcon } from '@radix-ui/react-icons'
import { useLockFn } from 'ahooks'
import dayjs from 'dayjs'
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  MinusIcon,
  XIcon,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useNavigate } from 'react-router'

import { BaseDialog } from '@/components/base'
import { MvpAiNodePicker } from '@/components/mvp/mvp-ai-node-picker'
import { MvpAiPanel } from '@/components/mvp/mvp-ai-panel'
import { MvpBanner } from '@/components/mvp/mvp-banner'
import { MvpPage } from '@/components/mvp/mvp-page'
import { MvpProgressRing } from '@/components/mvp/mvp-progress-ring'
import { MvpShortcutHint } from '@/components/mvp/mvp-shortcut-hint'
import { MvpStatusPill } from '@/components/mvp/mvp-status-pill'
import { useAiNode } from '@/hooks/use-ai-node'
import { useAiNodeHealth } from '@/hooks/use-ai-node-health'
import { useConnectionUnhealthy } from '@/hooks/use-connection-unhealthy'
import { useDisplayedMixedPort } from '@/hooks/use-displayed-mixed-port'
import { testMainGroup, useMainProxyGroup } from '@/hooks/use-main-proxy-group'
import { useMvpConnected } from '@/hooks/use-mvp-connected'
import { mvpCommandKey, useMvpShortcuts } from '@/hooks/use-mvp-shortcuts'
import { useMvpSteps } from '@/hooks/use-mvp-steps'
import { usePanelDrawer } from '@/hooks/use-panel-drawer'
import { fetchProfilesIntoCache, useProfiles } from '@/hooks/use-profiles'
import { useVerge } from '@/hooks/use-verge'
import { useVisibility } from '@/hooks/use-visibility'
import type { MvpNodesState } from '@/pages/mvp-nodes'
import { useAppRefreshers } from '@/providers/app-data-context'
import {
  aiVerdictColor,
  checkAi,
  type AiCheckResult,
} from '@/services/ai-check'
import {
  getPreflightReport,
  getRuntimeState,
  getUpdateStatus,
  type PreflightReport,
  updateProfile,
} from '@/services/cmds'
import delayManager from '@/services/delay'
import {
  activateMvpProfile,
  ensureMvpMode,
  formatTrafficAmount,
  getTrafficUsage,
  isProfileUpdatedToday,
} from '@/services/mvp'
import {
  connectMvpTunnel,
  disconnectMvp,
  MvpConnectionError,
} from '@/services/mvp-connection'
import { showNotice } from '@/services/notice-service'
import { revalidateQueries, useQuery } from '@/services/query-client'
import {
  checkMvpSites,
  MVP_SITES,
  type MvpSiteId,
  type MvpSiteStatus,
} from '@/services/site-check'
import { measureDownloadMbps, measureLatencyMs } from '@/services/speed-test'
import { classifyDelay } from '@/utils/delay'
import {
  formatMvpDelay,
  mvpDelayColor,
  mvpDelayHint,
  mvpSpeedHint,
  mvpSpeedTier,
} from '@/utils/main-proxy-group'
import { fractionSegments } from '@/utils/mvp-progress'

const HomeLoading = () => (
  <Box sx={{ minHeight: 420, display: 'grid', placeItems: 'center' }}>
    <MvpProgressRing size={24} />
  </Box>
)

// Kept across visits to this page: returning from the node list on another node retests its speed.
let checkedNode: string | undefined

const DELAY_REFRESH_MS = 30_000
// Only probed while the routing tooltip is open, so it can refresh often.
const AI_DELAY_REFRESH_MS = 3_000
// Inset so focus rings inside a panel are not cut off by the drawer's clipping.
const PANEL_INSET = 8
const panelSx = {
  position: 'absolute',
  top: 0,
  left: PANEL_INSET,
  right: PANEL_INSET,
  display: 'flow-root',
} as const
const pressSx = {
  '& button': {
    transition:
      'transform 320ms cubic-bezier(0.2, 0, 0, 1), background-color 120ms, color 120ms',
  },
  '& button:active': {
    transform: 'scale(0.955)',
    transitionDuration: '90ms, 120ms, 120ms',
  },
  '@media (prefers-reduced-motion: reduce)': {
    '& button:active': { transform: 'none' },
  },
}
const SITE_REFRESH_MS = 60_000
const DELAY_RETRY_MS = 3_000
// One probe swings with every network hiccup; the median of the last few is what browsing feels like.
const DELAY_SAMPLES = 3
// A single lost probe is common on a healthy node; only repeated failures mean it is unusable.
const DELAY_FAILURES_TO_REPORT = 2

type DelayReading = {
  node: string
  healthEpoch: number
  samples: number[]
  failures: number
  failedDelay: number
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

// Each version is announced once, not on every launch.
const UPDATE_NOTICE_KEY = 'openn.update-notice-version'

const MvpHomePage = () => {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { profiles } = useProfiles()
  const { refreshAll } = useAppRefreshers()
  const {
    connected: indicator,
    tunnelEnabled,
    systemProxyEnabled,
    isRunStateLoading,
  } = useMvpConnected()
  const health = useConnectionUnhealthy()
  const healthEpoch = health.epoch
  const settlingRef = useRef(health.settling)
  settlingRef.current = health.settling
  const { verge } = useVerge()
  const aiEnabled = verge?.enable_ai_check !== false
  const needsDisconnect = systemProxyEnabled || Boolean(verge?.enable_tun_mode)
  const { group, members, current, delays, timeout } = useMainProxyGroup()
  const aiNode = useAiNode()
  const aiNodeHealth = useAiNodeHealth()
  const [aiPickerOpen, setAiPickerOpen] = useState(false)
  // A verdict about a node the user has since replaced or switched off no longer applies.
  const aiNodeProblem =
    aiNode.enabled &&
    aiNodeHealth.node === aiNode.name &&
    (aiNodeHealth.state === 'down' || aiNodeHealth.state === 'missing')
      ? aiNodeHealth.state
      : null
  const pageVisible = useVisibility()
  const [speedResult, setSpeedResult] = useState<{
    key: string
    mbps: number
    time: string
  } | null>(null)
  const [speedTesting, setSpeedTesting] = useState(false)
  const [speedProgress, setSpeedProgress] = useState(0)
  const [connecting, setConnecting] = useState(false)
  // The connection's own steps, then refreshing what the page shows.
  const connectSteps = useMvpSteps(1)
  const [setupOpen, setSetupOpen] = useState(false)
  const [preflight, setPreflight] = useState<PreflightReport | null>(null)
  const activationAttemptRef = useRef<string | null>(null)
  // Same query as Settings; the background check lands about 10 seconds after launch.
  const { data: updateStatus } = useQuery({
    queryKey: ['getUpdateStatus'],
    queryFn: getUpdateStatus,
    refetchInterval: 60_000,
  })
  useEffect(() => {
    const version = updateStatus?.ready ?? updateStatus?.available
    if (!version || localStorage.getItem(UPDATE_NOTICE_KEY) === version) return
    localStorage.setItem(UPDATE_NOTICE_KEY, version)
    showNotice.info(
      updateStatus?.ready
        ? t('mvp.home.notices.updateReady', { version })
        : t('mvp.home.notices.updateAvailable', { version }),
    )
  }, [t, updateStatus])
  const dailyUpdateAttemptRef = useRef<string | null>(null)
  const delayReadingRef = useRef<DelayReading | null>(null)
  const [delayReading, setDelayReading] = useState<DelayReading | null>(null)
  const reading =
    delayReading?.node === current?.ref.name &&
    delayReading?.healthEpoch === healthEpoch
      ? delayReading
      : null
  // The tray takes about a minute to call a node dead. A node picked from the list right after it
  // timed out would read as connected all that while, so this page's own probes decide sooner,
  // and until the first of them lands, the list's last result does.
  const listedState = current
    ? classifyDelay(delays.of(current), timeout)
    : null
  const nodeSilent = reading
    ? reading.failures >= DELAY_FAILURES_TO_REPORT ||
      (reading.samples.length === 0 &&
        (listedState === 'timeout' || listedState === 'error'))
    : listedState === 'timeout' || listedState === 'error'
  const unhealthy =
    (health.unhealthy || (nodeSilent && !health.settling)) && indicator
  // Until the backend has a verdict on the chosen node, the routing pill shows it is checking.
  // While the main node is down, AI node results are not counted, so its last verdict is stale.
  const routingState = unhealthy
    ? 'paused'
    : aiNodeHealth.node === aiNode.name && aiNodeHealth.state !== 'off'
      ? aiNodeHealth.state
      : 'checking'
  const [delayRound, setDelayRound] = useState(0)
  const [siteCheck, setSiteCheck] = useState<{
    key: string
    results: Record<MvpSiteId, MvpSiteStatus> | null
  } | null>(null)
  const [siteRound, setSiteRound] = useState(0)
  const [aiCheck, setAiCheck] = useState<{
    key: string
    result: AiCheckResult | null
  } | null>(null)
  const mixedPort = useDisplayedMixedPort()
  // The site list and the AI details open under the same row, so only one shows at a time.
  const [openPanel, setOpenPanel] = useState<'sites' | 'ai' | null>(null)
  const { clipRef, edgeRef } = usePanelDrawer(
    openPanel === 'ai' && !aiEnabled ? null : openPanel,
  )
  const togglePanel = (panel: 'sites' | 'ai') =>
    setOpenPanel((open) => (open === panel ? null : panel))

  const refreshPreflight = useCallback(async () => {
    try {
      setPreflight(await getPreflightReport())
    } catch (error) {
      console.error('[Proxy MVP] Preflight check failed:', error)
      setPreflight(null)
    }
  }, [])

  useEffect(() => {
    void refreshPreflight()
  }, [refreshPreflight])

  const [recheckingBlocker, setRecheckingBlocker] = useState(false)
  const recheckBlocker = useLockFn(async () => {
    setRecheckingBlocker(true)
    try {
      await refreshPreflight()
    } finally {
      setRecheckingBlocker(false)
    }
  })

  // Each of these reads as "connected, but nothing works", so it has to be said out loud. Only the
  // first applies: another VPN also owns the system proxy, and one fix clears both.
  const blocker = preflight?.foreignTunnel
    ? t('mvp.home.blockers.foreignTunnel')
    : preflight?.foreignSystemProxy
      ? t('mvp.home.blockers.foreignSystemProxy')
      : preflight?.staleProxyEnv
        ? t('mvp.home.blockers.staleProxyEnv')
        : null

  const currentNode = current?.kind === 'node' ? current : undefined
  // The node object is rebuilt on every proxy refresh; only a different node restarts the schedule.
  const currentNodeRef = useRef(currentNode)
  currentNodeRef.current = currentNode
  const node = currentNode?.ref.name
  const groupName = group?.name
  useEffect(() => {
    if (!indicator || !pageVisible || !node || !groupName) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const probe = async () => {
      const member = currentNodeRef.current
      if (!member) return
      const { delay } = await delayManager.checkDelay(
        member,
        groupName,
        timeout,
        0,
      )
      if (cancelled) return
      const prev =
        delayReadingRef.current?.node === node &&
        delayReadingRef.current.healthEpoch === healthEpoch
          ? delayReadingRef.current
          : { node, healthEpoch, samples: [], failures: 0, failedDelay: -1 }
      const next =
        classifyDelay(delay, timeout) === 'measured'
          ? {
              ...prev,
              samples: [...prev.samples, delay].slice(-DELAY_SAMPLES),
              failures: 0,
            }
          : { ...prev, failures: prev.failures + 1, failedDelay: delay }
      delayReadingRef.current = next
      setDelayReading(next)
      timer = setTimeout(
        () => void probe(),
        next.failures === 1 || (next.failures > 0 && settlingRef.current)
          ? DELAY_RETRY_MS
          : DELAY_REFRESH_MS,
      )
    }
    void probe()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [
    indicator,
    pageVisible,
    node,
    groupName,
    timeout,
    delayRound,
    healthEpoch,
  ])

  const [routingTipOpen, setRoutingTipOpen] = useState(false)
  const [aiDelay, setAiDelay] = useState<{
    node: string
    delay: number
  } | null>(null)
  const aiMemberRef = useRef(aiNode.member)
  aiMemberRef.current = aiNode.member
  const aiMemberName = aiNode.member?.ref.name
  useEffect(() => {
    if (!routingTipOpen || !aiMemberName || !groupName) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const probe = async () => {
      const member = aiMemberRef.current
      if (!member) return
      const { delay } = await delayManager.checkDelay(
        member,
        groupName,
        timeout,
        0,
      )
      if (cancelled) return
      setAiDelay({ node: aiMemberName, delay })
      timer = setTimeout(() => void probe(), AI_DELAY_REFRESH_MS)
    }
    void probe()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [routingTipOpen, aiMemberName, groupName, timeout])
  // Until this opening's first probe lands, the node list's last result stands in.
  const aiDelayShown = aiNode.member
    ? aiDelay && aiDelay.node === aiMemberName
      ? aiDelay.delay
      : delays.of(aiNode.member)
    : null

  const availableProfiles = useMemo(
    () =>
      (profiles?.items ?? []).filter(
        (item) => item.type === 'remote' || item.type === 'local',
      ),
    [profiles?.items],
  )
  const activeProfile =
    availableProfiles.find((item) => item.uid === profiles?.current) ??
    availableProfiles[0]
  const hasProfile = availableProfiles.length > 0

  useEffect(() => {
    if (!profiles || profiles.current || !activeProfile) return
    if (activationAttemptRef.current === activeProfile.uid) return
    activationAttemptRef.current = activeProfile.uid

    void (async () => {
      try {
        await activateMvpProfile(activeProfile.uid)
        await ensureMvpMode()
        await fetchProfilesIntoCache()
        await refreshAll()
      } catch (error) {
        console.error(
          '[Proxy MVP] Failed to activate the existing profile:',
          error,
        )
        showNotice.error(t('mvp.home.notices.activateFailed'))
      }
    })()
  }, [activeProfile, profiles, refreshAll, t])

  // Refresh the active subscription once a day, only once connected so the fetch can use the
  // tunnel. One attempt per day: a failing subscription must not be retried on every render.
  const currentProfile = availableProfiles.find(
    (item) => item.uid === profiles?.current,
  )
  useEffect(() => {
    if (!indicator || connecting || currentProfile?.type !== 'remote') return
    if (isProfileUpdatedToday(currentProfile)) return
    const attemptKey = `${currentProfile.uid}:${dayjs().format('YYYY-MM-DD')}`
    if (dailyUpdateAttemptRef.current === attemptKey) return
    dailyUpdateAttemptRef.current = attemptKey

    void (async () => {
      try {
        await updateProfile(currentProfile.uid)
        await fetchProfilesIntoCache()
        await ensureMvpMode()
        await refreshAll()
      } catch (error) {
        console.error('[Proxy MVP] Daily subscription update failed:', error)
      }
    })()
  }, [connecting, currentProfile, indicator, refreshAll])

  // A result only describes the connection, node and health stretch it was measured in.
  const speedKey = `${indicator}:${currentNode?.ref.name ?? ''}:${healthEpoch}`
  const speed = speedResult?.key === speedKey ? speedResult : null
  const onSpeedTest = useLockFn(async () => {
    setSpeedTesting(true)
    setSpeedProgress(0)
    try {
      const { mbps } = await measureDownloadMbps(setSpeedProgress, {
        latencyMs: await measureLatencyMs(),
      })
      setSpeedProgress(1)
      setSpeedResult({
        key: speedKey,
        mbps,
        time: new Date().toLocaleTimeString(),
      })
    } catch (error) {
      console.error('[Proxy MVP] Speed test failed:', error)
      showNotice.error(t('mvp.home.notices.speedTestFailed'))
    } finally {
      setSpeedTesting(false)
    }
  })

  const onUpdateSubscription = useLockFn(async () => {
    if (currentProfile?.type !== 'remote') return
    try {
      await updateProfile(currentProfile.uid)
      await fetchProfilesIntoCache()
      await ensureMvpMode()
      await refreshAll()
      showNotice.success(t('mvp.subscriptions.notices.updated'))
    } catch (error) {
      console.error('[Proxy MVP] Subscription update failed:', error)
      showNotice.error(t('mvp.subscriptions.notices.updateFailed'))
    }
  })

  const onRefreshAll = () => {
    void onSpeedTest()
    setSiteRound((round) => round + 1)
    setDelayRound((round) => round + 1)
  }

  // A newly chosen node gets its speed measured unasked; delay and sites follow on their own.
  useEffect(() => {
    if (!indicator || connecting || !node) return
    const switched = checkedNode !== undefined && checkedNode !== node
    checkedNode = node
    if (switched) void onSpeedTest()
  }, [connecting, indicator, node, onSpeedTest])

  // Sites are rechecked in the background like the delay; the cheap handshakes make this safe to
  // do unasked. Earlier results stay on screen until the new ones land.
  useEffect(() => {
    if (!indicator || connecting || !pageVisible || !node) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = async () => {
      setSiteCheck((prev) =>
        prev?.key === speedKey ? prev : { key: speedKey, results: null },
      )
      const results = await checkMvpSites(mixedPort)
      if (cancelled) return
      setSiteCheck({ key: speedKey, results })
      timer = setTimeout(() => void check(), SITE_REFRESH_MS)
    }
    void check()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [connecting, indicator, mixedPort, node, pageVisible, siteRound, speedKey])

  // The exit IP rarely changes under one node, so it is checked once per node and on ⌘R, not polled.
  useEffect(() => {
    if (!aiEnabled || !indicator || connecting || unhealthy || !node) return
    let cancelled = false
    void checkAi(mixedPort).then((result) => {
      if (!cancelled) setAiCheck({ key: speedKey, result })
    })
    return () => {
      cancelled = true
    }
  }, [
    aiEnabled,
    connecting,
    indicator,
    mixedPort,
    node,
    siteRound,
    speedKey,
    unhealthy,
  ])

  const changeConnection = useLockFn(
    async (target: 'tunnel' | 'off', setupService = false) => {
      setConnecting(true)
      connectSteps.reset()
      let succeeded = false
      try {
        if (target === 'off') {
          await disconnectMvp(connectSteps.report)
        } else {
          const state = await getRuntimeState()
          if (!state.tunCapable && !setupService) {
            setSetupOpen(true)
            return
          }
          await connectMvpTunnel(setupService, connectSteps.report)
        }
        succeeded = true
        setSetupOpen(false)
      } catch (error) {
        connectSteps.fail()
        console.error('[Proxy MVP] Connection change failed:', error)
        // The setup dialog already asks the user to act, so a second alert would only repeat it.
        if (error instanceof MvpConnectionError && error.stage === 'start') {
          setSetupOpen(true)
          return
        }
        showNotice.error(
          target === 'off'
            ? t('mvp.home.notices.disconnectFailed')
            : error instanceof MvpConnectionError
              ? error.stage === 'setup'
                ? t('mvp.home.notices.setupIncomplete')
                : t('mvp.home.notices.connectFailedVpn')
              : t('mvp.home.notices.connectFailed'),
        )
      } finally {
        await Promise.allSettled([
          refreshAll(),
          revalidateQueries([['getVergeConfig'], ['getRuntimeState']]),
          refreshPreflight(),
        ])
        if (succeeded) connectSteps.advance()
        setConnecting(false)
      }
    },
  )

  const goToNodes = (state?: MvpNodesState) => {
    if (group && verge?.enable_auto_delay_test !== false) {
      void testMainGroup(group.name, members, timeout)
    }
    navigate('/nodes', { state })
  }
  const openNodes = () => goToNodes()

  const siteResults = siteCheck?.key === speedKey ? siteCheck.results : null
  const siteIssue =
    siteResults !== null &&
    MVP_SITES.some((site) => siteResults[site.id] !== 'ok')
  // The panel closes with its pill, or it would reopen by itself on the next failure.
  if (openPanel === 'sites' && !siteIssue) setOpenPanel(null)

  useMvpShortcuts([
    {
      key: ' ',
      onPress: () => {
        if (hasProfile && !connecting && !isRunStateLoading) {
          void changeConnection(needsDisconnect ? 'off' : 'tunnel')
        }
      },
    },
    {
      key: 'ArrowRight',
      allowInControl: true,
      onPress: () => {
        if (hasProfile && !connecting) openNodes()
      },
    },
    {
      key: 'r',
      command: true,
      onPress: () => {
        if (indicator && current && !speedTesting) onRefreshAll()
      },
    },
    {
      key: 's',
      allowInControl: true,
      onPress: () => {
        if (indicator && current && siteIssue) togglePanel('sites')
      },
    },
    {
      key: 'a',
      allowInControl: true,
      onPress: () => {
        if (aiEnabled && indicator && current) togglePanel('ai')
      },
    },
    {
      key: 'u',
      command: true,
      onPress: () => {
        if (!connecting) void onUpdateSubscription()
      },
    },
  ])

  if (!profiles) return <HomeLoading />

  const settingsButton = (
    <Tooltip
      title={
        <MvpShortcutHint
          label={t('mvp.home.actions.settings')}
          shortcut={`${mvpCommandKey},`}
        />
      }
    >
      <IconButton
        aria-label={t('mvp.home.actions.settings')}
        aria-keyshortcuts={`${mvpCommandKey === '⌘' ? 'Meta' : 'Control'}+,`}
        onClick={() => navigate('/settings')}
      >
        <GearIcon width={16} height={16} />
      </IconButton>
    </Tooltip>
  )

  // Quitting the other app clears the first two right away; stale settings need a restart, which
  // checks again on its own.
  const blockerBanner = blocker && (
    <MvpBanner
      severity="warning"
      sx={{ mt: 1 }}
      action={
        preflight?.foreignTunnel || preflight?.foreignSystemProxy
          ? {
              label: t('mvp.home.blockers.recheck'),
              busy: recheckingBlocker,
              onClick: recheckBlocker,
            }
          : undefined
      }
    >
      {blocker}
    </MvpBanner>
  )

  const aiNodeBanner = aiNodeProblem && (
    <MvpBanner
      severity="warning"
      sx={{ mt: 1 }}
      secondaryAction={
        aiNodeProblem === 'down'
          ? {
              label: t('mvp.home.aiNodeBanner.useMain'),
              onClick: () => aiNode.setEnabled(false),
            }
          : undefined
      }
      action={{
        label: t(
          aiNodeProblem === 'down'
            ? 'mvp.home.aiNodeBanner.change'
            : 'mvp.home.aiNodeBanner.choose',
        ),
        onClick: () => setAiPickerOpen(true),
      }}
    >
      {t(
        aiNodeProblem === 'down'
          ? 'mvp.home.aiNodeBanner.down'
          : 'mvp.home.aiNodeBanner.missing',
      )}
    </MvpBanner>
  )

  if (!hasProfile) return <Navigate to="/welcome" replace />

  // Until this page has its own reading, show whatever the node list measured last.
  const currentDelay = !reading
    ? current
      ? delays.of(current)
      : -1
    : reading.failures >= DELAY_FAILURES_TO_REPORT
      ? reading.failedDelay
      : reading.samples.length > 0
        ? median(reading.samples)
        : -2

  const sitesDown = MVP_SITES.filter(
    (site) => siteResults?.[site.id] === 'down',
  )
  // Every foreign site down while the domestic one loads points at the node, not the network.
  const foreignSitesDown = MVP_SITES.every(
    (site) => 'domestic' in site !== (siteResults?.[site.id] === 'down'),
  )
  const siteName = (site: (typeof MVP_SITES)[number]) =>
    site.name ?? t('mvp.home.sites.baidu')
  // Red is kept for a node that reaches nothing abroad; a site or two failing is yellow.
  const allForeignDown = MVP_SITES.every(
    (site) => 'domestic' in site || siteResults?.[site.id] === 'down',
  )
  const siteHint = allForeignDown
    ? t('mvp.home.sites.foreignDownHint')
    : t('mvp.home.sites.partialHint', {
        list: MVP_SITES.filter((site) => siteResults?.[site.id] !== 'ok')
          .map(
            (site) =>
              `${siteName(site)} ${t(`mvp.home.sites.status.${siteResults?.[site.id] ?? 'checking'}`)}`,
          )
          .join(t('mvp.home.sites.separator')),
      })
  const traffic = getTrafficUsage(currentProfile)
  const aiResult = aiCheck?.key === speedKey ? aiCheck.result : null
  const delayState = classifyDelay(currentDelay, timeout)
  const chevron = (open: boolean) => (
    <Box
      component={ChevronDownIcon}
      size={15}
      sx={{
        mr: -0.5,
        // Flips through flat instead of spinning; the stroke keeps its weight on the way.
        '& path': {
          vectorEffect: 'non-scaling-stroke',
          transformOrigin: '12px 12px',
          transition: 'transform 340ms cubic-bezier(0.3, 0, 0.1, 1)',
          transform: open ? 'scaleY(-1)' : 'none',
        },
      }}
    />
  )
  // Anything the home page already sees going wrong is worth a look on the check page.
  const hasIssue =
    Boolean(blocker) ||
    (indicator &&
      Boolean(current) &&
      (sitesDown.length > 0 ||
        delayState === 'timeout' ||
        delayState === 'error'))
  const addButton = (
    <Tooltip title={t('mvp.home.actions.addSubscription')}>
      <IconButton
        aria-label={t('mvp.home.actions.addSubscription')}
        onClick={() => goToNodes({ addSubscription: true })}
      >
        <PlusIcon width={16} height={16} />
      </IconButton>
    </Tooltip>
  )
  const checkButton = (
    <Tooltip
      title={
        <MvpShortcutHint
          label={t('mvp.check.actions.open')}
          shortcut={`${mvpCommandKey}D`}
        />
      }
    >
      <IconButton
        aria-label={t('mvp.check.actions.open')}
        aria-keyshortcuts={`${mvpCommandKey === '⌘' ? 'Meta' : 'Control'}+D`}
        onClick={() => navigate('/check')}
      >
        <Badge
          color="error"
          variant="dot"
          invisible={!hasIssue}
          overlap="circular"
        >
          <HugeiconsIcon icon={Activity01Icon} size={18} strokeWidth={1.5} />
        </Badge>
      </IconButton>
    </Tooltip>
  )
  return (
    <MvpPage
      title="Openn"
      autoHideScrollbar
      trailing={
        <Box sx={{ display: 'flex', gap: 0.5, ...pressSx }}>
          {addButton}
          {checkButton}
          {settingsButton}
        </Box>
      }
    >
      {blockerBanner}
      {aiNodeBanner}
      <MvpAiNodePicker
        open={aiPickerOpen}
        selected={aiNode.member ? aiNode.name : null}
        onClose={(picked) => {
          setAiPickerOpen(false)
          if (picked) aiNode.choose(picked)
        }}
      />
      <Stack spacing={5} sx={{ pt: { xs: 5, sm: 8 }, ...pressSx }}>
        <Stack spacing={2} sx={{ alignItems: 'center' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Box
              sx={{
                width: 9,
                height: 9,
                borderRadius: '50%',
                bgcolor: unhealthy
                  ? 'error.main'
                  : indicator
                    ? 'success.main'
                    : 'text.disabled',
              }}
            />
            <Typography
              color={indicator ? 'textPrimary' : 'textSecondary'}
              sx={{ fontSize: 20, fontWeight: 600 }}
            >
              {unhealthy
                ? t('mvp.home.status.unhealthy')
                : indicator
                  ? t('mvp.home.status.connected')
                  : needsDisconnect && !connecting
                    ? t('mvp.home.status.pending')
                    : t('mvp.home.status.disconnected')}
            </Typography>
          </Box>
          <Tooltip
            describeChild
            title={
              <MvpShortcutHint
                label={t(
                  needsDisconnect
                    ? 'mvp.home.actions.disconnect'
                    : 'mvp.home.actions.connect',
                )}
                shortcut={t('mvp.common.space')}
              />
            }
          >
            <Box component="span" sx={{ display: 'inline-flex' }}>
              <Button
                variant="contained"
                size="large"
                aria-keyshortcuts="Space"
                disabled={connecting || isRunStateLoading}
                onClick={() =>
                  changeConnection(needsDisconnect ? 'off' : 'tunnel')
                }
                sx={{
                  minWidth: 138,
                  height: 40,
                  fontSize: 15,
                  boxShadow: indicator ? 'none' : undefined,
                  bgcolor: indicator ? 'text.primary' : undefined,
                  color: indicator
                    ? (theme) =>
                        theme.palette.getContrastText(
                          theme.palette.text.primary,
                        )
                    : undefined,
                  '&:hover': {
                    bgcolor: indicator ? 'text.secondary' : undefined,
                  },
                }}
              >
                {needsDisconnect
                  ? t('mvp.home.actions.disconnect')
                  : t('mvp.home.actions.connect')}
              </Button>
            </Box>
          </Tooltip>
          {unhealthy && (
            <Button onClick={() => navigate('/nodes')}>
              {t('mvp.home.actions.changeNode')}
            </Button>
          )}
          {systemProxyEnabled && indicator && !tunnelEnabled && (
            <Typography color="textSecondary" sx={{ fontSize: 13 }}>
              {t('mvp.home.partialProxy')}
            </Typography>
          )}
          {needsDisconnect && !tunnelEnabled && !connecting && (
            <Button
              disabled={connecting}
              onClick={() => changeConnection('tunnel')}
            >
              {systemProxyEnabled && indicator
                ? t('mvp.home.actions.routeAllApps')
                : t('mvp.home.actions.reconnect')}
            </Button>
          )}
        </Stack>

        <Box
          sx={{
            position: 'relative',
            py: 3,
            borderTop: 1,
            borderColor: 'divider',
          }}
        >
          <Typography color="textSecondary" sx={{ fontSize: 13, mb: 1 }}>
            {t('mvp.home.currentNode')}
          </Typography>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 2,
            }}
          >
            <Box sx={{ minWidth: 0 }}>
              <Typography noWrap sx={{ fontSize: 19, fontWeight: 600 }}>
                {current?.ref.name ?? t('mvp.home.noNode')}
              </Typography>
              {current ? (
                <Box
                  sx={{
                    mt: 1.25,
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 1,
                  }}
                >
                  {unhealthy && (
                    <MvpStatusPill color="text.secondary">
                      {t('mvp.home.awaitingRecovery')}
                    </MvpStatusPill>
                  )}
                  {indicator && !unhealthy && (
                    <>
                      {siteIssue && (
                        <Tooltip
                          title={
                            <MvpShortcutHint label={siteHint} shortcut="S" />
                          }
                        >
                          <MvpStatusPill
                            aria-keyshortcuts="S"
                            color={
                              allForeignDown ? 'error.main' : 'warning.main'
                            }
                            aria-expanded={openPanel === 'sites'}
                            aria-controls="mvp-site-list"
                            onClick={() => togglePanel('sites')}
                            endIcon={chevron(openPanel === 'sites')}
                          >
                            {t('mvp.home.tags.sites')}
                          </MvpStatusPill>
                        </Tooltip>
                      )}
                      {aiEnabled && (
                        <Tooltip
                          title={
                            <MvpShortcutHint
                              label={
                                aiResult
                                  ? t(`mvp.home.ai.verdict.${aiResult.verdict}`)
                                  : t('mvp.home.checking')
                              }
                              shortcut="A"
                            />
                          }
                        >
                          <MvpStatusPill
                            aria-keyshortcuts="A"
                            color={
                              aiResult
                                ? aiVerdictColor(aiResult.verdict)
                                : 'text.secondary'
                            }
                            loading={!aiResult}
                            aria-expanded={openPanel === 'ai'}
                            aria-controls="mvp-ai-panel"
                            onClick={() => togglePanel('ai')}
                            endIcon={chevron(openPanel === 'ai')}
                          >
                            {t('mvp.home.tags.ai')}
                          </MvpStatusPill>
                        </Tooltip>
                      )}
                    </>
                  )}
                  {aiNode.enabled && (
                    <Tooltip
                      open={routingTipOpen}
                      // Moving diagonally to the button leaves the pill before reaching the tooltip.
                      leaveDelay={300}
                      onOpen={() => setRoutingTipOpen(true)}
                      onClose={() => setRoutingTipOpen(false)}
                      slotProps={{
                        transition: { timeout: 120 },
                        tooltip: { sx: { maxWidth: 'none' } },
                      }}
                      title={
                        <Box
                          sx={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 1.25,
                          }}
                        >
                          <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
                            {routingState === 'checking'
                              ? t('mvp.home.checking')
                              : t(`mvp.home.routing.${routingState}`, {
                                  name: aiNode.name ?? '',
                                })}
                          </Box>
                          {routingState === 'ok' &&
                            aiDelayShown !== null &&
                            classifyDelay(aiDelayShown, timeout) !==
                              'untested' && (
                              <Box
                                component="span"
                                sx={{
                                  whiteSpace: 'nowrap',
                                  fontVariantNumeric: 'tabular-nums',
                                  color: mvpDelayColor(aiDelayShown, timeout),
                                }}
                              >
                                {formatMvpDelay(aiDelayShown, timeout)}
                              </Box>
                            )}
                          <Box
                            component="button"
                            type="button"
                            onClick={() => {
                              setRoutingTipOpen(false)
                              setAiPickerOpen(true)
                            }}
                            sx={{
                              flexShrink: 0,
                              px: 1,
                              py: 0.25,
                              border: 0,
                              borderRadius: '6px',
                              bgcolor: 'rgba(255, 255, 255, 0.16)',
                              color: 'inherit',
                              font: 'inherit',
                              fontSize: 12.5,
                              whiteSpace: 'nowrap',
                              cursor: 'pointer',
                              '&:hover': {
                                bgcolor: 'rgba(255, 255, 255, 0.26)',
                              },
                            }}
                          >
                            {t('mvp.home.routing.change')}
                          </Box>
                        </Box>
                      }
                    >
                      <MvpStatusPill
                        color={
                          routingState === 'ok'
                            ? 'success.main'
                            : routingState === 'checking' ||
                                routingState === 'paused'
                              ? 'text.secondary'
                              : 'error.main'
                        }
                      >
                        {t('mvp.home.tags.routing')}
                      </MvpStatusPill>
                    </Tooltip>
                  )}
                  {!unhealthy && (
                    <Tooltip
                      title={
                        delayState === 'testing'
                          ? t('mvp.home.checking')
                          : mvpDelayHint(currentDelay, timeout)
                      }
                    >
                      <MvpStatusPill
                        color={mvpDelayColor(currentDelay, timeout)}
                        loading={delayState === 'testing'}
                      >
                        {delayState === 'testing' || delayState === 'untested'
                          ? t('mvp.home.tags.delay')
                          : formatMvpDelay(currentDelay, timeout)}
                      </MvpStatusPill>
                    </Tooltip>
                  )}
                  {indicator && !unhealthy && (
                    <>
                      <Tooltip
                        title={
                          speedTesting
                            ? t('mvp.home.checking')
                            : speed
                              ? mvpSpeedHint(speed.mbps)
                              : t('mvp.home.speedTestPrompt')
                        }
                      >
                        <MvpStatusPill
                          color={
                            speed && !speedTesting
                              ? mvpSpeedTier(speed.mbps).color
                              : 'text.secondary'
                          }
                          loading={speedTesting}
                        >
                          {speed && !speedTesting
                            ? mvpSpeedTier(speed.mbps).label
                            : t('mvp.home.tags.speed')}
                        </MvpStatusPill>
                      </Tooltip>
                      <Tooltip
                        title={
                          <MvpShortcutHint
                            label={t('mvp.home.actions.retest')}
                            shortcut={`${mvpCommandKey}R`}
                          />
                        }
                      >
                        <IconButton
                          size="small"
                          aria-label={t('mvp.home.actions.retest')}
                          aria-keyshortcuts={`${mvpCommandKey === '⌘' ? 'Meta' : 'Control'}+R`}
                          onClick={() => !speedTesting && onRefreshAll()}
                          sx={{ p: 0.5, color: 'text.secondary' }}
                        >
                          <MvpProgressRing
                            busy={speedTesting}
                            size={17}
                            segments={fractionSegments(speedProgress, 3)}
                          >
                            <ReloadIcon width={15} height={15} />
                          </MvpProgressRing>
                        </IconButton>
                      </Tooltip>
                    </>
                  )}
                </Box>
              ) : (
                <Typography
                  color="textSecondary"
                  sx={{ mt: 0.5, fontSize: 14 }}
                >
                  {t('mvp.home.nodeUnavailable')}
                </Typography>
              )}
            </Box>
            <Tooltip
              title={
                <MvpShortcutHint
                  label={t('mvp.home.actions.changeNode')}
                  shortcut="→"
                />
              }
            >
              <IconButton
                aria-label={t('mvp.home.actions.changeNode')}
                aria-keyshortcuts="ArrowRight"
                onClick={openNodes}
                sx={{ flexShrink: 0 }}
              >
                <ChevronRightIcon size={18} />
              </IconButton>
            </Tooltip>
          </Box>
          {indicator && current && !unhealthy && (
            <Box sx={{ position: 'relative' }}>
              <Box
                ref={clipRef}
                sx={{
                  position: 'absolute',
                  top: 0,
                  left: -PANEL_INSET,
                  right: -PANEL_INSET,
                  overflow: 'hidden',
                  visibility: 'hidden',
                }}
              >
                <Box
                  sx={{
                    position: 'relative',
                    height: '100%',
                    overflow: 'hidden',
                  }}
                >
                  <Box
                    id="mvp-site-list"
                    data-panel="sites"
                    inert={openPanel !== 'sites'}
                    sx={panelSx}
                  >
                    <Box
                      sx={{
                        mt: 2,
                        px: 1.75,
                        py: 0.75,
                        borderRadius: 2.5,
                        bgcolor: 'background.paper',
                        border: 1,
                        borderColor: 'divider',
                      }}
                    >
                      {MVP_SITES.map((site) => {
                        const status = siteResults?.[site.id]
                        const statusLabel = t(
                          `mvp.home.sites.status.${status ?? 'checking'}`,
                        )
                        return (
                          <Box
                            key={site.id}
                            sx={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 1.25,
                              py: 0.875,
                              fontSize: 14,
                            }}
                          >
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              {site.name ?? t('mvp.home.sites.baidu')}
                            </Box>
                            <Tooltip title={statusLabel}>
                              <Box
                                component="span"
                                role="img"
                                aria-label={statusLabel}
                                sx={{
                                  display: 'flex',
                                  flexShrink: 0,
                                  cursor: 'help',
                                  color: !status
                                    ? 'text.disabled'
                                    : status === 'down' || status === 'blocked'
                                      ? 'error.main'
                                      : 'success.main',
                                }}
                              >
                                {!status ? (
                                  <MinusIcon size={18} aria-hidden />
                                ) : status === 'down' ||
                                  status === 'blocked' ? (
                                  <XIcon size={18} aria-hidden />
                                ) : (
                                  <CheckIcon size={18} aria-hidden />
                                )}
                              </Box>
                            </Tooltip>
                          </Box>
                        )
                      })}
                      {foreignSitesDown && (
                        <MvpBanner severity="info" sx={{ my: 0.75 }}>
                          {t('mvp.home.sites.foreignDownHint')}
                        </MvpBanner>
                      )}
                    </Box>
                  </Box>
                  {aiEnabled && (
                    <Box
                      id="mvp-ai-panel"
                      data-panel="ai"
                      inert={openPanel !== 'ai'}
                      sx={panelSx}
                    >
                      <Box
                        sx={{
                          mt: 2,
                          px: 1.75,
                          py: 1.5,
                          borderRadius: 2.5,
                          bgcolor: 'background.paper',
                          border: 1,
                          borderColor: 'divider',
                        }}
                      >
                        <MvpAiPanel
                          result={aiResult}
                          onChangeNode={openNodes}
                        />
                      </Box>
                    </Box>
                  )}
                </Box>
              </Box>
            </Box>
          )}
          <Box
            ref={edgeRef}
            sx={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: '1px',
              bgcolor: 'divider',
            }}
          >
            {traffic && (
              <Tooltip
                title={t('mvp.usage.left', {
                  remaining: formatTrafficAmount(
                    traffic.remaining,
                    i18n.language,
                  ),
                  total: formatTrafficAmount(traffic.total, i18n.language),
                })}
              >
                {/* The line is too thin to hover, so its hit area extends 8px either side. */}
                <Box
                  role="img"
                  sx={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: -8,
                    height: 17,
                    cursor: 'help',
                    '&::before': {
                      content: '""',
                      position: 'absolute',
                      left: 0,
                      top: 7,
                      height: 2,
                      borderRadius: 1,
                      width: `${(traffic.remaining / traffic.total) * 100}%`,
                      bgcolor: traffic.low ? 'warning.main' : 'text.primary',
                      opacity: traffic.low ? 1 : 0.62,
                      transition: 'opacity 150ms, width 400ms ease-out',
                    },
                    '&:hover::before': { opacity: 1 },
                  }}
                />
              </Tooltip>
            )}
          </Box>
        </Box>
      </Stack>
      <BaseDialog
        open={setupOpen}
        title={t('mvp.home.setup.title')}
        okBtn={t('mvp.home.setup.confirm')}
        cancelBtn={t('mvp.common.cancel')}
        loading={connecting}
        loadingIndicator={
          <MvpProgressRing
            size={18}
            color="inherit"
            segments={connectSteps.segments}
          />
        }
        onClose={() => !connecting && setSetupOpen(false)}
        onCancel={() => !connecting && setSetupOpen(false)}
        onOk={() => changeConnection('tunnel', true)}
        contentSx={{ width: { xs: 280, sm: 300 } }}
      >
        <Typography variant="body2">{t('mvp.home.setup.body')}</Typography>
        <Typography variant="body2" sx={{ mt: 1.5 }}>
          {t('mvp.home.setup.vpnHint')}
        </Typography>
      </BaseDialog>
    </MvpPage>
  )
}

export default MvpHomePage

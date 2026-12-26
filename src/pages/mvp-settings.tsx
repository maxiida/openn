import {
  alpha,
  Box,
  Button,
  ButtonBase,
  CircularProgress,
  Collapse,
  Divider,
  IconButton,
  Menu,
  MenuItem,
  Tooltip,
  Typography,
} from '@mui/material'
import { getVersion } from '@tauri-apps/api/app'
import { useLockFn } from 'ahooks'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleHelpIcon,
  Trash2Icon,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate, useSearchParams } from 'react-router'

import { BaseDialog, Switch } from '@/components/base'
import { MvpAiNodePicker } from '@/components/mvp/mvp-ai-node-picker'
import { MvpPage } from '@/components/mvp/mvp-page'
import { MvpProgressRing } from '@/components/mvp/mvp-progress-ring'
import { MvpSegmented } from '@/components/mvp/mvp-segmented'
import { MvpShortcutHint } from '@/components/mvp/mvp-shortcut-hint'
import { useAiNode } from '@/hooks/use-ai-node'
import { useAiNodeHealth } from '@/hooks/use-ai-node-health'
import { useMainProxyGroup } from '@/hooks/use-main-proxy-group'
import { useMvpShortcuts } from '@/hooks/use-mvp-shortcuts'
import { useMvpSteps } from '@/hooks/use-mvp-steps'
import { useVerge } from '@/hooks/use-verge'
import { useAppRefreshers } from '@/providers/app-data-context'
import {
  checkAppUpdate,
  exitApp,
  exportLogs,
  getUpdateStatus,
  installAppUpdate,
  openFeedbackIssue,
  openRepoPage,
  uninstallService,
} from '@/services/cmds'
import delayManager from '@/services/delay'
import { resolveLanguage } from '@/services/i18n'
import { MvpConnectionError, repairMvp } from '@/services/mvp-connection'
import { showNotice } from '@/services/notice-service'
import { revalidateQueries, useQuery } from '@/services/query-client'
import getSystem from '@/utils/get-system'
import { formatMvpDelay, mvpDelayColor } from '@/utils/main-proxy-group'

type ThemeMode = NonNullable<IVergeConfig['theme_mode']>

type UpdateState =
  | { stage: 'checking' }
  | { stage: 'latest' }
  | { stage: 'ready'; version: string }
  | { stage: 'failed' }

const SUPPORTS_GLASS = getSystem() === 'macos'

const Section = ({
  title,
  badge,
  children,
}: {
  title: string
  badge?: ReactNode
  children: ReactNode
}) => (
  <Box>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 1 }}>
      <Typography color="textSecondary" sx={{ fontSize: 13 }}>
        {title}
      </Typography>
      {badge}
    </Box>
    <Box sx={{ borderTop: 1, borderColor: 'divider' }}>{children}</Box>
  </Box>
)

const rowSx = {
  boxSizing: 'border-box',
  width: '100%',
  minHeight: 64,
  px: 1,
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) auto',
  alignItems: 'center',
  gap: 2,
  border: 0,
  borderBottom: 1,
  borderColor: 'divider',
  bgcolor: 'transparent',
  color: 'text.primary',
  textAlign: 'left',
  font: 'inherit',
} as const

const tagSx = {
  px: 0.75,
  borderRadius: 999,
  fontSize: 11,
  fontWeight: 600,
  lineHeight: '18px',
} as const

const mutedTagSx = {
  ...tagSx,
  color: 'text.secondary',
  bgcolor: 'action.hover',
} as const

const RowLabel = ({
  label,
  hint,
  badge,
}: {
  label: string
  hint?: string
  badge?: ReactNode
}) => (
  <Box sx={{ minWidth: 0 }}>
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
      <Typography sx={{ fontSize: 15.5, fontWeight: 500 }}>{label}</Typography>
      {badge}
    </Box>
    {hint && (
      <Typography color="textSecondary" sx={{ fontSize: 12.5, mt: 0.25 }}>
        {hint}
      </Typography>
    )}
  </Box>
)

const Row = ({
  label,
  hint,
  badge,
  children,
}: {
  label: string
  hint?: string
  badge?: ReactNode
  children: ReactNode
}) => (
  <Box sx={rowSx}>
    <RowLabel label={label} hint={hint} badge={badge} />
    {children}
  </Box>
)

const MvpSettingsPage = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { verge, mutateVerge, patchVerge } = useVerge()
  const { refreshAll } = useAppRefreshers()
  const { data: version } = useQuery({
    queryKey: ['getAppVersion'],
    queryFn: getVersion,
  })
  const [repairOpen, setRepairOpen] = useState(false)
  const [repairing, setRepairing] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [uninstallOpen, setUninstallOpen] = useState(false)
  const [uninstalling, setUninstalling] = useState(false)
  const [helpAnchor, setHelpAnchor] = useState<HTMLElement | null>(null)
  const [update, setUpdate] = useState<UpdateState | null>(null)
  const [installing, setInstalling] = useState(false)
  // The background check lands about 10 seconds after launch.
  const { data: updateStatus } = useQuery({
    queryKey: ['getUpdateStatus'],
    queryFn: getUpdateStatus,
    refetchInterval: 60_000,
  })
  const readyUpdate = updateStatus?.ready ?? null
  const newVersion = readyUpdate ?? updateStatus?.available ?? null
  const aiNode = useAiNode()
  const [aiPickerOpen, setAiPickerOpen] = useState(false)
  const { group: mainGroup, delays, timeout } = useMainProxyGroup()
  const aiNodeHealth = useAiNodeHealth()
  const aiNodeDown =
    aiNodeHealth.state === 'down' && aiNodeHealth.node === aiNode.name
  const aiMember = aiNode.enabled ? aiNode.member : undefined
  const aiNodeDelay = aiMember ? delays.of(aiMember) : -1
  // The node list's last result may be old, so measure the AI node whenever this page shows it.
  useEffect(() => {
    if (!aiMember || !mainGroup) return
    void delayManager.checkDelay(aiMember, mainGroup.name, timeout)
  }, [aiMember, mainGroup, timeout])
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const menuAction = searchParams.get('help')
  // The location key tells a repeated menu click apart from a re-render of the same visit.
  const menuActionKey = menuAction ? `${location.key}:${menuAction}` : null
  const [handledMenuActionKey, setHandledMenuActionKey] = useState<
    string | null
  >(null)
  // The repair's own steps, then refreshing what the app shows.
  const repairSteps = useMvpSteps(1)
  useMvpShortcuts([
    { key: 'Escape', allowInControl: true, onPress: () => navigate('/') },
  ])

  // The app menu's items land here as ?help=repair, ?help=uninstall or ?help=update.
  if (menuActionKey !== handledMenuActionKey) {
    setHandledMenuActionKey(menuActionKey)
    if (menuAction === 'repair') setRepairOpen(true)
    if (menuAction === 'update') setUpdate({ stage: 'checking' })
    if (menuAction === 'uninstall') setUninstallOpen(true)
  }

  const themeMode: ThemeMode =
    verge?.theme_mode === 'light' || verge?.theme_mode === 'dark'
      ? verge.theme_mode
      : 'system'
  const language = verge?.language ? resolveLanguage(verge.language) : ''

  const changeVerge = async (patch: Partial<IVergeConfig>) => {
    mutateVerge((prev) => (prev ? { ...prev, ...patch } : prev), false)
    try {
      await patchVerge(patch)
    } catch (error) {
      mutateVerge()
      throw error
    }
  }

  const onAutoLaunch = useLockFn(async (enabled: boolean) => {
    try {
      await changeVerge({ enable_auto_launch: enabled })
    } catch (error) {
      console.error('[Proxy MVP] Auto-launch change failed:', error)
      showNotice.error(t('mvp.settings.autoLaunch.failed'))
    }
  })

  const onPreference = (patch: Partial<IVergeConfig>) => {
    changeVerge(patch).catch((error) => {
      console.error('[Proxy MVP] Preference change failed:', error)
    })
  }

  const onRepair = useLockFn(async () => {
    setRepairing(true)
    repairSteps.reset()
    let succeeded = false
    try {
      const reconnected = await repairMvp(repairSteps.report)
      succeeded = true
      setRepairOpen(false)
      showNotice.success(
        t(
          reconnected
            ? 'mvp.settings.repair.reconnected'
            : 'mvp.settings.repair.done',
        ),
      )
    } catch (error) {
      repairSteps.fail()
      console.error('[Proxy MVP] Repair failed:', error)
      showNotice.error(
        t(
          error instanceof MvpConnectionError && error.stage === 'setup'
            ? 'mvp.settings.repair.setupIncomplete'
            : 'mvp.settings.repair.failed',
        ),
      )
    } finally {
      await Promise.allSettled([
        refreshAll(),
        revalidateQueries([['getVergeConfig'], ['getRuntimeState']]),
      ])
      if (succeeded) repairSteps.advance()
      setRepairing(false)
    }
  })

  // Turning on without a chosen node goes straight to the picker; leaving it empty turns it back off.
  // Without a usable node, routing turns on only once one is picked, so the config never runs
  // with a missing node in between.
  const onAiNodeToggle = (checked: boolean) => {
    if (checked && !aiNode.member) setAiPickerOpen(true)
    else aiNode.setEnabled(checked)
  }

  const onAiPickerClose = (picked: string | null) => {
    setAiPickerOpen(false)
    if (picked) aiNode.choose(picked)
  }

  const onExportLogs = useLockFn(async () => {
    setExporting(true)
    try {
      await exportLogs()
      showNotice.success(t('mvp.settings.exportLogs.done'))
    } catch (error) {
      console.error('[Proxy MVP] Log export failed:', error)
      showNotice.error(t('mvp.settings.exportLogs.failed'))
    } finally {
      setExporting(false)
    }
  })

  const checking = update?.stage === 'checking'
  // Closing the dialog mid-check drops the result.
  useEffect(() => {
    if (!checking) return
    let current = true
    checkAppUpdate()
      .then((ready) => {
        void revalidateQueries([['getUpdateStatus']])
        if (current)
          setUpdate(
            ready ? { stage: 'ready', version: ready } : { stage: 'latest' },
          )
      })
      .catch((error) => {
        console.error('[Proxy MVP] Update check failed:', error)
        if (current) setUpdate({ stage: 'failed' })
      })
    return () => {
      current = false
    }
  }, [checking])

  const onInstallUpdate = useLockFn(async () => {
    setInstalling(true)
    try {
      // Resolves only if the restart was refused; otherwise the app is gone.
      await installAppUpdate()
    } catch (error) {
      console.error('[Proxy MVP] Update install failed:', error)
      showNotice.error(t('mvp.settings.update.installFailed'))
    } finally {
      setInstalling(false)
    }
  })

  const onFeedback = () => {
    openFeedbackIssue().catch((error) => {
      console.error('[Proxy MVP] Opening feedback failed:', error)
      showNotice.error(t('mvp.settings.feedback.failed'))
    })
  }

  const closeUpdate = () => !installing && setUpdate(null)

  const onUninstall = useLockFn(async () => {
    setUninstalling(true)
    try {
      await uninstallService()
      // Quitting also restores the system proxy and DNS settings.
      await exitApp()
    } catch (error) {
      console.error('[Proxy MVP] Service uninstall failed:', error)
      showNotice.error(t('mvp.settings.uninstall.failed'))
      setUninstalling(false)
    }
  })

  return (
    <MvpPage
      title={t('mvp.settings.title')}
      footer={
        <Box sx={{ display: 'grid', justifyItems: 'center', gap: 0.5 }}>
          <Button
            size="small"
            color="inherit"
            startIcon={<CircleHelpIcon size={15} />}
            aria-haspopup="menu"
            aria-expanded={Boolean(helpAnchor)}
            onClick={(event) => setHelpAnchor(event.currentTarget)}
            sx={{
              color: 'text.secondary',
              fontSize: 13,
              '&:hover': { color: 'text.primary' },
            }}
          >
            {t('mvp.settings.help')}
          </Button>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
            <Typography
              component="button"
              type="button"
              color="textDisabled"
              onClick={() => {
                openRepoPage().catch((error) =>
                  console.error('[Proxy MVP] Failed to open GitHub:', error),
                )
              }}
              sx={{
                p: 0,
                border: 0,
                background: 'none',
                font: 'inherit',
                fontSize: 12,
                fontVariantNumeric: 'tabular-nums',
                cursor: 'pointer',
                '&:hover': { color: 'text.secondary' },
              }}
            >
              {version ? `Openn ${version}` : ''}
            </Typography>
            {version && import.meta.env.DEV && (
              <Box
                component="span"
                sx={{
                  px: 0.625,
                  borderRadius: 0.75,
                  border: 1,
                  borderColor: 'divider',
                  color: 'text.secondary',
                  fontSize: 10,
                  fontWeight: 600,
                  lineHeight: '16px',
                }}
              >
                Dev
              </Box>
            )}
          </Box>
          <Menu
            anchorEl={helpAnchor}
            open={Boolean(helpAnchor)}
            onClose={() => setHelpAnchor(null)}
            anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
            transformOrigin={{ vertical: 'bottom', horizontal: 'center' }}
            slotProps={{
              paper: { sx: { mt: -1, minWidth: 0 } },
              list: { sx: { '& .MuiMenuItem-root': { gap: 1.25, pr: 2 } } },
            }}
          >
            <MenuItem
              onClick={() => {
                setHelpAnchor(null)
                navigate('/welcome', { state: { fromHelp: true } })
              }}
            >
              {t('mvp.settings.onboarding')}
            </MenuItem>
            <MenuItem
              disabled={checking}
              onClick={() => {
                setHelpAnchor(null)
                setUpdate({ stage: 'checking' })
              }}
            >
              {t('mvp.settings.update.label')}
            </MenuItem>
            <MenuItem
              onClick={() => {
                setHelpAnchor(null)
                onFeedback()
              }}
            >
              {t('mvp.settings.feedback.label')}
            </MenuItem>
            <MenuItem
              disabled={repairing}
              onClick={() => {
                setHelpAnchor(null)
                setRepairOpen(true)
              }}
            >
              {t('mvp.settings.repair.label')}
            </MenuItem>
            <MenuItem
              disabled={exporting}
              onClick={() => {
                setHelpAnchor(null)
                onExportLogs()
              }}
            >
              {t('mvp.settings.exportLogs.label')}
            </MenuItem>
            <Divider />
            <MenuItem
              disabled={uninstalling}
              onClick={() => {
                setHelpAnchor(null)
                setUninstallOpen(true)
              }}
              sx={{
                color: 'error.main',
                '&:hover, &.Mui-focusVisible': {
                  bgcolor: (theme) => alpha(theme.palette.error.main, 0.1),
                },
              }}
            >
              <Trash2Icon size={16} />
              {t('mvp.settings.uninstall.label')}
            </MenuItem>
          </Menu>
        </Box>
      }
      leading={
        <Tooltip
          title={
            <MvpShortcutHint label={t('mvp.common.back')} shortcut="Esc" />
          }
        >
          <IconButton
            aria-label={t('mvp.common.back')}
            aria-keyshortcuts="Escape"
            onClick={() => navigate('/')}
          >
            <ChevronLeftIcon size={18} />
          </IconButton>
        </Tooltip>
      }
    >
      <Box sx={{ display: 'grid', gap: 5, pt: 1 }}>
        <Section title={t('mvp.settings.general')}>
          <Row
            label={t('mvp.settings.autoLaunch.label')}
            hint={t('mvp.settings.autoLaunch.hint')}
          >
            <Switch
              checked={verge?.enable_auto_launch ?? false}
              disabled={!verge}
              onChange={(_, checked) => onAutoLaunch(checked)}
              slotProps={{
                input: { 'aria-label': t('mvp.settings.autoLaunch.label') },
              }}
            />
          </Row>
          <Row label={t('mvp.settings.language.label')}>
            <MvpSegmented
              label={t('mvp.settings.language.label')}
              value={language}
              options={[
                { value: '', label: t('mvp.settings.language.system') },
                { value: 'zh', label: '中文' },
                { value: 'en', label: 'English' },
              ]}
              onChange={(value) => onPreference({ language: value })}
            />
          </Row>
          <Row
            label={t('mvp.settings.autoUpdate.label')}
            badge={
              newVersion ? (
                <Tooltip
                  title={t('mvp.settings.update.available', {
                    version: newVersion,
                  })}
                >
                  <ButtonBase
                    onClick={() =>
                      setUpdate(
                        readyUpdate
                          ? { stage: 'ready', version: readyUpdate }
                          : { stage: 'checking' },
                      )
                    }
                    sx={(theme) => ({
                      ...tagSx,
                      color: 'success.main',
                      bgcolor: alpha(theme.palette.success.main, 0.14),
                    })}
                  >
                    {t('mvp.settings.update.newVersion')}
                  </ButtonBase>
                </Tooltip>
              ) : updateStatus?.up_to_date ? (
                <Box component="span" sx={mutedTagSx}>
                  {t('mvp.settings.update.upToDate')}
                </Box>
              ) : undefined
            }
          >
            <Switch
              checked={verge?.auto_check_update !== false}
              disabled={!verge}
              onChange={(_, checked) =>
                onPreference({ auto_check_update: checked })
              }
              slotProps={{
                input: { 'aria-label': t('mvp.settings.autoUpdate.label') },
              }}
            />
          </Row>
        </Section>

        <Section title={t('mvp.settings.appearance.label')}>
          <Row label={t('mvp.settings.appearance.theme')}>
            <MvpSegmented<ThemeMode>
              label={t('mvp.settings.appearance.theme')}
              value={themeMode}
              options={[
                { value: 'system', label: t('mvp.settings.appearance.system') },
                { value: 'light', label: t('mvp.settings.appearance.light') },
                { value: 'dark', label: t('mvp.settings.appearance.dark') },
              ]}
              onChange={(value) => onPreference({ theme_mode: value })}
            />
          </Row>
          {SUPPORTS_GLASS && (
            <Row
              label={t('mvp.settings.glass.label')}
              hint={t('mvp.settings.glass.hint')}
            >
              <Switch
                checked={verge?.enable_glass === true}
                disabled={!verge}
                onChange={(_, checked) =>
                  onPreference({ enable_glass: checked })
                }
                slotProps={{
                  input: { 'aria-label': t('mvp.settings.glass.label') },
                }}
              />
            </Row>
          )}
        </Section>

        <Section title={t('mvp.nodes.title')}>
          <Row label={t('mvp.settings.autoDelayTest.label')}>
            <Switch
              checked={verge?.enable_auto_delay_test !== false}
              disabled={!verge}
              onChange={(_, checked) =>
                onPreference({ enable_auto_delay_test: checked })
              }
              slotProps={{
                input: {
                  'aria-label': t('mvp.settings.autoDelayTest.label'),
                },
              }}
            />
          </Row>
          <Row
            label={t('mvp.settings.aiCheck.label')}
            hint={t('mvp.settings.aiCheck.hint')}
          >
            <Switch
              checked={verge?.enable_ai_check !== false}
              disabled={!verge}
              onChange={(_, checked) =>
                onPreference({ enable_ai_check: checked })
              }
              slotProps={{
                input: { 'aria-label': t('mvp.settings.aiCheck.label') },
              }}
            />
          </Row>
        </Section>

        <Section
          title={t('mvp.settings.routing')}
          badge={
            <Box component="span" sx={mutedTagSx}>
              Beta
            </Box>
          }
        >
          <Row
            label={t('mvp.settings.aiNode.label')}
            hint={t('mvp.settings.aiNode.hint')}
          >
            <Switch
              checked={aiNode.enabled || aiPickerOpen}
              onChange={(_, checked) => onAiNodeToggle(checked)}
              slotProps={{
                input: { 'aria-label': t('mvp.settings.aiNode.label') },
              }}
            />
          </Row>
          <Collapse in={aiNode.enabled && Boolean(aiNode.name)} unmountOnExit>
            <Row label={t('mvp.settings.aiNode.node')}>
              <ButtonBase
                onClick={() => setAiPickerOpen(true)}
                sx={{
                  maxWidth: 320,
                  minHeight: 32,
                  px: 1.25,
                  gap: 0.5,
                  borderRadius: 2,
                  color: aiNode.member ? 'text.primary' : 'text.secondary',
                  fontSize: 14,
                  '&:hover, &.Mui-focusVisible': { bgcolor: 'action.hover' },
                }}
              >
                <Box
                  component="span"
                  sx={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {aiNode.member?.ref.name ?? t('mvp.settings.aiNode.choose')}
                </Box>
                {aiNode.member && (
                  <Box
                    component="span"
                    sx={{
                      flexShrink: 0,
                      ml: 0.5,
                      fontSize: 13.5,
                      fontVariantNumeric: 'tabular-nums',
                      color: aiNodeDown
                        ? 'error.main'
                        : mvpDelayColor(aiNodeDelay, timeout),
                    }}
                  >
                    {aiNodeDown
                      ? t('mvp.settings.aiNode.noResponse')
                      : formatMvpDelay(aiNodeDelay, timeout)}
                  </Box>
                )}
                <Box
                  component={ChevronRightIcon}
                  size={16}
                  sx={{ flexShrink: 0, color: 'text.secondary' }}
                />
              </ButtonBase>
            </Row>
          </Collapse>
        </Section>
      </Box>

      <MvpAiNodePicker
        open={aiPickerOpen}
        selected={aiNode.member ? aiNode.name : null}
        onClose={onAiPickerClose}
      />

      <BaseDialog
        open={update !== null}
        title={t('mvp.settings.update.label')}
        okBtn={
          update?.stage === 'ready'
            ? t('mvp.settings.update.restart')
            : t('mvp.settings.update.ok')
        }
        cancelBtn={
          checking ? t('mvp.common.cancel') : t('mvp.settings.update.later')
        }
        disableCancel={!checking && update?.stage !== 'ready'}
        disableOk={checking}
        loading={installing}
        onClose={closeUpdate}
        onCancel={closeUpdate}
        onOk={update?.stage === 'ready' ? onInstallUpdate : closeUpdate}
        contentSx={{ width: { xs: 280, sm: 300 } }}
      >
        <Typography variant="body2">
          {checking && (
            <Box
              component="span"
              sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}
            >
              <CircularProgress size={14} color="inherit" />
              {t('mvp.settings.update.checking')}
            </Box>
          )}
          {update?.stage === 'latest' &&
            t('mvp.settings.update.latest', { version })}
          {update?.stage === 'ready' &&
            t('mvp.settings.update.ready', { version: update.version })}
          {update?.stage === 'failed' && t('mvp.settings.update.failed')}
        </Typography>
      </BaseDialog>

      <BaseDialog
        open={uninstallOpen}
        title={t('mvp.settings.uninstall.label')}
        okBtn={t('mvp.settings.uninstall.confirm')}
        cancelBtn={t('mvp.common.cancel')}
        loading={uninstalling}
        onClose={() => !uninstalling && setUninstallOpen(false)}
        onCancel={() => !uninstalling && setUninstallOpen(false)}
        onOk={onUninstall}
        contentSx={{ width: { xs: 280, sm: 300 } }}
      >
        <Typography variant="body2">
          {t('mvp.settings.uninstall.body')}
        </Typography>
      </BaseDialog>

      <BaseDialog
        open={repairOpen}
        title={t('mvp.settings.repair.label')}
        okBtn={t('mvp.settings.repair.confirm')}
        cancelBtn={t('mvp.common.cancel')}
        loading={repairing}
        loadingIndicator={
          <MvpProgressRing
            size={18}
            color="inherit"
            segments={repairSteps.segments}
          />
        }
        onClose={() => !repairing && setRepairOpen(false)}
        onCancel={() => !repairing && setRepairOpen(false)}
        onOk={onRepair}
        contentSx={{ width: { xs: 280, sm: 300 } }}
      >
        <Typography variant="body2">{t('mvp.settings.repair.body')}</Typography>
      </BaseDialog>
    </MvpPage>
  )
}

export default MvpSettingsPage

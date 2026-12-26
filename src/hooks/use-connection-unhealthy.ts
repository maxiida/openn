import { useEffect, useState } from 'react'

import { getConnectionUnhealthy } from '@/services/cmds'
import { subscribeVergeEvents } from '@/services/events'

/** Same as `WAKE_GRACE` in the tray's health.rs. */
const WAKE_GRACE_MS = 30_000

/**
 * Whether the selected node stopped responding, the same verdict the tray and Dock dots show.
 * `epoch` counts the changes, so results can be tied to the stretch they were measured in.
 * `settling` holds for a while after the Mac wakes, when a failure only means the network is
 * still coming back.
 */
export const useConnectionUnhealthy = () => {
  const [health, setHealth] = useState({ unhealthy: false, epoch: 0 })
  const [settling, setSettling] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const apply = (unhealthy: boolean) =>
      setHealth((prev) =>
        prev.unhealthy === unhealthy
          ? prev
          : { unhealthy, epoch: prev.epoch + 1 },
      )
    const unsubscribe = subscribeVergeEvents(
      {
        'verge://connection-health-changed': apply,
        'verge://mac-woke': () => {
          setSettling(true)
          clearTimeout(timer)
          timer = setTimeout(() => setSettling(false), WAKE_GRACE_MS)
        },
      },
      () => {
        getConnectionUnhealthy()
          .then(apply)
          .catch((error) => {
            console.warn('[Proxy MVP] Connection health unavailable:', error)
          })
      },
    )
    return () => {
      unsubscribe()
      clearTimeout(timer)
    }
  }, [])
  return { ...health, settling }
}

import { Box } from '@mui/material'
import { type PointerEvent, useEffect, useRef } from 'react'

const MIN_THUMB_HEIGHT = 32
const HIDE_DELAY_MS = 900
const HOVER_ZONE = 16

interface MvpScrollbarProps {
  scroller: HTMLElement | null
  autoHide?: boolean
}

// Drawn over the page because a styled WebKit scrollbar always takes width, which shifts the
// content when it appears. Must sit in the same positioned parent as `scroller`.
export const MvpScrollbar = ({
  scroller,
  autoHide = false,
}: MvpScrollbarProps) => {
  const thumbRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ y: number; scrollTop: number } | null>(null)

  useEffect(() => {
    const thumb = thumbRef.current
    if (!scroller || !thumb) return

    let scrollable = false
    let near = false
    let awake = !autoHide
    let timer: ReturnType<typeof setTimeout> | undefined

    const show = () => {
      const held = near || dragRef.current !== null
      const visible = scrollable && (awake || held)
      thumb.style.opacity = visible ? '1' : '0'
      thumb.style.pointerEvents = visible ? 'auto' : 'none'
      if (!autoHide) return
      thumb.style.transitionDuration = visible ? '220ms, 160ms' : '550ms, 160ms'
      thumb.style.width = scrollable && held ? '8px' : 'var(--scrollbar-size)'
    }
    const wake = () => {
      if (!autoHide) return
      awake = true
      clearTimeout(timer)
      timer = setTimeout(() => {
        awake = false
        show()
      }, HIDE_DELAY_MS)
    }

    const update = () => {
      const { clientHeight, scrollHeight, scrollTop, offsetTop } = scroller
      const range = scrollHeight - clientHeight
      scrollable = range > 1
      show()
      // Keeps its last size and place while fading out.
      if (!scrollable) return
      const height = Math.max(
        MIN_THUMB_HEIGHT,
        (clientHeight * clientHeight) / scrollHeight,
      )
      const progress = Math.min(1, Math.max(0, scrollTop / range))
      thumb.style.height = `${height}px`
      thumb.style.top = `${offsetTop + progress * (clientHeight - height)}px`
    }

    const observer = new ResizeObserver(update)
    observer.observe(scroller)
    for (const child of scroller.children) observer.observe(child)
    const onScroll = () => {
      wake()
      update()
    }
    const setNear = (next: boolean) => {
      if (near === next) return
      near = next
      if (!near) wake()
      show()
    }
    const onMove = (event: globalThis.PointerEvent) =>
      setNear(
        scroller.getBoundingClientRect().right - event.clientX < HOVER_ZONE,
      )
    const onLeave = () => setNear(false)
    const area = autoHide ? scroller.parentElement : null
    area?.addEventListener('pointermove', onMove)
    area?.addEventListener('pointerleave', onLeave)
    scroller.addEventListener('scroll', onScroll, { passive: true })
    update()
    return () => {
      observer.disconnect()
      clearTimeout(timer)
      area?.removeEventListener('pointermove', onMove)
      area?.removeEventListener('pointerleave', onLeave)
      scroller.removeEventListener('scroll', onScroll)
    }
  }, [scroller, autoHide])

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!scroller || event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { y: event.clientY, scrollTop: scroller.scrollTop }
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!scroller || !drag) return
    const { clientHeight, scrollHeight } = scroller
    const track = clientHeight - event.currentTarget.offsetHeight
    if (track <= 0) return
    scroller.scrollTo({
      top:
        drag.scrollTop +
        ((event.clientY - drag.y) / track) * (scrollHeight - clientHeight),
    })
  }

  const endDrag = () => {
    dragRef.current = null
  }

  return (
    <Box
      ref={thumbRef}
      aria-hidden
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      sx={{
        opacity: 0,
        pointerEvents: 'none',
        transition: 'opacity 280ms ease, width 160ms ease',
        position: 'absolute',
        right: 0,
        zIndex: 11,
        width: 'var(--scrollbar-size)',
        borderRadius: '4px',
        bgcolor: 'var(--scrollbar-thumb)',
      }}
    />
  )
}

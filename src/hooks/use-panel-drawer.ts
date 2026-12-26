import { useCallback, useLayoutEffect, useRef } from 'react'

type Curve = (seconds: number) => { x: number; v: number }

interface Run {
  height: Curve
  opacity: Map<HTMLElement, Curve>
  clock: Animation
}

const SPRING_SECONDS = 0.42
const FADE_IN_SECONDS = 0.34
const FADE_OUT_SECONDS = 0.17
const FADE_CLOSE_SECONDS = 0.4
// The closing panel leaves before the next one appears, so their texts never overlap.
const HANDOVER_OPACITY = 0.22
// How far the panel trails the line, as if it sat behind the page. Any more and the tallest
// panel's card starts out touching the pills above it.
const PARALLAX = 0.04
const FRAME_SECONDS = 1 / 60
// The section's bottom padding: the line sits this far below the panels.
const LINE_GAP = 24

const still =
  (x: number): Curve =>
  () => ({ x, v: 0 })

/** Critically damped, so it keeps the speed it is interrupted with and never overshoots. */
const spring = (from: number, v: number, to: number, period: number): Curve => {
  const w = (2 * Math.PI) / period
  const a = from - to
  const b = v + w * a
  return (t) => {
    const decay = Math.exp(-w * t)
    return { x: to + (a + b * t) * decay, v: (b - w * (a + b * t)) * decay }
  }
}

const delayed =
  (curve: Curve, delay: number, before: number): Curve =>
  (t) =>
    t < delay ? { x: before, v: 0 } : curve(t - delay)

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

/**
 * Opens panels like a drawer whose front edge is the line below them. Layout changes only when a
 * run starts and ends; in between everything is a transform or opacity animation, because laying
 * out the glass window every frame drops frames.
 *
 * Expects `clipRef` > one mover element > panels marked `data-panel`, and `clipRef`'s parent to
 * reserve the height.
 */
export const usePanelDrawer = (open: string | null) => {
  const clipRef = useRef<HTMLElement | null>(null)
  const edgeRef = useRef<HTMLDivElement>(null)
  const runRef = useRef<Run | null>(null)
  const animationsRef = useRef<Animation[]>([])
  const heightRef = useRef(0)
  const widthRef = useRef(0)
  const shownRef = useRef<string | null>(null)

  const settle = useCallback((next: string | null, animate: boolean) => {
    const clip = clipRef.current
    const frame = clip?.parentElement
    const mover = clip?.firstElementChild
    const edge = edgeRef.current
    if (!clip || !frame || !(mover instanceof HTMLElement) || !edge) return

    const panels = [...mover.children].filter(
      (child): child is HTMLElement => child instanceof HTMLElement,
    )
    const target = panels.find((panel) => panel.dataset.panel === next)
    const to = target?.offsetHeight ?? 0

    const run = runRef.current
    const elapsed = Number(run?.clock.currentTime ?? 0) / 1000
    const from = run ? run.height(elapsed) : { x: heightRef.current, v: 0 }
    const wasClosed = !run && heightRef.current === 0
    const opacityNow = (panel: HTMLElement) =>
      run?.opacity.get(panel)?.(elapsed).x ??
      (heightRef.current > 0 && panel.dataset.panel === shownRef.current
        ? 1
        : 0)
    const opacities = new Map(panels.map((panel) => [panel, opacityNow(panel)]))

    const stop = () => {
      animationsRef.current.forEach((animation) => animation.cancel())
      animationsRef.current = []
      runRef.current = null
    }
    const rest = () => {
      stop()
      heightRef.current = to
      frame.style.height = `${to}px`
      clip.style.height = `${to + LINE_GAP}px`
      clip.style.visibility = to ? 'visible' : 'hidden'
      for (const panel of panels) {
        panel.style.visibility = panel === target ? 'inherit' : 'hidden'
      }
    }

    shownRef.current = next
    if (
      !animate ||
      (Math.abs(from.x - to) < 0.5 && !run) ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      rest()
      return
    }

    stop()
    const room = Math.max(from.x, to, heightRef.current)
    heightRef.current = room
    frame.style.height = `${room}px`
    clip.style.height = `${room + LINE_GAP}px`
    clip.style.visibility = 'visible'

    const height = spring(from.x, from.v, to, SPRING_SECONDS)
    let handover = 0
    const opacity = new Map<HTMLElement, Curve>()
    for (const panel of panels) {
      if (panel === target) continue
      const now = opacities.get(panel) ?? 0
      const curve = now
        ? spring(now, 0, 0, target ? FADE_OUT_SECONDS : FADE_CLOSE_SECONDS)
        : still(0)
      while (curve(handover).x > HANDOVER_OPACITY && handover < 1) {
        handover += FRAME_SECONDS
      }
      opacity.set(panel, curve)
    }
    if (target) {
      const now = opacities.get(target) ?? 0
      opacity.set(
        target,
        wasClosed
          ? still(1)
          : delayed(spring(now, 0, 1, FADE_IN_SECONDS), handover, now),
      )
    }

    let seconds = 0
    while (
      seconds < 1.2 &&
      (Math.abs(height(seconds).x - to) > 0.25 ||
        [...opacity].some(
          ([panel, curve]) =>
            Math.abs(curve(seconds).x - (panel === target ? 1 : 0)) > 0.01,
        ))
    ) {
      seconds += FRAME_SECONDS
    }
    const steps = Math.max(1, Math.round(seconds / FRAME_SECONDS))
    const times = Array.from(
      { length: steps + 1 },
      (_, index) => index * FRAME_SECONDS,
    )
    const heights = times.map((time) => Math.max(0, height(time).x))
    const play = (element: Element, keyframes: Keyframe[]) => {
      const animation = element.animate(keyframes, {
        duration: steps * FRAME_SECONDS * 1000,
        fill: 'both',
      })
      animationsRef.current.push(animation)
      return animation
    }
    const slide = (y: number) => ({ transform: `translateY(${y}px)` })

    const clock = play(
      edge,
      heights.map((h) => slide(h - room)),
    )
    play(
      mover,
      heights.map((h) => slide(h - room)),
    )
    for (const [panel, curve] of opacity) {
      const visible = (opacities.get(panel) ?? 0) > 0 || panel === target
      panel.style.visibility = visible ? 'inherit' : 'hidden'
      if (!visible) continue
      const full = panel.offsetHeight
      play(
        panel,
        heights.map((h, index) => ({
          // Undoes the mover, so the panel holds still while the line uncovers it.
          ...slide(room - h + Math.min(0, h - full) * PARALLAX),
          opacity: clamp01(curve(times[index]).x) * clamp01(h / 50),
        })),
      )
    }

    // Shrinking the page while it is scrolled down would snap it at the end; slide it there instead.
    const scroller = clip.closest('[data-mvp-scroller]')
    const body = clip.closest('[data-mvp-body]')
    if (scroller && body && scroller.scrollTop > 0) {
      const { scrollTop } = scroller
      const overflow =
        body.getBoundingClientRect().bottom -
        scroller.getBoundingClientRect().top +
        scrollTop -
        scroller.clientHeight
      const shifts = heights.map((h) =>
        Math.max(0, scrollTop - Math.max(0, overflow - room + h)),
      )
      if (shifts.some((shift) => shift > 0)) play(body, shifts.map(slide))
    }

    runRef.current = { height, opacity, clock }
    clock.onfinish = rest
  }, [])

  const openRef = useRef(open)
  useLayoutEffect(() => {
    openRef.current = open
    if (shownRef.current !== open) settle(open, true)
  }, [open, settle])

  const attachClip = useCallback(
    (clip: HTMLElement | null) => {
      clipRef.current = clip
      const mover = clip?.firstElementChild
      if (!clip || !mover) return
      widthRef.current = clip.clientWidth
      settle(openRef.current, false)
      const observer = new ResizeObserver(() => {
        const resized = widthRef.current !== clip.clientWidth
        widthRef.current = clip.clientWidth
        const panel = [...mover.children].find(
          (child) => (child as HTMLElement).dataset.panel === shownRef.current,
        ) as HTMLElement | undefined
        const height = panel?.offsetHeight ?? 0
        const heading = runRef.current?.height(10).x ?? heightRef.current
        if (Math.abs(height - heading) >= 0.5) {
          settle(shownRef.current, !resized)
        }
      })
      for (const panel of mover.children) observer.observe(panel)
      return () => {
        observer.disconnect()
        animationsRef.current.forEach((animation) => animation.cancel())
        animationsRef.current = []
        runRef.current = null
        heightRef.current = 0
        clipRef.current = null
      }
    },
    [settle],
  )

  return { clipRef: attachClip, edgeRef }
}

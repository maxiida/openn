use crate::core::handle;
use crate::process::AsyncHandler;
use parking_lot::Mutex;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;
use tauri::image::Image;

use objc2::MainThreadMarker;
use objc2_app_kit::NSStatusItem;

use super::status_dot::DotColor;
use super::{TRAY_ID, dock_icon, status_dot};

const GREEN: DotColor = DotColor {
    on_dark: [52.0, 199.0, 89.0],
    on_light: [23.0, 138.0, 54.0],
};
const RED: DotColor = DotColor {
    on_dark: [255.0, 59.0, 48.0],
    on_light: [224.0, 40.0, 28.0],
};

/// The menu bar scales the image to a fixed height, so every pixel of padding shrinks the logo.
const PAD: u32 = 3;
/// Dot centre, radius and clear ring as fractions of the logo height, matching the Dock icon
/// (`scripts/render-dock-icons.swift`). The ring is cut out of the logo so the two shapes stay distinct.
const DOT_X: f32 = 0.710;
const DOT_Y: f32 = 0.879;
const DOT_RADIUS: f32 = 0.1227;
const DOT_GAP: f32 = 0.0704;
const IDLE_ALPHA: f32 = 0.35;

const FADE_FRAMES: u32 = 10;
const FRAME_INTERVAL: Duration = Duration::from_millis(30);
const PULSE_INTERVAL: Duration = Duration::from_millis(60);
const PULSE_STEPS: u32 = 16;

#[derive(Clone, Copy)]
struct Visual {
    logo_alpha: f32,
    /// The coloured dot, drawn over the logo by `status_dot`.
    dot: DotColor,
    dot_alpha: f32,
    /// The "connecting" dot, part of the template so it takes the logo's colour.
    mono_alpha: f32,
    /// The clear ring around the dot. It holds open while the dot pulses, so the logo never shows through.
    cut_alpha: f32,
}

impl Visual {
    fn lerp(self, to: Self, t: f32) -> Self {
        let mix = |a: f32, b: f32| a + (b - a) * t;
        Self {
            logo_alpha: mix(self.logo_alpha, to.logo_alpha),
            dot: DotColor {
                on_dark: std::array::from_fn(|i| mix(self.dot.on_dark[i], to.dot.on_dark[i])),
                on_light: std::array::from_fn(|i| mix(self.dot.on_light[i], to.dot.on_light[i])),
            },
            dot_alpha: mix(self.dot_alpha, to.dot_alpha),
            mono_alpha: mix(self.mono_alpha, to.mono_alpha),
            cut_alpha: mix(self.cut_alpha, to.cut_alpha),
        }
    }
}

struct Mask {
    alpha: Vec<u8>,
    width: u32,
    height: u32,
    dot: (f32, f32),
    radius: f32,
    gap: f32,
}

/// The logo cropped to its opaque bounds, with room for the status dot over its bottom-right corner.
fn mask() -> &'static Mask {
    static MASK: OnceLock<Mask> = OnceLock::new();
    MASK.get_or_init(|| {
        #[allow(clippy::expect_used, reason = "the logo is embedded at compile time")]
        let img = Image::from_bytes(include_bytes!("../../../icons/tray-logo.png")).expect("embedded tray logo");
        let (src_w, src_h, rgba) = (img.width(), img.height(), img.rgba());
        let src_alpha = |x: u32, y: u32| rgba[((y * src_w + x) * 4 + 3) as usize];

        let (mut x0, mut y0, mut x1, mut y1) = (src_w, src_h, 0, 0);
        for y in 0..src_h {
            for x in 0..src_w {
                if src_alpha(x, y) > 0 {
                    (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
                }
            }
        }
        let (logo_w, logo_h) = (x1 - x0 + 1, y1 - y0 + 1);

        let scale = logo_h as f32;
        let (radius, gap) = (DOT_RADIUS * scale, DOT_GAP * scale);
        let dot = (PAD as f32 + DOT_X * scale, PAD as f32 + DOT_Y * scale);
        let width = (logo_w + 2 * PAD).max((dot.0 + radius).ceil() as u32 + 1);
        let height = (logo_h + 2 * PAD).max((dot.1 + radius).ceil() as u32 + 1);

        let mut alpha = vec![0u8; (width * height) as usize];
        for y in 0..logo_h {
            for x in 0..logo_w {
                alpha[((y + PAD) * width + x + PAD) as usize] = src_alpha(x + x0, y + y0);
            }
        }
        Mask {
            alpha,
            width,
            height,
            dot,
            radius,
            gap,
        }
    })
}

/// A template image: AppKit colours it to suit the menu bar, so only its alpha matters.
fn render(v: Visual) -> Image<'static> {
    let Mask {
        alpha,
        width,
        height,
        dot,
        radius,
        gap,
    } = mask();
    let mut out = vec![0u8; alpha.len() * 4];
    for y in 0..*height {
        for x in 0..*width {
            let i = (y * width + x) as usize;
            let (px, py) = (x as f32 + 0.5, y as f32 + 0.5);
            let d = ((px - dot.0).powi(2) + (py - dot.1).powi(2)).sqrt();
            let cover = |r: f32| (r - d + 0.5).clamp(0.0, 1.0);
            let la = f32::from(alpha[i]) / 255.0 * v.logo_alpha * (1.0 - cover(radius + gap) * v.cut_alpha);
            let da = cover(*radius) * v.mono_alpha;
            out[i * 4 + 3] = ((la + da * (1.0 - la)) * 255.0).round() as u8;
        }
    }
    Image::new_owned(out, *width, *height)
}

/// Dot centre and radius as fractions of the rendered image, for `status_dot`.
fn dot_geometry() -> (f64, f64, f64) {
    let Mask {
        width,
        height,
        dot,
        radius,
        ..
    } = mask();
    let (width, height) = (f64::from(*width), f64::from(*height));
    (
        f64::from(dot.0) / width,
        f64::from(dot.1) / height,
        f64::from(*radius) / height,
    )
}

pub fn global() -> &'static StatusIcon {
    static ICON: OnceLock<StatusIcon> = OnceLock::new();
    ICON.get_or_init(StatusIcon::new)
}

pub struct StatusIcon {
    generation: AtomicU64,
    connecting: AtomicBool,
    unhealthy: AtomicBool,
    current: Mutex<Visual>,
}

impl StatusIcon {
    pub const fn new() -> Self {
        Self {
            generation: AtomicU64::new(0),
            connecting: AtomicBool::new(false),
            unhealthy: AtomicBool::new(false),
            current: Mutex::new(Self::idle()),
        }
    }

    const fn idle() -> Visual {
        Visual {
            logo_alpha: IDLE_ALPHA,
            dot: GREEN,
            dot_alpha: 0.0,
            mono_alpha: 0.0,
            cut_alpha: 0.0,
        }
    }

    const fn connected_visual() -> Visual {
        Visual {
            logo_alpha: 1.0,
            dot: GREEN,
            dot_alpha: 1.0,
            mono_alpha: 0.0,
            cut_alpha: 1.0,
        }
    }

    const fn unhealthy_visual() -> Visual {
        Visual {
            logo_alpha: 1.0,
            dot: RED,
            dot_alpha: 1.0,
            mono_alpha: 0.0,
            cut_alpha: 1.0,
        }
    }

    fn settled_visual(&self, connected: bool) -> Visual {
        if !connected {
            Self::idle()
        } else if self.unhealthy.load(Ordering::SeqCst) {
            Self::unhealthy_visual()
        } else {
            Self::connected_visual()
        }
    }

    fn connecting_visual(&self, alpha: f32) -> Visual {
        Visual {
            logo_alpha: 1.0,
            dot: self.current.lock().dot,
            dot_alpha: 0.0,
            mono_alpha: alpha,
            cut_alpha: 1.0,
        }
    }

    pub fn initial_image(&self, connected: bool) -> Image<'static> {
        let v = self.settled_visual(connected);
        *self.current.lock() = v;
        render(v)
    }

    /// Puts the dot of the current state over a newly built tray.
    pub fn attach_dot(&self, status_item: &NSStatusItem, mtm: MainThreadMarker) {
        let v = *self.current.lock();
        status_dot::set(status_item, mtm, dot_geometry(), v.dot, v.dot_alpha);
    }

    pub fn set_connecting(&self, connecting: bool) {
        self.connecting.store(connecting, Ordering::SeqCst);
    }

    pub fn is_connecting(&self) -> bool {
        self.connecting.load(Ordering::SeqCst)
    }

    pub fn is_unhealthy(&self) -> bool {
        self.unhealthy.load(Ordering::SeqCst)
    }

    /// Returns whether the mark changed.
    pub fn set_unhealthy(&self, unhealthy: bool) -> bool {
        self.unhealthy.swap(unhealthy, Ordering::SeqCst) != unhealthy
    }

    /// Animates the tray icon towards the state implied by `connected` (or the pulsing "connecting" state).
    pub fn sync(&'static self, connected: bool) {
        let generation = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let connecting = self.is_connecting();
        dock_icon::set(if connected && !connecting {
            Some(!self.unhealthy.load(Ordering::SeqCst))
        } else {
            None
        });
        AsyncHandler::spawn(move || async move {
            let from = *self.current.lock();
            if connecting {
                if !self.fade(generation, from, self.connecting_visual(1.0)).await {
                    return;
                }
                self.pulse(generation).await;
            } else {
                self.fade(generation, from, self.settled_visual(connected)).await;
            }
        });
    }

    fn is_current(&self, generation: u64) -> bool {
        self.generation.load(Ordering::SeqCst) == generation && !handle::Handle::global().is_exiting()
    }

    fn show(&self, v: Visual) {
        *self.current.lock() = v;
        let icon = render(v);
        let app_handle = handle::Handle::app_handle();
        // A tray handle wraps a non-atomic `Rc`: cloning or dropping it off the main thread corrupts its count.
        let _ = app_handle.run_on_main_thread(move || {
            if let Some(tray) = app_handle.tray_by_id(TRAY_ID) {
                let _ = tray.set_icon_with_as_template(Some(icon), true);
                let _ = tray.with_inner_tray_icon(move |inner| {
                    if let (Some(status_item), Some(mtm)) = (inner.ns_status_item(), MainThreadMarker::new()) {
                        status_dot::set(&status_item, mtm, dot_geometry(), v.dot, v.dot_alpha);
                    }
                });
            }
        });
    }

    async fn fade(&self, generation: u64, from: Visual, to: Visual) -> bool {
        for step in 1..=FADE_FRAMES {
            if !self.is_current(generation) {
                return false;
            }
            let t = step as f32 / FADE_FRAMES as f32;
            self.show(from.lerp(to, t * t * (3.0 - 2.0 * t)));
            tokio::time::sleep(FRAME_INTERVAL).await;
        }
        true
    }

    async fn pulse(&self, generation: u64) {
        let mut step = 0u32;
        while self.is_current(generation) {
            let phase = (step % (PULSE_STEPS * 2)) as f32 / PULSE_STEPS as f32;
            let wave = if phase <= 1.0 { phase } else { 2.0 - phase };
            self.show(self.connecting_visual(0.35 + 0.65 * wave));
            step += 1;
            tokio::time::sleep(PULSE_INTERVAL).await;
        }
    }
}

//! The coloured status dot over the tray logo. The logo is a template image, which AppKit tints
//! live while the menu bar changes, even mid-swipe between Spaces; a template cannot carry colour,
//! so the dot is drawn by a view of its own on top of the status item button.

use std::cell::{Cell, RefCell};

use objc2::rc::Retained;
use objc2::{DefinedClass as _, MainThreadMarker, MainThreadOnly, define_class, msg_send};
use objc2_app_kit::{
    NSAppearanceCustomization as _, NSAppearanceNameAqua, NSAppearanceNameDarkAqua, NSAutoresizingMaskOptions,
    NSBezierPath, NSColor, NSStatusItem, NSView,
};
use objc2_foundation::{NSArray, NSPoint, NSRect, NSSize};

/// One status colour in two shades: next to the black logo of a light menu bar, the colours that
/// suit a dark one read too pale.
#[derive(Clone, Copy)]
pub struct DotColor {
    pub on_dark: [f32; 3],
    pub on_light: [f32; 3],
}

pub struct DotIvars {
    /// Centre and radius as fractions of the logo image: x of its width, y and radius of its height.
    geometry: Cell<(f64, f64, f64)>,
    color: Cell<DotColor>,
    alpha: Cell<f32>,
}

define_class!(
    #[unsafe(super(NSView))]
    #[thread_kind = MainThreadOnly]
    #[name = "OpennStatusDotView"]
    #[ivars = DotIvars]
    struct DotView;

    impl DotView {
        #[unsafe(method(isFlipped))]
        fn is_flipped(&self) -> bool {
            true
        }

        // Clicks belong to the button underneath.
        #[unsafe(method(hitTest:))]
        fn hit_test(&self, _point: NSPoint) -> *mut NSView {
            std::ptr::null_mut()
        }

        // Only redraws this view; repainting the logo image here once fed back into the menu bar's
        // appearance and looped.
        #[unsafe(method(viewDidChangeEffectiveAppearance))]
        fn view_did_change_effective_appearance(&self) {
            self.setNeedsDisplay(true);
        }

        #[unsafe(method(drawRect:))]
        fn draw_rect(&self, _dirty: NSRect) {
            let alpha = self.ivars().alpha.get();
            if alpha <= 0.0 {
                return;
            }
            let Some(button) = (unsafe { self.superview() }) else {
                return;
            };
            let Some(button) = button.downcast_ref::<objc2_app_kit::NSButton>() else {
                return;
            };
            let Some(cell) = button.cell() else {
                return;
            };
            // Where the button draws the logo, which moves when the speed title is shown.
            let image = self.convertRect_fromView(cell.imageRectForBounds(button.bounds()), Some(button));
            let (fx, fy, fr) = self.ivars().geometry.get();
            let radius = fr * image.size.height;
            let centre = NSPoint::new(
                image.origin.x + fx * image.size.width,
                image.origin.y + fy * image.size.height,
            );
            let color = self.ivars().color.get();
            let (aqua, dark) = unsafe { (NSAppearanceNameAqua, NSAppearanceNameDarkAqua) };
            let [r, g, b] = match self
                .effectiveAppearance()
                .bestMatchFromAppearancesWithNames(&NSArray::from_slice(&[aqua, dark]))
            {
                Some(name) if &*name == dark => color.on_dark,
                _ => color.on_light,
            };
            NSColor::colorWithSRGBRed_green_blue_alpha(
                f64::from(r) / 255.0,
                f64::from(g) / 255.0,
                f64::from(b) / 255.0,
                f64::from(alpha),
            )
            .setFill();
            NSBezierPath::bezierPathWithOvalInRect(NSRect::new(
                NSPoint::new(centre.x - radius, centre.y - radius),
                NSSize::new(radius * 2.0, radius * 2.0),
            ))
            .fill();
        }
    }
);

thread_local! {
    static DOT: RefCell<Option<Retained<DotView>>> = const { RefCell::new(None) };
}

/// Shows the dot in `color` at `alpha` over this status item, adding the view on first use or
/// after the tray was rebuilt.
pub fn set(status_item: &NSStatusItem, mtm: MainThreadMarker, geometry: (f64, f64, f64), color: DotColor, alpha: f32) {
    let Some(button) = status_item.button(mtm) else {
        return;
    };
    let button_view: &NSView = &button;
    DOT.with_borrow_mut(|dot| {
        let attached = dot
            .as_ref()
            .and_then(|view| unsafe { view.superview() })
            .is_some_and(|parent| std::ptr::eq(&*parent, button_view));
        if !attached {
            if let Some(old) = dot.take() {
                old.removeFromSuperview();
            }
            let view = DotView::alloc(mtm).set_ivars(DotIvars {
                geometry: Cell::new(geometry),
                color: Cell::new(color),
                alpha: Cell::new(alpha),
            });
            let view: Retained<DotView> = unsafe { msg_send![super(view), initWithFrame: button.bounds()] };
            view.setAutoresizingMask(
                NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
            );
            button.addSubview(&view);
            *dot = Some(view);
        }
        if let Some(view) = dot.as_ref() {
            let ivars = view.ivars();
            ivars.geometry.set(geometry);
            ivars.color.set(color);
            ivars.alpha.set(alpha);
            view.setNeedsDisplay(true);
        }
    });
}

/// Hides the dot, for a custom tray icon.
pub fn hide() {
    DOT.with_borrow(|dot| {
        if let Some(view) = dot.as_ref() {
            view.ivars().alpha.set(0.0);
            view.setNeedsDisplay(true);
        }
    });
}

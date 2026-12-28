//! Lightweight, click-through, owned cursor. No system mouse movement or global injection.
use super::WindowTarget;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use windows::{
    core::w,
    Win32::{
        Foundation::{COLORREF, HWND, POINT, SIZE},
        Graphics::Gdi::*,
        UI::{HiDpi::*, WindowsAndMessaging::*},
    },
};

static GENERATION: AtomicU64 = AtomicU64::new(0);
const CURSOR: &[u8] = include_bytes!("../../../design/novo-pointer.png");

pub(super) fn hide() {
    GENERATION.fetch_add(1, Ordering::Relaxed);
}

pub(super) fn show(target: WindowTarget, x: i32, y: i32) -> bool {
    let generation = GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
    let (sender, receiver) = std::sync::mpsc::channel();
    let started = std::thread::Builder::new()
        .name("novo-pointer".into())
        .spawn(move || {
            // A dedicated thread owns the entire lifetime of the native window and GDI objects.
            unsafe {
                SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
                let root = HWND(target.handle as *mut _);
                let point = POINT { x, y };
                let visible = || {
                    let hit = WindowFromPoint(point);
                    let mut pid = 0;
                    !hit.0.is_null()
                        && GetAncestor(hit, GA_ROOT) == root
                        && GetWindowThreadProcessId(hit, Some(&mut pid)) != 0
                        && pid == target.pid
                };
                if !visible() || !crate::voice::session_unlocked() {
                    return;
                }
                let zoom = (GetDpiForWindow(root) as f64 / 96.).clamp(1., 2.);
                let Some(surface) = Surface::create(zoom) else {
                    return;
                };
                let start = Instant::now();
                let mut first = true;
                let mut msg = MSG::default();
                while generation == GENERATION.load(Ordering::Relaxed)
                    && start.elapsed() < Duration::from_millis(1850)
                {
                    while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                        if msg.message == WM_QUIT {
                            return;
                        }
                        let _ = TranslateMessage(&msg);
                        DispatchMessageW(&msg);
                    }
                    if !visible() {
                        break;
                    }
                    let ms = start.elapsed().as_millis() as f64;
                    let offset = (((1. - ms / 180.).max(0.)).powi(3) * 14. * zoom).round() as i32;
                    let alpha = (((1850. - ms) / 230.).clamp(0., 1.) * 255.) as u8;
                    let origin = POINT {
                        x: x - (6. * zoom).round() as i32 + offset,
                        y: y - (6. * zoom).round() as i32 + offset,
                    };
                    let blend = BLENDFUNCTION {
                        BlendOp: AC_SRC_OVER as u8,
                        BlendFlags: 0,
                        SourceConstantAlpha: alpha,
                        AlphaFormat: AC_SRC_ALPHA as u8,
                    };
                    if UpdateLayeredWindow(
                        surface.window,
                        None,
                        Some(&origin),
                        Some(&surface.size),
                        Some(surface.dc),
                        Some(&POINT::default()),
                        COLORREF(0),
                        Some(&blend),
                        ULW_ALPHA,
                    )
                    .is_err()
                    {
                        break;
                    }
                    if first {
                        if SetWindowPos(
                            surface.window,
                            Some(HWND_TOPMOST),
                            origin.x,
                            origin.y,
                            surface.size.cx,
                            surface.size.cy,
                            SWP_SHOWWINDOW | SWP_NOACTIVATE,
                        )
                        .is_err()
                        {
                            return;
                        }
                        first = false;
                        if sender.send(true).is_err() {
                            return;
                        }
                    }
                    std::thread::sleep(Duration::from_millis(if (190.0..1600.0).contains(&ms) {
                        60
                    } else {
                        16
                    }));
                }
            }
        });
    started.is_ok()
        && receiver
            .recv_timeout(Duration::from_millis(300))
            .unwrap_or(false)
}

#[derive(Default)]
struct Surface {
    window: HWND,
    dc: HDC,
    bitmap: HBITMAP,
    previous: HGDIOBJ,
    size: SIZE,
}
impl Drop for Surface {
    fn drop(&mut self) {
        unsafe {
            if !self.window.0.is_null() {
                let _ = DestroyWindow(self.window);
            }
            if !self.previous.0.is_null() {
                SelectObject(self.dc, self.previous);
            }
            if !self.bitmap.0.is_null() {
                let _ = DeleteObject(self.bitmap.into());
            }
            if !self.dc.0.is_null() {
                let _ = DeleteDC(self.dc);
            }
        }
    }
}
impl Surface {
    unsafe fn create(zoom: f64) -> Option<Self> {
        let mut source = png::Decoder::new(CURSOR).read_info().ok()?;
        let mut pixels = vec![0; source.output_buffer_size()];
        let frame = source.next_frame(&mut pixels).ok()?;
        if (frame.width, frame.height, frame.color_type, frame.bit_depth)
            != (168, 108, png::ColorType::Rgba, png::BitDepth::Eight)
        {
            return None;
        }
        let size = SIZE {
            cx: (84. * zoom).round() as i32,
            cy: (54. * zoom).round() as i32,
        };
        let mut s = Self {
            size,
            ..Default::default()
        };
        s.window = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            w!("STATIC"),
            w!("Novo"),
            WS_POPUP,
            0,
            0,
            size.cx,
            size.cy,
            None,
            None,
            None,
            None,
        )
        .ok()?;
        s.dc = CreateCompatibleDC(None);
        if s.dc.0.is_null() {
            return None;
        }
        let header = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: size.cx,
            biHeight: -size.cy,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        };
        let info = BITMAPINFO {
            bmiHeader: header,
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        s.bitmap = CreateDIBSection(Some(s.dc), &info, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        if bits.is_null() {
            return None;
        }
        s.previous = SelectObject(s.dc, s.bitmap.into());
        if s.previous.0.is_null() {
            return None;
        }
        let output =
            std::slice::from_raw_parts_mut(bits.cast::<u8>(), (size.cx * size.cy * 4) as usize);
        for (i, out) in output.chunks_exact_mut(4).enumerate() {
            let x = (i % size.cx as usize) * 168 / size.cx as usize;
            let y = (i / size.cx as usize) * 108 / size.cy as usize;
            let offset = (y * 168 + x) * 4;
            let alpha = pixels[offset + 3];
            let premul = |channel: u8| ((u16::from(channel) * u16::from(alpha) + 127) / 255) as u8;
            out.copy_from_slice(&[
                premul(pixels[offset + 2]),
                premul(pixels[offset + 1]),
                premul(pixels[offset]),
                alpha,
            ]);
        }
        Some(s)
    }
}

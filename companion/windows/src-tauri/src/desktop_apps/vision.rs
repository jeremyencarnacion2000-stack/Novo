//! Window-only still capture, adapted from Freefall's MIT WGC/D3D11 backend
//! (5eacc6ac6225f3ae2a6d122ddeb70dbf8dff1f9d; see THIRD-PARTY-LICENSE.txt).
//! No monitor fallback, persistence, streaming, or network transfer.
use super::{novo_account, WindowTarget};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowImage {
    pub(super) data_url: String,
    pub(super) id: String,
    width: u32,
    height: u32,
    #[serde(skip)]
    bounds: Option<[i32; 4]>,
    can_click: bool,
}
fn unavailable() -> novo_account::SafeError {
    novo_account::SafeError::new("unavailable")
}
// Bounded nearest-neighbour readback with opaque RGB pixels. Retain no
// full-resolution CPU copy. Do not fabricate an image on failure.
fn preview(
    w: u32,
    h: u32,
    pitch: usize,
    bytes: &[u8],
) -> Result<WindowImage, novo_account::SafeError> {
    if w == 0
        || h == 0
        || w > 8192
        || h > 8192
        || pitch < w as usize * 4
        || pitch
            .checked_mul(h as usize - 1)
            .and_then(|n| n.checked_add(w as usize * 4))
            .is_none_or(|n| n > bytes.len())
    {
        return Err(unavailable());
    }
    let scale = w.max(h).max(640);
    let width = (w * 640 / scale).max(1);
    let height = (h * 640 / scale).max(1);
    let mut rgb = vec![0u8; (width * height * 3) as usize];
    let mut any_visible = false;
    for y in 0..height {
        for x in 0..width {
            let src = (y * h / height) as usize * pitch + (x * w / width * 4) as usize;
            let dst = ((y * width + x) * 3) as usize;
            rgb[dst..dst + 3].copy_from_slice(&[bytes[src + 2], bytes[src + 1], bytes[src]]);
            any_visible |= bytes[src..src + 3].iter().any(|&v| v != 0);
        }
    }
    // A protected/blank capture is not a usable observation.
    if !any_visible {
        return Err(unavailable());
    }
    let mut png = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png, width, height);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|_| unavailable())?;
        writer.write_image_data(&rgb).map_err(|_| unavailable())?;
    }
    Ok(WindowImage {
        data_url: format!("data:image/png;base64,{}", STANDARD.encode(png)),
        id: String::new(),
        width,
        height,
        bounds: None,
        can_click: false,
    })
}

#[cfg(windows)]
pub async fn capture(
    target: WindowTarget,
    ticket: &novo_account::StreamTicket,
) -> Result<WindowImage, novo_account::SafeError> {
    let cancelled = ticket.cancelled.clone();
    tokio::task::spawn_blocking(move || {
        if *cancelled.borrow() {
            return Err(unavailable());
        }
        capture_native(target, &cancelled).map_err(|_| unavailable())
    })
    .await
    .map_err(|_| unavailable())?
}

#[cfg(windows)]
fn capture_native(
    target: WindowTarget,
    cancelled: &tokio::sync::watch::Receiver<bool>,
) -> Result<WindowImage, Box<dyn std::error::Error>> {
    use std::time::{Duration, Instant};
    use windows::{
        core::Interface,
        Graphics::{
            Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession},
            DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
        },
        Win32::{
            Foundation::{HMODULE, HWND},
            Graphics::{Direct3D::D3D_DRIVER_TYPE_HARDWARE, Direct3D11::*, Dxgi::IDXGIDevice},
            System::WinRT::{
                Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
                Graphics::Capture::IGraphicsCaptureItemInterop,
                RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED,
            },
            UI::WindowsAndMessaging::IsIconic,
        },
    };
    unsafe {
        RoInitialize(RO_INIT_MULTITHREADED)?;
    }
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe {
                RoUninitialize();
            }
        }
    }
    let _apartment = Apartment;
    let hwnd = HWND(target.handle as *mut _);
    if !GraphicsCaptureSession::IsSupported()? || unsafe { IsIconic(hwnd).as_bool() } {
        return Err("capture unsupported or minimized".into());
    }
    let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
    let item: GraphicsCaptureItem = unsafe { interop.CreateForWindow(hwnd)? };
    let size = item.Size()?;
    let before = window_bounds(target);
    if size.Width <= 0 || size.Height <= 0 || size.Width > 8192 || size.Height > 8192 {
        return Err("invalid size".into());
    }
    let mut device: Option<ID3D11Device> = None;
    let mut context: Option<ID3D11DeviceContext> = None;
    unsafe {
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )?;
    }
    let device = device.ok_or("missing device")?;
    let context = context.ok_or("missing context")?;
    let guard: ID3D11Multithread = context.cast()?;
    unsafe {
        let _ = guard.SetMultithreadProtected(true);
    }
    let dxgi: IDXGIDevice = device.cast()?;
    let winrt: IDirect3DDevice = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi)? }.cast()?;
    let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
        &winrt,
        DirectXPixelFormat::B8G8R8A8UIntNormalized,
        1,
        size,
    )?;
    struct CapturePool(Direct3D11CaptureFramePool);
    impl Drop for CapturePool {
        fn drop(&mut self) {
            let _ = self.0.Close();
        }
    }
    let pool = CapturePool(pool);
    let session = pool.0.CreateCaptureSession(&item)?;
    struct Session(GraphicsCaptureSession);
    impl Drop for Session {
        fn drop(&mut self) {
            let _ = self.0.Close();
        }
    }
    let session = Session(session);
    let _ = session.0.SetIsCursorCaptureEnabled(false);
    session.0.StartCapture()?;
    let deadline = Instant::now() + Duration::from_secs(2);
    let frame = loop {
        if *cancelled.borrow() || Instant::now() >= deadline {
            return Err("capture stopped".into());
        }
        if let Ok(f) = pool.0.TryGetNextFrame() {
            break f;
        }
        std::thread::sleep(Duration::from_millis(15));
    };
    let result: Result<WindowImage, Box<dyn std::error::Error>> = (|| {
        let content = frame.ContentSize()?;
        if content.Width != size.Width || content.Height != size.Height {
            return Err("window resized".into());
        }
        let access: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
        let texture: ID3D11Texture2D = unsafe { access.GetInterface()? };
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            texture.GetDesc(&mut desc);
            if desc.Width != size.Width as u32 || desc.Height != size.Height as u32 {
                return Err("invalid texture".into());
            }
            desc.Usage = D3D11_USAGE_STAGING;
            desc.BindFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
            desc.MiscFlags = 0;
            let mut staging: Option<ID3D11Texture2D> = None;
            device.CreateTexture2D(&desc, None, Some(&mut staging))?;
            let staging = staging.ok_or("missing texture")?;
            context.CopyResource(&staging, &texture);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            let pitch = mapped.RowPitch as usize;
            let row = desc.Width as usize * 4;
            let image =
                if mapped.pData.is_null() || pitch < row || pitch > 131072 || *cancelled.borrow() {
                    Err(unavailable())
                } else {
                    let len = pitch * (desc.Height as usize - 1) + row;
                    preview(
                        desc.Width,
                        desc.Height,
                        pitch,
                        std::slice::from_raw_parts(mapped.pData.cast::<u8>(), len),
                    )
                };
            context.Unmap(&staging, 0);
            image.map_err(|_| "unavailable image".into())
        }
    })();
    let _ = frame.Close();
    let mut image: WindowImage = result?;
    if let Some(bounds) = before.filter(|b| {
        Some(*b) == window_bounds(target) && b[2] - b[0] == size.Width && b[3] - b[1] == size.Height
    }) {
        image.bounds = Some(bounds);
        image.can_click = true;
    }
    Ok(image)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_png_and_stride() {
        let img = preview(2, 1, 12, &[1, 2, 3, 4, 5, 6, 7, 8]).unwrap();
        let raw = STANDARD
            .decode(img.data_url.split_once(',').unwrap().1)
            .unwrap();
        let decoder = png::Decoder::new(std::io::Cursor::new(raw));
        let mut reader = decoder.read_info().unwrap();
        let mut output = vec![0; reader.output_buffer_size()];
        let info = reader.next_frame(&mut output).unwrap();
        assert_eq!(&output[..info.buffer_size()], &[3, 2, 1, 7, 6, 5]);
        assert!(preview(2, 2, 8, &[0; 12]).is_err());
        assert!(preview(1, 1, 4, &[0; 4]).is_err());
        let img = preview(1280, 720, 5120, &vec![255; 1280 * 720 * 4]).unwrap();
        assert_eq!((img.width, img.height), (640, 360));
    }
}

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
#[derive(Clone)]
pub(super) struct CaptureGrant {
    pub(super) image: WindowImage,
    pub(super) target: WindowTarget,
    pub(super) app_id: String,
    pub(super) epoch: u64,
    issued: Instant,
}
#[derive(Default)]
pub struct CaptureRegistry(Arc<Mutex<Option<CaptureGrant>>>);
impl CaptureRegistry {
    pub(super) fn clear(&self) {
        *self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = None;
    }
    pub(super) fn replace(
        &self,
        mut image: WindowImage,
        target: WindowTarget,
        app_id: String,
        epoch: u64,
    ) -> WindowImage {
        image.id = uuid::Uuid::new_v4().to_string();
        *self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(CaptureGrant {
            image: image.clone(),
            target,
            app_id,
            epoch,
            issued: Instant::now(),
        });
        let held = self.0.clone();
        let id = image.id.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let mut grant = held
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if grant.as_ref().is_some_and(|g| g.image.id == id) {
                *grant = None;
            }
        });
        image
    }
    // Pointing is visual only. A click, wheel event or cloud analysis still
    // consumes the original grant and can never extend the expiry.
    pub(super) fn preview_point(
        &self,
        id: &str,
        epoch: u64,
    ) -> Result<CaptureGrant, novo_account::SafeError> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_ref()
            .filter(|g| {
                g.image.id == id
                    && g.epoch == epoch
                    && g.issued.elapsed() <= Duration::from_secs(60)
            })
            .cloned()
            .ok_or_else(unavailable)
    }
    pub(super) fn take(
        &self,
        id: &str,
        epoch: u64,
    ) -> Result<CaptureGrant, novo_account::SafeError> {
        let grant = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
            .ok_or_else(unavailable)?;
        if grant.image.id != id
            || grant.epoch != epoch
            || grant.issued.elapsed() > Duration::from_secs(60)
        {
            return Err(novo_account::SafeError::new("request_expired"));
        }
        Ok(grant)
    }
}

#[cfg(windows)]
fn window_bounds(target: WindowTarget) -> Option<[i32; 4]> {
    use windows::Win32::{
        Foundation::{HWND, RECT},
        Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS},
    };
    let mut rect = RECT::default();
    unsafe {
        DwmGetWindowAttribute(
            HWND(target.handle as *mut _),
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&mut rect as *mut RECT).cast(),
            std::mem::size_of::<RECT>() as u32,
        )
        .ok()?;
    }
    if rect.right <= rect.left || rect.bottom <= rect.top {
        return None;
    }
    Some([rect.left, rect.top, rect.right, rect.bottom])
}
fn screen_point(bounds: [i32; 4], width: u32, height: u32, x: u32, y: u32) -> Option<(i32, i32)> {
    if width == 0
        || height == 0
        || x >= width
        || y >= height
        || bounds[2] <= bounds[0]
        || bounds[3] <= bounds[1]
    {
        return None;
    }
    let px = i64::from(bounds[0])
        + (i64::from(x) * 2 + 1) * (i64::from(bounds[2]) - i64::from(bounds[0]))
            / (i64::from(width) * 2);
    let py = i64::from(bounds[1])
        + (i64::from(y) * 2 + 1) * (i64::from(bounds[3]) - i64::from(bounds[1]))
            / (i64::from(height) * 2);
    Some((i32::try_from(px).ok()?, i32::try_from(py).ok()?))
}

#[cfg(windows)]
pub(super) fn click_snapshot(
    grant: &CaptureGrant,
    fresh: &WindowImage,
    x: u32,
    y: u32,
    operation: super::PointerAction,
) -> Result<(), novo_account::SafeError> {
    use windows::Win32::{
        Foundation::{HWND, LPARAM, POINT, RECT, WPARAM},
        Graphics::Gdi::{ClientToScreen, ScreenToClient},
        UI::{
            HiDpi::{
                AreDpiAwarenessContextsEqual, GetWindowDpiAwarenessContext,
                SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
            },
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, IsWindowEnabled, VK_CONTROL, VK_LBUTTON, VK_LWIN, VK_MBUTTON,
                VK_MENU, VK_RBUTTON, VK_RWIN, VK_SHIFT,
            },
            WindowsAndMessaging::{
                GetAncestor, GetClientRect, GetWindowThreadProcessId, PostMessageW,
                WindowFromPoint, GA_ROOT, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEWHEEL,
            },
        },
    };
    let original = &grant.image;
    let bounds = original
        .bounds
        .filter(|b| Some(*b) == fresh.bounds && Some(*b) == window_bounds(grant.target))
        .ok_or_else(unavailable)?;
    if !original.can_click
        || !fresh.can_click
        || original.data_url != fresh.data_url
        || original.width != fresh.width
        || original.height != fresh.height
    {
        return Err(unavailable());
    }
    let (x, y) =
        screen_point(bounds, original.width, original.height, x, y).ok_or_else(unavailable)?;
    unsafe {
        let old = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        if old.0.is_null() {
            return Err(unavailable());
        }
        struct Dpi(windows::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT);
        impl Drop for Dpi {
            fn drop(&mut self) {
                unsafe {
                    SetThreadDpiAwarenessContext(self.0);
                }
            }
        }
        let _dpi = Dpi(old);
        let root = HWND(grant.target.handle as *mut _);
        let point = POINT { x, y };
        let hit = WindowFromPoint(point);
        let mut pid = 0u32;
        // The snapshot must point to a visible client area in exactly the
        // authorized process, not another window, popup or nonclient chrome.
        if hit.0.is_null()
            || GetAncestor(hit, GA_ROOT) != root
            || GetWindowThreadProcessId(hit, Some(&mut pid)) == 0
            || pid != grant.target.pid
            || !IsWindowEnabled(hit).as_bool()
            || !AreDpiAwarenessContextsEqual(
                GetWindowDpiAwarenessContext(hit),
                DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
            )
            .as_bool()
        {
            return Err(unavailable());
        }
        let mut client = point;
        let mut rect = RECT::default();
        if !ScreenToClient(hit, &mut client).as_bool() {
            return Err(unavailable());
        }
        GetClientRect(hit, &mut rect).map_err(|_| unavailable())?;
        if client.x < rect.left
            || client.y < rect.top
            || client.x >= rect.right
            || client.y >= rect.bottom
            || client.x < 0
            || client.y < 0
            || client.x > 32767
            || client.y > 32767
        {
            return Err(unavailable());
        }
        let mut check = client;
        if !ClientToScreen(hit, &mut check).as_bool()
            || check.x != point.x
            || check.y != point.y
            || WindowFromPoint(point) != hit
            || window_bounds(grant.target) != Some(bounds)
        {
            return Err(unavailable());
        }
        use super::PointerAction::*;
        let input_busy = || {
            [
                VK_LBUTTON, VK_RBUTTON, VK_MBUTTON, VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN,
            ]
            .iter()
            .any(|key| GetAsyncKeyState(key.0 as i32) < 0)
        };
        if input_busy() || !crate::voice::session_unlocked() {
            return Err(unavailable());
        }
        let wheel = match operation {
            ScrollUp | ScrollDown => {
                Some(wheel_message(x, y, operation == ScrollUp).ok_or_else(unavailable)?)
            }
            _ => None,
        };
        if operation == Move {
            return if super::pointer::show(grant.target, x, y) {
                Ok(())
            } else {
                Err(unavailable())
            };
        }
        if input_busy()
            || WindowFromPoint(point) != hit
            || GetAncestor(hit, GA_ROOT) != root
            || GetWindowThreadProcessId(hit, Some(&mut pid)) == 0
            || pid != grant.target.pid
            || !IsWindowEnabled(hit).as_bool()
            || window_bounds(grant.target) != Some(bounds)
        {
            return Err(unavailable());
        }
        // Direct the event to the verified child, never inject an unbound global click.
        if let Some((delta, position)) = wheel {
            PostMessageW(Some(hit), WM_MOUSEWHEEL, WPARAM(delta), LPARAM(position))
                .map_err(|_| unavailable())?;
        } else if operation == Click {
            let lp = LPARAM((client.x as u32 | ((client.y as u32) << 16)) as isize);
            PostMessageW(Some(hit), WM_LBUTTONDOWN, WPARAM(1), lp).map_err(|_| unavailable())?;
            PostMessageW(Some(hit), WM_LBUTTONUP, WPARAM(0), lp).map_err(|_| unavailable())?;
        }
        // The click has already been submitted. A missing visual cue must
        // never lead to a retry or a duplicate operation.
        let _ = super::pointer::show(grant.target, x, y);
    }
    Ok(())
}

#[cfg(test)]
#[test]
fn map_preview_only_inside_captured_rect() {
    assert_eq!(
        screen_point([-100, 20, 1180, 740], 640, 360, 0, 0),
        Some((-99, 21))
    );
    assert_eq!(
        screen_point([-100, 20, 1180, 740], 640, 360, 639, 359),
        Some((1179, 739))
    );
    assert!(screen_point([0, 0, 100, 100], 50, 50, 50, 0).is_none());
}

// WM_MOUSEWHEEL takes signed screen coordinates, including monitors left of the primary.
fn wheel_message(x: i32, y: i32, up: bool) -> Option<(usize, isize)> {
    let (x, y) = (i16::try_from(x).ok()?, i16::try_from(y).ok()?);
    let delta: i16 = if up { 120 } else { -120 };
    Some((
        (delta as u16 as usize) << 16,
        (x as u16 as isize) | ((y as u16 as isize) << 16),
    ))
}

#[test]
fn wheel_direction_and_signed_screen_position() {
    assert_eq!(
        wheel_message(-2, -3, true),
        Some((120 << 16, 0xfffdfffeu32 as isize))
    );
    assert_eq!(wheel_message(1, 2, false), Some((0xff88_0000, 0x0002_0001)));
    assert_eq!(wheel_message(32768, 0, true), None);
    assert_eq!(wheel_message(0, -32769, false), None);
}

#[test]
fn pointing_preserves_one_consumable_action_with_original_epoch_and_expiry() {
    let registry = CaptureRegistry::default();
    let mut image = preview(1, 1, 4, &[4, 3, 2, 255]).unwrap();
    image.id = "one".into();
    let grant = CaptureGrant {
        image,
        target: WindowTarget {
            handle: 1,
            pid: 1,
            started: Some(1),
        },
        app_id: "editor".into(),
        epoch: 7,
        issued: Instant::now(),
    };
    let mut expired = grant.clone();
    expired.issued -= Duration::from_secs(61);
    *registry.0.lock().unwrap() = Some(expired);
    assert!(registry.preview_point("one", 7).is_err());
    *registry.0.lock().unwrap() = Some(grant);
    assert!(registry.preview_point("other", 7).is_err());
    assert!(registry.preview_point("one", 8).is_err());
    assert!(registry.preview_point("one", 7).is_ok());
    assert!(registry.take("one", 7).is_ok());
    assert!(registry.preview_point("one", 7).is_err());
    assert!(registry.take("one", 7).is_err());
}

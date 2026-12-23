//! Narrow adaptation of Freefall 5eacc6ac6225f3ae2a6d122ddeb70dbf8dff1f9d.
//! clients/core/src/privacy.rs and clients/windows/src/win/probe.rs.
//! Copyright (c) 2026 Freefall contributors. MIT, see THIRD-PARTY-LICENSE.txt.
//! No pixels, keyboard hooks, sockets or other process data leave this module.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WindowTarget {
    pub handle: isize,
    pub pid: u32,
    pub started: Option<u64>,
}

impl WindowTarget {
    pub fn matches(&self, current: Self) -> bool {
        self.handle != 0
            && self.pid != 0
            && self.started.is_some_and(|t| t != 0)
            && *self == current
    }
}

#[cfg(windows)]
pub fn created(process: windows::Win32::Foundation::HANDLE) -> Option<u64> {
    use windows::Win32::{Foundation::FILETIME, System::Threading::GetProcessTimes};
    let (mut start, mut end, mut kernel, mut user) = (
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
    );
    // The caller owns the same open query handle used to resolve the executable.
    unsafe { GetProcessTimes(process, &mut start, &mut end, &mut kernel, &mut user) }.ok()?;
    let ticks = ((start.dwHighDateTime as u64) << 32) | start.dwLowDateTime as u64;
    (ticks != 0).then_some(ticks)
}

/// Password managers and the system's password windows, by process name
/// (the file name of the executable, case and punctuation ignored).
pub const PASSWORD_MANAGER_APPS: &[&str] = &[
    "1password",
    "bitwarden",
    "keepassxc",
    "keepass",
    "dashlane",
    "lastpass",
    "protonpass",
    // Windows: the credential prompt (Windows Security).
    "credentialuibroker",
    // Linux: GNOME Passwords and Keys, its prompt, KDE Wallet Manager.
    "seahorse",
    "gcrprompter",
    "kwalletmanager",
];

/// System password windows owned by a general process, by the exact window
/// title (case and punctuation ignored), and only for these owners: Explorer
/// shows Credential Manager, GNOME's Seahorse "Passwords and Keys", KDE's
/// wallet daemon "KDE Wallet". A browser page with the same words in its
/// title is not one.
pub const PASSWORD_MANAGER_TITLES: &[(&str, &str)] = &[
    ("explorer", "credentialmanager"),
    ("explorer", "administradordecredenciales"),
    ("seahorse", "passwordsandkeys"),
    ("kwalletd", "kdewallet"),
];

fn squash(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Whether a window belongs to a password manager: `exe` is the owner's
/// executable path or name, `title` the window's title.
pub fn is_password_manager(exe: &str, title: &str) -> bool {
    let file = exe.rsplit(['/', '\\']).next().unwrap_or(exe);
    let lower = file.to_ascii_lowercase();
    let stem = lower.strip_suffix(".exe").unwrap_or(file);
    let app = squash(stem);
    if !app.is_empty() && PASSWORD_MANAGER_APPS.iter().any(|m| app.starts_with(m)) {
        return true;
    }
    let title = squash(title);
    PASSWORD_MANAGER_TITLES
        .iter()
        .any(|(owner, t)| app.starts_with(owner) && title == *t)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_same_window_and_process_incarnation_can_act() {
        let original = WindowTarget {
            handle: 14,
            pid: 3,
            started: Some(71),
        };
        assert!(original.matches(original));
        for replacement in [
            WindowTarget {
                handle: 15,
                ..original
            },
            WindowTarget { pid: 4, ..original },
            WindowTarget {
                started: Some(73),
                ..original
            },
            WindowTarget {
                started: None,
                ..original
            },
        ] {
            assert!(!original.matches(replacement));
        }
        let unknown = WindowTarget {
            started: None,
            ..original
        };
        assert!(!unknown.matches(unknown));
    }

    #[test]
    fn vault_titles_are_never_offered_as_window_names() {
        assert!(is_password_manager(r"C:\Apps\KeePassXC.Exe", "private"));
        assert!(is_password_manager("1Password.exe", "private"));
        assert!(is_password_manager(
            "Explorer.exe",
            "Administrador de credenciales"
        ));
        assert!(is_password_manager("explorer.exe", "Credential Manager"));
        assert!(!is_password_manager("notepad.exe", "Credential Manager"));
    }
}

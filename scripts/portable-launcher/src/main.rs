#![cfg_attr(not(test), windows_subsystem = "windows")]
use sha2::{Digest, Sha256};
use std::{env, fs, io::{self, Read, Seek, SeekFrom, Write}, path::{Component, Path, PathBuf}, process::Command};
use std::os::windows::process::CommandExt;

const MAGIC: &[u8] = b"ORBCUSTOMZIPv1!!";
fn invalid(message: &str) -> io::Error { io::Error::new(io::ErrorKind::InvalidData, message) }
fn wide(value: &str) -> Vec<u16> { value.encode_utf16().chain(Some(0)).collect() }
#[link(name="kernel32")]
extern "system" {
    fn CreateMutexW(attributes: *const u8, owner: i32, name: *const u16) -> *mut u8;
    fn WaitForSingleObject(handle: *mut u8, milliseconds: u32) -> u32;
    fn ReleaseMutex(handle: *mut u8) -> i32;
    fn CloseHandle(handle: *mut u8) -> i32;
}
#[link(name="user32")]
extern "system" { fn MessageBoxW(window: *mut u8, text: *const u16, caption: *const u16, kind: u32) -> i32; }
struct Mutex(*mut u8);
impl Mutex {
    fn acquire(key: &str) -> io::Result<Self> {
        let name = wide(&format!("Local\\OrbFarmerCustom-{key}"));
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
        if handle.is_null() { return Err(io::Error::last_os_error()); }
        match unsafe { WaitForSingleObject(handle, 120_000) } {
            0 | 0x80 => Ok(Self(handle)),
            _ => { unsafe { CloseHandle(handle); } Err(invalid("Başka bir açılış hazırlanıyor. Biraz sonra tekrar deneyin.")) }
        }
    }
}
impl Drop for Mutex { fn drop(&mut self) { unsafe { ReleaseMutex(self.0); CloseHandle(self.0); } } }

fn bundle(file: &mut fs::File) -> io::Result<(Vec<u8>, String)> {
    let size = file.metadata()?.len();
    if size < 56 { return Err(invalid("EXE paketi eksik.")); }
    file.seek(SeekFrom::End(-56))?;
    let mut footer = [0u8; 56]; file.read_exact(&mut footer)?;
    if &footer[40..] != MAGIC { return Err(invalid("EXE paket sonu bulunamadı.")); }
    let length = u64::from_le_bytes(footer[..8].try_into().unwrap());
    if length == 0 || length > size.saturating_sub(1080) { return Err(invalid("EXE paket boyutu geçersiz.")); }
    file.seek(SeekFrom::Start(size - 56 - length))?;
    let mut bytes = vec![0u8; usize::try_from(length).map_err(|_| invalid("Paket çok büyük."))?];
    file.read_exact(&mut bytes)?;
    let hash = Sha256::digest(&bytes);
    if hash.as_slice() != &footer[8..40] { return Err(invalid("EXE paketi bozulmuş. Dosyayı yeniden kopyalayın.")); }
    Ok((bytes, hash.iter().map(|b| format!("{b:02x}")).collect()))
}
fn entry_path(name: &str) -> io::Result<PathBuf> {
    let normalized = name.replace('\\', "/");
    if normalized.contains(':') || normalized.starts_with('/') || normalized.split('/').any(|s| s == "..") {
        return Err(invalid("Geçersiz arşiv yolu."));
    }
    let path = PathBuf::from(normalized);
    if path.as_os_str().is_empty() || path.components().any(|c| !matches!(c, Component::Normal(_) | Component::CurDir)) {
        return Err(invalid("Geçersiz arşiv yolu."));
    }
    Ok(path)
}
fn extract(bytes: &[u8], scratch: &Path) -> io::Result<()> {
    let mut zip = zip::ZipArchive::new(io::Cursor::new(bytes)).map_err(|e| invalid(&e.to_string()))?;
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| invalid(&e.to_string()))?;
        if entry.unix_mode().is_some_and(|mode| mode & 0o170000 == 0o120000) { return Err(invalid("Arşiv bağlantı içeriyor.")); }
        total = total.checked_add(entry.size()).ok_or_else(|| invalid("Arşiv çok büyük."))?;
        if total > 4 * 1024 * 1024 * 1024 { return Err(invalid("Arşiv çok büyük.")); }
        let target = scratch.join(entry_path(entry.name())?);
        if entry.is_dir() { fs::create_dir_all(&target)?; continue; }
        fs::create_dir_all(target.parent().ok_or_else(|| invalid("Arşiv yolu eksik."))?)?;
        let mut output = fs::OpenOptions::new().write(true).create_new(true).open(target)?;
        io::copy(&mut entry, &mut output)?; output.flush()?;
    }
    if !scratch.join("Orb Farmer.exe").is_file() || !scratch.join("resources/app.asar").is_file() { return Err(invalid("Uygulama dosyaları eksik.")); }
    Ok(())
}
fn launch() -> io::Result<()> {
    let (bytes, key) = bundle(&mut fs::File::open(env::current_exe()?)?)?;
    // Read-only verification for release tooling; never starts an account or writes cache.
    if env::args_os().nth(1).is_some_and(|arg| arg == "--verify-bundle") {
        println!("OK SHA256={key}"); return Ok(());
    }
    let local = env::var_os("LOCALAPPDATA").ok_or_else(|| invalid("LOCALAPPDATA bulunamadı."))?;
    let parent = PathBuf::from(local).join("OrbFarmerCustom/runtime");
    fs::create_dir_all(&parent)?;
    let runtime = parent.join(&key[..24]);
    let _lock = Mutex::acquire(&key[..24])?;
    let ready = fs::read_to_string(runtime.join(".ready")).is_ok_and(|value| value == key)
        && runtime.join("Orb Farmer.exe").is_file() && runtime.join("resources/app.asar").is_file();
    if !ready {
        if runtime.exists() { return Err(invalid(&format!("Önbellek eksik. Uygulamayı kapatıp bu klasörü kaldırın: {}", runtime.display()))); }
        let scratch = parent.join(format!("{}.tmp-{}", &key[..24], std::process::id()));
        fs::create_dir(&scratch)?;
        let result = (|| { extract(&bytes, &scratch)?; fs::write(scratch.join(".ready"), &key)?; fs::rename(&scratch, &runtime) })();
        // Only this launch's freshly created, direct-child scratch directory is removed.
        if result.is_err() && scratch.parent() == Some(parent.as_path()) { let _ = fs::remove_dir_all(&scratch); }
        result?;
    }
    drop(bytes);
    Command::new(runtime.join("Orb Farmer.exe")).current_dir(&runtime)
        .env_remove("ELECTRON_RUN_AS_NODE").creation_flags(0x08000000).spawn()?;
    Ok(())
}
fn main() { if let Err(error) = launch() { unsafe { MessageBoxW(std::ptr::null_mut(), wide(&error.to_string()).as_ptr(), wide("Orb Farmer").as_ptr(), 0x10); } std::process::exit(1); } }

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn archive_paths_stay_inside_root() {
        for path in ["../secret", "bin/../../secret", "C:\\secret", "\\\\host\\share", "/secret", "bin:x", ""] { assert!(entry_path(path).is_err(), "{path}"); }
        assert_eq!(entry_path("resources\\app.asar").unwrap(), PathBuf::from("resources/app.asar"));
    }
    #[test] fn damaged_bundle_is_rejected() {
        let path = env::temp_dir().join(format!("orb-footer-{}.bin", std::process::id()));
        let payload = b"test bundle";
        let mut bytes = vec![0u8; 2048]; bytes.extend_from_slice(payload);
        bytes.extend_from_slice(&(payload.len() as u64).to_le_bytes());
        bytes.extend_from_slice(&Sha256::digest(payload)); bytes.extend_from_slice(MAGIC);
        fs::write(&path, &bytes).unwrap();
        assert_eq!(bundle(&mut fs::File::open(&path).unwrap()).unwrap().0, payload);
        bytes[2048] ^= 1; fs::write(&path, &bytes).unwrap();
        assert!(bundle(&mut fs::File::open(&path).unwrap()).is_err());
        fs::remove_file(path).unwrap();
    }
    #[test] fn runtime_extracts_and_missing_files_fail() {
        let root = env::temp_dir().join(format!("orb-extract-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let mut zip = zip::ZipWriter::new(io::Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default();
        for name in ["Orb Farmer.exe", "resources/app.asar"] {
            zip.start_file(name, options).unwrap(); zip.write_all(b"fixture").unwrap();
        }
        let bytes = zip.finish().unwrap().into_inner();
        assert!(extract(&bytes, &root).is_ok());
        assert_eq!(fs::read(root.join("resources/app.asar")).unwrap(), b"fixture");
        // Existing files are never overwritten by an extraction.
        assert!(extract(&bytes, &root).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}

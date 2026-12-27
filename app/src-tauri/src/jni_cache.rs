//! Process-wide JNI references for the Android build.
//!
//! Native threads created by Rust (tokio workers, `spawn_blocking`, Actix) see
//! only the system class loader, so `FindClass("com/ovolsan/cloudgram/...")`
//! fails there. `lib.rs` therefore caches, from the WebView thread during
//! `setup`, two global references:
//!
//! * the activity's application `ClassLoader` (`set_class_loader`), and
//! * the `com.ovolsan.cloudgram.MainActivity` class (`set_main_activity_class`).
//!
//! Every Kotlin bridge method is a `@JvmStatic` member of `MainActivity`'s
//! companion object, so callers only need the class. If the eager lookup in
//! `setup` failed after the class loader was stored, the class is loaded lazily
//! on first use through that loader.
//!
//! The references are created once and never released: they live as long as
//! the process, exactly like the Java classes they point at.

use std::sync::{Mutex, OnceLock};

use jni::objects::{GlobalRef, JClass, JObject, JValue};
use jni::JavaVM;

const MAIN_ACTIVITY_CLASS: &str = "com.ovolsan.cloudgram.MainActivity";

static CLASS_LOADER: OnceLock<GlobalRef> = OnceLock::new();
static MAIN_ACTIVITY: OnceLock<GlobalRef> = OnceLock::new();
/// Serialises the lazy lookup so concurrent first callers do not each create
/// (and leak) a global reference.
static LAZY_LOAD: Mutex<()> = Mutex::new(());

/// Stores the application class loader. Returns the reference back if one was
/// already stored (the first one wins).
pub fn set_class_loader(loader: GlobalRef) -> Result<(), GlobalRef> {
    CLASS_LOADER.set(loader)
}

/// Stores the `MainActivity` class. Returns the reference back if one was
/// already stored (the first one wins).
pub fn set_main_activity_class(class: GlobalRef) -> Result<(), GlobalRef> {
    MAIN_ACTIVITY.set(class)
}

/// Returns the cached `MainActivity` class, usable from any attached thread as
/// the target of `JNIEnv::call_static_method`.
///
/// Returns `None` while the app is still starting (before `setup` has run the
/// WebView-thread initialisation) or if the class cannot be loaded.
pub fn get_main_activity_jclass() -> Option<JClass<'static>> {
    let global = match MAIN_ACTIVITY.get() {
        Some(global) => global,
        None => lazy_load_main_activity()?,
    };
    // SAFETY: the pointer is a JNI *global* reference that is never deleted
    // (it is owned by a `static` that is never dropped), so it is valid on
    // every thread for the remaining lifetime of the process. `JClass` does not
    // delete the reference when dropped.
    Some(unsafe { JClass::from_raw(global.as_obj().as_raw()) })
}

fn lazy_load_main_activity() -> Option<&'static GlobalRef> {
    // The loader is stored right after `ndk_context` is initialised, so its
    // presence also guarantees that `ndk_context::android_context()` will not
    // panic below.
    let loader = CLASS_LOADER.get()?;
    let _guard = LAZY_LOAD
        .lock()
        .unwrap_or_else(|poison| poison.into_inner());
    if let Some(global) = MAIN_ACTIVITY.get() {
        return Some(global);
    }

    let context = ndk_context::android_context();
    if context.vm().is_null() {
        return None;
    }
    // SAFETY: the pointer comes from `JNIEnv::get_java_vm` in `lib.rs` setup.
    let vm = unsafe { JavaVM::from_raw(context.vm().cast()) }.ok()?;
    let mut env = vm.attach_current_thread().ok()?;

    let loaded = (|| -> jni::errors::Result<GlobalRef> {
        let name = env.new_string(MAIN_ACTIVITY_CLASS)?;
        let class: JObject = env
            .call_method(
                loader.as_obj(),
                "loadClass",
                "(Ljava/lang/String;)Ljava/lang/Class;",
                &[JValue::from(&name)],
            )?
            .l()?;
        env.new_global_ref(class)
    })();

    match loaded {
        Ok(global) => {
            let _ = MAIN_ACTIVITY.set(global);
            log::info!("JNI: MainActivity class reference loaded lazily.");
            MAIN_ACTIVITY.get()
        }
        Err(error) => {
            if env.exception_check().unwrap_or(false) {
                let _ = env.exception_describe();
                let _ = env.exception_clear();
            }
            log::error!("JNI: unable to load {MAIN_ACTIVITY_CLASS}: {error}");
            None
        }
    }
}

//! The engine runs synchronously on the calling thread. Scope access to one
//! conversion, including nested layout and rich-text measurement. A nested
//! host call gets its own state; unwinding restores the caller's state.
use crate::{Error, Result};
use std::cell::Cell;

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Access {
    Trusted,
    Restricted,
    Denied,
}

thread_local! {
    static ACCESS: Cell<Access> = const { Cell::new(Access::Trusted) };
}

struct Restore(Access);

impl Drop for Restore {
    fn drop(&mut self) {
        ACCESS.set(self.0);
    }
}

pub(crate) fn scope<T>(access: Access, render: impl FnOnce() -> Result<T>) -> Result<T> {
    let _restore = Restore(ACCESS.replace(access));
    let result = render();
    // Builtins and image measurement return Option and can recover from a
    // missing resource. A policy violation must still reject the entire SVG.
    if ACCESS.get() == Access::Denied {
        return Err(Error::ResourceDenied);
    }
    result
}

pub(crate) fn restricted() -> bool {
    ACCESS.get() != Access::Trusted
}

pub(crate) fn require_host() -> Result<()> {
    if !restricted() {
        return Ok(());
    }
    ACCESS.set(Access::Denied);
    Err(Error::ResourceDenied)
}

#[cfg(test)]
mod tests;

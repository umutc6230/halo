//! Raftan disari surukleme: dosya icin kabuk veri nesnesi olusturup OLE DoDragDrop baslatir.
//! Ana (STA, OLE baslatilmis) is parcaciginda calismalidir.

#[cfg(windows)]
mod platform {
    use windows::core::{implement, Result, BOOL, HRESULT};
    use windows::Win32::Foundation::{DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, S_OK};
    use windows::Win32::System::Ole::{DoDragDrop, IDropSource, IDropSource_Impl, DROPEFFECT, DROPEFFECT_COPY};
    use windows::Win32::System::SystemServices::{MK_LBUTTON, MODIFIERKEYS_FLAGS};
    use windows::Win32::UI::Shell::Common::ITEMIDLIST;
    use windows::Win32::UI::Shell::{SHCreateDataObject, SHParseDisplayName, ILFree};
    use windows::Win32::System::Com::IDataObject;
    use windows::core::HSTRING;

    #[implement(IDropSource)]
    struct Source;

    impl IDropSource_Impl for Source_Impl {
        fn QueryContinueDrag(&self, escape: BOOL, keys: MODIFIERKEYS_FLAGS) -> HRESULT {
            if escape.as_bool() {
                DRAGDROP_S_CANCEL
            } else if keys.0 & MK_LBUTTON.0 == 0 {
                DRAGDROP_S_DROP
            } else {
                S_OK
            }
        }
        fn GiveFeedback(&self, _effect: DROPEFFECT) -> HRESULT {
            DRAGDROP_S_USEDEFAULTCURSORS
        }
    }

    pub fn drag_file(path: &str) -> Result<()> {
        unsafe {
            let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
            SHParseDisplayName(&HSTRING::from(path), None, &mut pidl, 0, None)?;
            let items = [pidl as *const ITEMIDLIST];
            let data: Result<IDataObject> = SHCreateDataObject(None, Some(&items), None);
            let res = data.and_then(|d| {
                let src: IDropSource = Source.into();
                let mut effect = DROPEFFECT::default();
                DoDragDrop(&d, &src, DROPEFFECT_COPY, &mut effect).ok()
            });
            ILFree(Some(pidl));
            res
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn drag_file(_p: &str) -> Result<(), ()> {
        Ok(())
    }
}

pub use platform::drag_file;

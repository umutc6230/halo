//! Raftan disari surukleme: dosya icin kabuk veri nesnesi olusturup OLE DoDragDrop baslatir.
//! Ana (STA, OLE baslatilmis) is parcaciginda calismalidir.

#[cfg(windows)]
mod platform {
    use windows::core::{implement, Result, BOOL, HRESULT};
    use windows::Win32::Foundation::{DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, S_OK};
    use windows::Win32::System::Ole::{DoDragDrop, IDropSource, IDropSource_Impl, DROPEFFECT, DROPEFFECT_COPY};
    use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};
    use windows::Win32::UI::Shell::{BHID_DataObject, IShellItem, SHCreateItemFromParsingName};
    use windows::Win32::System::Com::IDataObject;
    use windows::core::HSTRING;

    #[implement(IDropSource)]
    struct Source;

    impl IDropSource_Impl for Source_Impl {
        fn QueryContinueDrag(&self, escape: BOOL, _keys: MODIFIERKEYS_FLAGS) -> HRESULT {
            // Basma WebView2 surecine gittigi icin `keys` bu is parcaciginda tusu birakilmis gosterir
            // (surukleme aninda dusuyordu); fiziksel tus durumu okunur.
            let vk = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 { VK_RBUTTON } else { VK_LBUTTON };
            let down = unsafe { GetAsyncKeyState(vk.0 as i32) } as u16 & 0x8000 != 0;
            if escape.as_bool() {
                DRAGDROP_S_CANCEL
            } else if !down {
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
            // Kabugun kendi veri nesnesi (CF_HDROP + IDList); Gezgin, masaustu ve e-posta kabul eder.
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(path), None)?;
            let data: IDataObject = item.BindToHandler(None, &BHID_DataObject)?;
            let src: IDropSource = Source.into();
            let mut effect = DROPEFFECT::default();
            DoDragDrop(&data, &src, DROPEFFECT_COPY, &mut effect).ok()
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

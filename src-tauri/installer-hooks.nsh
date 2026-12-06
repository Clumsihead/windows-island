; Tauri NSIS hook: when the app is uninstalled, also remove its "launch at login" entry
; so Windows doesn't keep trying to start a program that no longer exists.
;
; The same hook runs for the old copy during an in-place update, so it must not touch the
; app's own entry there. The installer already removes that entry on a real uninstall only
; (it skips the removal while $UpdateMode is 1), and the app only writes it on its first run:
; deleting it here on every update switched "Start with Windows" off for good, because the
; updated app never put the entry back. Only the old value name from before the rename needs
; cleaning up here, and again only on a real uninstall.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "windows-island"
  ${EndIf}
!macroend

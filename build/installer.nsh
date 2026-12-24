; Per-user installs only. Rosa writes data next to rosa.exe, so Program Files is refused.
; The default folder is %LOCALAPPDATA%\Rosa AI. The user may choose another writable folder.
; Reinstall keeps data, engine, and models.
!include LogicLib.nsh

!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customInit
  ; initMultiUser already applied the previous install folder and /D=.
  ; Do not replace a folder the user chose with /D=.
  !insertmacro GetDParameter $R7
  ${If} $R7 != ""
    StrCpy $INSTDIR $R7
  ${Else}
    ReadRegStr $R9 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
    ${If} $R9 == ""
      StrCpy $INSTDIR "$LOCALAPPDATA\Rosa AI"
    ${EndIf}
  ${EndIf}
!macroend

!macro customInstall
  ReadEnvStr $R0 PROGRAMFILES
  ReadEnvStr $R1 "PROGRAMFILES(X86)"
  ReadEnvStr $R2 PROGRAMW6432
  StrCpy $R8 $INSTDIR

  StrLen $R3 $R0
  StrCpy $R4 $R8 $R3
  ${If} $R0 != ""
  ${AndIf} $R4 == $R0
    MessageBox MB_ICONSTOP|MB_OK "نصب رزا در Program Files ممکن نیست. پوشه‌ای انتخاب کنید که این کاربر بتواند در آن بنویسد.$\r$\nRosa cannot be installed under Program Files. Choose a folder this user can write to."
    Abort
  ${EndIf}

  StrLen $R3 $R1
  StrCpy $R4 $R8 $R3
  ${If} $R1 != ""
  ${AndIf} $R4 == $R1
    MessageBox MB_ICONSTOP|MB_OK "نصب رزا در Program Files ممکن نیست. پوشه‌ای انتخاب کنید که این کاربر بتواند در آن بنویسد.$\r$\nRosa cannot be installed under Program Files. Choose a folder this user can write to."
    Abort
  ${EndIf}

  StrLen $R3 $R2
  StrCpy $R4 $R8 $R3
  ${If} $R2 != ""
  ${AndIf} $R4 == $R2
    MessageBox MB_ICONSTOP|MB_OK "نصب رزا در Program Files ممکن نیست. پوشه‌ای انتخاب کنید که این کاربر بتواند در آن بنویسد.$\r$\nRosa cannot be installed under Program Files. Choose a folder this user can write to."
    Abort
  ${EndIf}

  ClearErrors
  CreateDirectory "$INSTDIR"
  FileOpen $R5 "$INSTDIR\.rosa-write-probe" w
  ${If} ${Errors}
    MessageBox MB_ICONSTOP|MB_OK "پوشه نصب رزا قابل نوشتن نیست. پوشه دیگری انتخاب کنید.$\r$\nThe Rosa install folder is not writable. Choose another folder."
    Abort
  ${EndIf}
  FileClose $R5
  Delete "$INSTDIR\.rosa-write-probe"

  ; electron-builder copies the setup exe to %LOCALAPPDATA%\rosa-updater\installer.exe.
  ; Move that cache into the install data folder so nothing stays outside Rosa.
  CreateDirectory "$INSTDIR\data"
  CreateDirectory "$INSTDIR\data\updater"
  IfFileExists "$LOCALAPPDATA\rosa-updater\installer.exe" 0 rosa_updater_done
    CopyFiles /SILENT "$LOCALAPPDATA\rosa-updater\installer.exe" "$INSTDIR\data\updater\installer.exe"
    Delete "$LOCALAPPDATA\rosa-updater\installer.exe"
  rosa_updater_done:
  RMDir "$LOCALAPPDATA\rosa-updater"
!macroend

!macro customUnInstall
  RMDir /r "$LOCALAPPDATA\rosa-updater"
!macroend

; Updates and uninstalls remove the app, and leave data, engine, and models.
!macro customRemoveFiles
  FindFirst $0 $1 "$INSTDIR\*"
  rosa_rm_loop:
    StrCmp $1 "" rosa_rm_done
    StrCmp $1 "." rosa_rm_next
    StrCmp $1 ".." rosa_rm_next
    StrCmp $1 "data" rosa_rm_next
    StrCmp $1 "engine" rosa_rm_next
    StrCmp $1 "models" rosa_rm_next
    IfFileExists "$INSTDIR\$1\*.*" 0 rosa_rm_file
      RMDir /r "$INSTDIR\$1"
      Goto rosa_rm_next
    rosa_rm_file:
      Delete "$INSTDIR\$1"
    rosa_rm_next:
      FindNext $0 $1
      Goto rosa_rm_loop
  rosa_rm_done:
  FindClose $0
!macroend

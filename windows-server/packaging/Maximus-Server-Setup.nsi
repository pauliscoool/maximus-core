; Maximus Server — NSIS installer (Linux makensis → Windows Setup.exe)
!include "MUI2.nsh"
!include "LogicLib.nsh"

!ifndef APP_VERSION
  !define APP_VERSION "1.2.0"
!endif
!ifndef SOURCE_DIR
  !error "SOURCE_DIR must be defined (path to win-unpacked)"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "Maximus-Server-Setup.exe"
!endif

Name "Maximus Core Server"
OutFile "${OUT_FILE}"
Unicode true
InstallDir "$LOCALAPPDATA\Programs\Maximus Core Server"
; Stable upgrade key — never rename (existing installs upgrade in place via this).
InstallDirRegKey HKCU "Software\MaximusDev\Server" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!define PRODUCT_NAME "Maximus Core Server"
!define PRODUCT_PUBLISHER "Maximus Dev"
!define PRODUCT_EXE "Maximus Core Server.exe"
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${PRODUCT_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch Maximus Core Server"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Maximus Server (required)" SecCore
  SectionIn RO
  ; Stage payload first. Never wipe the live install before the copy succeeds.
  StrCpy $R1 "$TEMP\Maximus-Server-Stage"
  RMDir /r "$R1"
  CreateDirectory "$R1"
  SetOutPath "$R1"
  File /r "${SOURCE_DIR}\*.*"
  IfFileExists "$R1\${PRODUCT_EXE}" 0 payloadMissing
  IfFileExists "$R1\resources\app\server\index.js" 0 payloadMissing

  IfFileExists "$INSTDIR" 0 swapIn
    RMDir /r "$INSTDIR-old"
    ClearErrors
    Rename "$INSTDIR" "$INSTDIR-old"
    IfErrors overlayCopy

  swapIn:
    ClearErrors
    Rename "$R1" "$INSTDIR"
    IfErrors overlayCopy
    RMDir /r "$INSTDIR-old"
    Goto finishInstall

  overlayCopy:
    ; Files in use — copy over the live dir without deleting it first
    CreateDirectory "$INSTDIR"
    CopyFiles /SILENT "$R1\*.*" "$INSTDIR"
    IfFileExists "$INSTDIR\${PRODUCT_EXE}" 0 copyFailed
    RMDir /r "$R1"
    Goto finishInstall

  payloadMissing:
    MessageBox MB_ICONSTOP "Installer payload is missing or incomplete. The current install was not changed."
    RMDir /r "$R1"
    Abort

  copyFailed:
    MessageBox MB_ICONSTOP "Could not copy files into $INSTDIR. If a previous install exists, it was left in $INSTDIR-old."
    RMDir /r "$R1"
    Abort

  finishInstall:
    ; High-quality shortcut / Apps & Features icon
    IfFileExists "$INSTDIR\resources\assets\icon.ico" 0 +2
      CopyFiles /SILENT "$INSTDIR\resources\assets\icon.ico" "$INSTDIR\icon.ico"

  WriteRegStr HKCU "Software\MaximusDev\Server" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboardServer" "DisplayName" "${PRODUCT_NAME}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboardServer" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboardServer" "Publisher" "${PRODUCT_PUBLISHER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboardServer" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboardServer" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboardServer" "UninstallString" "$INSTDIR\Uninstall.exe"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboardServer" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboardServer" "NoRepair" 1

  CreateDirectory "$SMPROGRAMS\Maximus Dev"
  ; Drop pre-rebrand shortcuts so only the current name remains.
  Delete "$SMPROGRAMS\Maximus Dev\Maximus Dev Dashboard Server.lnk"
  Delete "$DESKTOP\Maximus Dev Dashboard Server.lnk"
  Delete "$SMSTARTUP\Maximus Dev Dashboard Server.lnk"
  CreateShortCut "$SMPROGRAMS\Maximus Dev\${PRODUCT_NAME}.lnk" "$INSTDIR\${PRODUCT_EXE}" "" "$INSTDIR\icon.ico" 0
  CreateShortCut "$DESKTOP\${PRODUCT_NAME}.lnk" "$INSTDIR\${PRODUCT_EXE}" "" "$INSTDIR\icon.ico" 0
  WriteUninstaller "$INSTDIR\Uninstall.exe"
SectionEnd

Section "Start at Windows login" SecStartup
  CreateShortCut "$SMSTARTUP\${PRODUCT_NAME}.lnk" "$INSTDIR\${PRODUCT_EXE}" "" "$INSTDIR\icon.ico" 0
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\${PRODUCT_NAME}.lnk"
  Delete "$DESKTOP\Maximus Dev Dashboard Server.lnk"
  Delete "$SMPROGRAMS\Maximus Dev\${PRODUCT_NAME}.lnk"
  Delete "$SMPROGRAMS\Maximus Dev\Maximus Dev Dashboard Server.lnk"
  Delete "$SMSTARTUP\${PRODUCT_NAME}.lnk"
  Delete "$SMSTARTUP\Maximus Dev Dashboard Server.lnk"
  RMDir "$SMPROGRAMS\Maximus Dev"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboardServer"
  DeleteRegKey HKCU "Software\MaximusDev\Server"
  RMDir /r "$INSTDIR"
SectionEnd

; Maximus Client — NSIS installer (Linux makensis → Windows Setup.exe)
!include "MUI2.nsh"
!include "LogicLib.nsh"

!ifndef APP_VERSION
  !define APP_VERSION "1.3.6"
!endif
!ifndef SOURCE_DIR
  !error "SOURCE_DIR must be defined (path to win-unpacked)"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "Maximus-Client-Setup.exe"
!endif

Name "Maximus Core"
OutFile "${OUT_FILE}"
Unicode true
InstallDir "$LOCALAPPDATA\Programs\Maximus Core"
; Stable upgrade key — never rename (existing installs upgrade in place via this).
InstallDirRegKey HKCU "Software\MaximusDev\Client" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define PRODUCT_NAME "Maximus Core"
!define PRODUCT_PUBLISHER "Maximus Dev"
!define PRODUCT_EXE "Maximus Core.exe"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\${PRODUCT_EXE}"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Maximus Client (required)" SecCore
  SectionIn RO
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR"
  SetOutPath "$INSTDIR"
  File /r "${SOURCE_DIR}\*.*"

  WriteRegStr HKCU "Software\MaximusDev\Client" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboard" "DisplayName" "${PRODUCT_NAME}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboard" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboard" "Publisher" "${PRODUCT_PUBLISHER}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboard" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboard" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboard" "UninstallString" "$INSTDIR\Uninstall.exe"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboard" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboard" "NoRepair" 1

  CreateDirectory "$SMPROGRAMS\Maximus Dev"
  ; Drop pre-rebrand shortcuts so only the current name remains.
  Delete "$SMPROGRAMS\Maximus Dev\Maximus Dev Dashboard.lnk"
  Delete "$DESKTOP\Maximus Dev Dashboard.lnk"
  Delete "$SMSTARTUP\Maximus Dev Dashboard.lnk"
  CreateShortCut "$SMPROGRAMS\Maximus Dev\${PRODUCT_NAME}.lnk" "$INSTDIR\${PRODUCT_EXE}" "" "$INSTDIR\icon.ico" 0
  CreateShortCut "$DESKTOP\${PRODUCT_NAME}.lnk" "$INSTDIR\${PRODUCT_EXE}" "" "$INSTDIR\icon.ico" 0
  WriteUninstaller "$INSTDIR\Uninstall.exe"
SectionEnd

Section "Start at Windows login" SecStartup
  CreateShortCut "$SMSTARTUP\${PRODUCT_NAME}.lnk" "$INSTDIR\${PRODUCT_EXE}" "" "$INSTDIR\icon.ico" 0
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\${PRODUCT_NAME}.lnk"
  Delete "$DESKTOP\Maximus Dev Dashboard.lnk"
  Delete "$SMPROGRAMS\Maximus Dev\${PRODUCT_NAME}.lnk"
  Delete "$SMPROGRAMS\Maximus Dev\Maximus Dev Dashboard.lnk"
  Delete "$SMSTARTUP\${PRODUCT_NAME}.lnk"
  Delete "$SMSTARTUP\Maximus Dev Dashboard.lnk"
  RMDir "$SMPROGRAMS\Maximus Dev"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\MaximusDevDashboard"
  DeleteRegKey HKCU "Software\MaximusDev\Client"
  RMDir /r "$INSTDIR"
SectionEnd

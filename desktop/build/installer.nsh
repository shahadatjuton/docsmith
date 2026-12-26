; Extra installer steps (included by electron-builder's NSIS installer).
; Adds a "Docsmith" submenu to the File Explorer right-click menu for PDFs and images.
; On Windows 11 it appears under "Show more options" (Shift+F10), like most classic desktop apps.
; Written to HKCU (per-user install, no admin rights) and removed again by the uninstaller.

!define DS_CLASSES "Software\Classes\SystemFileAssociations"

!macro DS_MENU EXT
  WriteRegStr HKCU "${DS_CLASSES}\${EXT}\shell\Docsmith" "MUIVerb" "Docsmith"
  WriteRegStr HKCU "${DS_CLASSES}\${EXT}\shell\Docsmith" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "${DS_CLASSES}\${EXT}\shell\Docsmith" "SubCommands" ""
  WriteRegStr HKCU "${DS_CLASSES}\${EXT}\shell\Docsmith" "MultiSelectModel" "Player"
!macroend

!macro DS_ITEM EXT KEY LABEL TOOL
  WriteRegStr HKCU "${DS_CLASSES}\${EXT}\shell\Docsmith\shell\${KEY}" "MUIVerb" "${LABEL}"
  WriteRegStr HKCU "${DS_CLASSES}\${EXT}\shell\Docsmith\shell\${KEY}" "MultiSelectModel" "Player"
  WriteRegStr HKCU "${DS_CLASSES}\${EXT}\shell\Docsmith\shell\${KEY}\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --tool=${TOOL} "%1"'
!macroend

!macro DS_PDF_MENU
  !insertmacro DS_MENU ".pdf"
  !insertmacro DS_ITEM ".pdf" "1open"     "Open"                 "view"
  !insertmacro DS_ITEM ".pdf" "2merge"    "Merge PDFs"           "merge"
  !insertmacro DS_ITEM ".pdf" "3compress" "Compress"             "compress"
  !insertmacro DS_ITEM ".pdf" "4split"    "Split"                "split"
  !insertmacro DS_ITEM ".pdf" "5word"     "Convert to Word"      "pdf-to-word"
  !insertmacro DS_ITEM ".pdf" "6jpg"      "Convert to images"    "pdf-to-jpg"
  !insertmacro DS_ITEM ".pdf" "7edit"     "Edit"                 "edit"
  !insertmacro DS_ITEM ".pdf" "8sign"     "Sign"                 "sign"
  !insertmacro DS_ITEM ".pdf" "9protect"  "Protect with password" "protect"
!macroend

!macro DS_IMAGE_MENU EXT
  !insertmacro DS_MENU "${EXT}"
  !insertmacro DS_ITEM "${EXT}" "1convert"  "Convert image format" "image-converter"
  !insertmacro DS_ITEM "${EXT}" "2compress" "Compress image"       "compress-image"
  !insertmacro DS_ITEM "${EXT}" "3resize"   "Resize or rotate"     "resize-image"
  !insertmacro DS_ITEM "${EXT}" "4pdf"      "Combine into PDF"     "jpg-to-pdf"
!macroend

!macro customInstall
  !insertmacro DS_PDF_MENU
  !insertmacro DS_IMAGE_MENU ".jpg"
  !insertmacro DS_IMAGE_MENU ".jpeg"
  !insertmacro DS_IMAGE_MENU ".png"
  !insertmacro DS_IMAGE_MENU ".webp"
  !insertmacro DS_IMAGE_MENU ".heic"
  !insertmacro DS_IMAGE_MENU ".avif"
  !insertmacro DS_IMAGE_MENU ".gif"
  !insertmacro DS_IMAGE_MENU ".bmp"
  !insertmacro DS_IMAGE_MENU ".tif"
  !insertmacro DS_IMAGE_MENU ".tiff"
  ; Tell Explorer that file associations changed so the menu shows up right away.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "${DS_CLASSES}\.pdf\shell\Docsmith"
  DeleteRegKey HKCU "${DS_CLASSES}\.jpg\shell\Docsmith"
  DeleteRegKey HKCU "${DS_CLASSES}\.jpeg\shell\Docsmith"
  DeleteRegKey HKCU "${DS_CLASSES}\.png\shell\Docsmith"
  DeleteRegKey HKCU "${DS_CLASSES}\.webp\shell\Docsmith"
  DeleteRegKey HKCU "${DS_CLASSES}\.heic\shell\Docsmith"
  DeleteRegKey HKCU "${DS_CLASSES}\.avif\shell\Docsmith"
  DeleteRegKey HKCU "${DS_CLASSES}\.gif\shell\Docsmith"
  DeleteRegKey HKCU "${DS_CLASSES}\.bmp\shell\Docsmith"
  DeleteRegKey HKCU "${DS_CLASSES}\.tif\shell\Docsmith"
  DeleteRegKey HKCU "${DS_CLASSES}\.tiff\shell\Docsmith"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

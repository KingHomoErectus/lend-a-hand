; Lets the friend's packets through Windows Firewall, for this app only.
!macro customInstall
  nsExec::Exec '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="Lend a Hand"'
  nsExec::Exec '"$SYSDIR\netsh.exe" advfirewall firewall add rule name="Lend a Hand" dir=in action=allow protocol=udp profile=any enable=yes program="$INSTDIR\Lend a Hand.exe"'
!macroend

!macro customUnInstall
  nsExec::Exec '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="Lend a Hand"'
!macroend

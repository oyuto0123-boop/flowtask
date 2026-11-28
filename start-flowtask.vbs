' FlowTask launcher
' 1) Starts a hidden local web server for this folder (only reachable from this PC)
' 2) Opens FlowTask in a normal Microsoft Edge window
'    (normal window so the "..." menu / install button is available;
'     after installing, start FlowTask from the Start menu instead)
' Pass "noopen" as an argument to only start the server.
Option Explicit
Dim sh, fso, dir, http, running, edge, port
port = "5173"
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)

' Already running?
running = False
On Error Resume Next
Set http = CreateObject("MSXML2.ServerXMLHTTP")
http.setTimeouts 500, 500, 500, 500
http.Open "GET", "http://127.0.0.1:" & port & "/manifest.webmanifest", False
http.Send
If Err.Number = 0 Then running = (http.Status = 200)
Err.Clear
On Error GoTo 0

If Not running Then
  ' python (not pythonw): http.server writes logs to the console; window style 0 keeps it hidden
  sh.Run "python -m http.server " & port & " --bind 127.0.0.1 --directory """ & dir & """", 0, False
  WScript.Sleep 1200
End If

If WScript.Arguments.Count > 0 Then
  If LCase(WScript.Arguments(0)) = "noopen" Then WScript.Quit
End If

' Prefer Google Chrome, then Microsoft Edge, then the default browser
Dim candidates, c, browser
candidates = Array( _
  sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\Google\Chrome\Application\chrome.exe", _
  sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Google\Chrome\Application\chrome.exe", _
  sh.ExpandEnvironmentStrings("%LocalAppData%") & "\Google\Chrome\Application\chrome.exe", _
  sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe")
browser = ""
For Each c In candidates
  If browser = "" And fso.FileExists(c) Then browser = c
Next
If browser <> "" Then
  sh.Run """" & browser & """ --new-window http://localhost:" & port & "/", 1, False
Else
  sh.Run "http://localhost:" & port & "/", 1, False
End If

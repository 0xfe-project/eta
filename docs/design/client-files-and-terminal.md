# Local terminal under project files

Browsing a project and previewing a file stay on main's #1114: `projects.directory` and `projects.readFile` (the modal, copy path, mention, skeleton, retry, empty file, binary, and the 256 KiB window shown as fenced source). This change does not add another preview.

It adds a shell under that browser, and only for a project on this computer. Keys go to one PTY (`projects.terminalOpen`, `terminalInput`, `terminalResize`, `terminalClose`). A daemon or SSH project, or a host that does not offer a shell, says so instead of opening one.

A host push the panel does not read does not reset it. The directory list, an open preview, and the shell key off the project id and the path (`computed`, compared with `===`), so a replaced project row does not list again, re-read the file, or close and reopen the shell.

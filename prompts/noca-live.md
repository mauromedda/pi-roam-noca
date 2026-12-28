---
description: NOCA: show one desktop and its task in this conversation
argument-hint: "[desktop, machine or system]"
---
Show me this NOCA desktop: "${ARGUMENTS:-the only one}".

Use `hikma__noca__target__desktops({})`. Match the name, machine, sandbox, desktop system or current task ID I gave you, ignoring case. With no preference use the sole desktop. If there is no unique match, list names, machines, systems and sandboxes and ask which; never take the first by default.

Call `live` on that target. In at most one sentence identify it by name, machine and system; if `live: false`, say to watch and take control at that computer. Start, stop and answer nothing.

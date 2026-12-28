---
description: NOCA: do something on the desktop, and tell me when it is done
argument-hint: "<what to do>"
---
Have NOCA do this on its desktop:

$ARGUMENTS

Use `hikma__noca__target__desktops({})`. Choose the desktop I named or the unique match for the task's desktop system, not the system running NOCA. If unsure, give names, machines, systems and sandboxes and ask me which. Never just take the first or silently switch desktops.

Write the task in full with my limits. Use `Promise.all([tools.hikma__noca__target__live({target}), tools.hikma__noca__target__start({target, query})])` to show the card without waiting for NOCA to accept the task. `submitted` means success. If busy, tell me; do not retry. Say which desktop, machine and system, then end your turn. NOCA asks me directly; only I answer. When notified of the end, give me the result in my language, shortly.

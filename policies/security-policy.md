# Security Policy

Sensitive actions must require user confirmation:
- package install
- git push
- merge to main branch
- external deployment
- delete important files

Closed-loop rules:
- every task must have a unique task id
- no task may remain in an unknown state
- every important step must write events and audit logs
- failure path is retry 3 times -> degrade -> re-plan -> notify user and pause task
- every finished task must update GitNexus and archive state

---
name: project-readme
description: Create or update a project's README.md by reviewing any existing README and inspecting the codebase, separating technical details from domain logic and highlighting key data structures, events, and endpoints. Use when the user asks to create or update a project README.
---

# Project README

Apply this to the project or directory the user specified (defaulting to the current workspace if none was named).

Follow these steps:

1. Review the existing `README.md` file in the project folder if it exists.
2. Search the project codebase to understand its architecture, domain, and usage.
3. Create or update `README.md`:
   - Separate technical details from domain business logic where appropriate.
   - Highlight important data structures, events, or endpoints.

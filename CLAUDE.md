# Tomato Live

Order dispatch and live tracking backend, with an optional frontend.

The rules below are mandatory for every change:

@docs/rules.md

## Before starting work

1. Read `docs/task.md` to find the current phase and task.
2. Read the parts of `docs/project.md` that the task touches: contract, design and assumptions.
3. Work in phase order unless the user says otherwise. The backend comes before the frontend.

## For every task

1. Mark it `[~]` in `docs/task.md` when you start.
2. Implement it with the least code that is clear and correct.
3. Verify it: run lint and the relevant tests.
4. **Mark it `[x]` with the date in `docs/task.md` immediately, before starting the next task.** Do this every time, without being asked.
5. Never mark a task done if it is unverified, partial or failing. Leave it `[~]` with a short note.
6. When a phase's tasks are all done, check its **Done when** line and report the result.

## Keep the docs true

- If a design decision or assumption changes, update `docs/project.md` in the same change.
- If you find missing work, add it to `docs/task.md`.
- Paths and shapes marked **fixed** in `docs/project.md` are tested by an external evaluator. Never change them.

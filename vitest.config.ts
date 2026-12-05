import {defineConfig} from 'vitest/config'
// The SQL tests build a whole database from the migrations in PGlite (a few seconds each when
// files run in parallel), which the 5-second default does not allow for.
// Each PGlite worker holds ~750 MB; with the default (one worker per CPU thread) a full run
// exhausted 29 GB of RAM and the OOM killer took down the desktop session. Cap the parallelism.
export default defineConfig({test:{testTimeout:60_000,hookTimeout:60_000,maxWorkers:4}})

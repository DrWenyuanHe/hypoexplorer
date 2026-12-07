// Vitest setup for the retained-cache gate, kept apart from setup.ts so that the app's test setup
// does not load evidence tooling (scripts/split/manifest.txt gives this file to the analysis side).
//
// CI declares the gitignored retained audit cache absent; this skips, by name, only the tests that
// read it and only when their inputs are missing (retainedAuditCache.ts).
import { installRetainedCacheGate } from './retainedAuditCache';

installRetainedCacheGate();

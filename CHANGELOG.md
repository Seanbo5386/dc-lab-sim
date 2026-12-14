# Changelog

## [1.7.1] - 2026-12-14

### Fixed

- Guided missions use the same argument checks as the command checklist. Help screens, failed commands and invalid pipelines no longer count toward later steps.
- The XID 79 mission injects the fault before the kernel log check and accepts the expected DCGM diagnostic failure. Draining the node leaves the GPU fault visible for handoff.
- The InfiniBand initialization mission starts MST before listing its devices.

## [1.7.0] - 2026-12-13

### Changed

- Missions use the same thermal and power model as the sandbox. GPU memory pressure, stalled jobs and power faults stay visible while you investigate.
- GPU queries respect device selection. InfiniBand tools distinguish adapters and ports. NCCL accounts for MPI ranks and degraded links, and benchmarks report unavailable GPUs.
- Slurm checks per-node GPU capacity and allocates and releases GPUs across the requested nodes.
- DCGM health watches are scoped to the current simulator context and group. Thanks to BlackMetalz for the health command fixes in #92.
- The Memory Mystery now lets you trace and stop a running container and verify that its GPU allocation was released.
- The dashboard saves progress even during continuous updates. Cloud sync merges learning records without sending live hardware snapshots.
- JetBrains Mono ships with the app so the interface can render consistently when external fonts are unavailable.

### Fixed

- Practice exams and deep mastery quizzes vary answer order without changing saved answer keys. Questions that refer to other options keep their original order.
- Filtering the GPU table by device no longer reports healthy GPUs as missing. Power, memory and performance state stay readable on larger devices.

- Review Mistakes shows the questions you most recently got wrong or tells you there is nothing to review yet
- Timed exams submit themselves when the clock reaches zero, and leaving an exam with answers asks first
- Weak Area Focus now uses your own exam history to pick the domains where you score below 70%
- Exam attempts are now timestamped, and history merged from another device through cloud sync is kept in the order the exams were taken
- Dialogs no longer pull keyboard focus back to their first button while the simulation is running
- The step-complete message in missions no longer claims to move to the next step by itself

### Removed

- Removed the incomplete Exam Gauntlet because it recorded failed attempts even when learners finished its tasks.

Releases 1.1.0 through 1.6.1 are documented in the in-app changelog (About tab).

## [1.0.0] - 2026-02-17

### Official Release

- 20 command simulators with 229 CLI definitions across 17 categories
- 32 story-driven scenarios with sandbox isolation and auto-fault injection
- 199 exam questions, 60 tool selection quizzes, and 150 deep mastery quizzes
- Multi-architecture support: DGX A100, H100, H200, and B200
- Guided spotlight tours for all 5 tabs
- InfiniBand fabric topology with interactive hover highlights
- Alphabetized glossary with 78 searchable terms
- Accurate README and OpenGraph metadata
- 3,200+ unit tests with full CI/CD pipeline

## [0.11.0] - 2026-02-16

### Added

- Expanded Tool Selection quizzes from 4 to 10 questions per family (36 new questions across 6 families)
- Expanded Deep Mastery quizzes from 13 to 25 questions per family (72 new questions across 6 families)
- Shuffle and random selection for Tool Selection quizzes (matches Deep Mastery pattern)
- 30+ new glossary terms covering GPU, networking, hardware, cluster, and firmware acronyms
- CPU, GPU count, HCA count, and storage rows to Architecture Comparison table

### Changed

- Architecture Comparison now shows all 4 DGX generations by default (A100, H100, H200, B200)
- Architecture Comparison columns ordered least-to-most powerful
- Cluster Overview section is now architecture-agnostic (generic SuperPOD layout)
- Network Fabric Architecture section is now architecture-agnostic (conceptual network planes)
- Passing threshold for Tool Selection quizzes changed from 75% to 80%
- ToolQuizCard displays updated question counts (10 for Tool Selection, 25 for Deep Mastery)

### Removed

- Redundant "Hardware Specifications (Per Node)" section (merged into Architecture Comparison)

## [0.10.0] - 2026-02-15

### Added

- `man` command for Linux/HPC tool manual pages
- Tool Selection and Deep Mastery quizzes in Recent Activity feed

### Fixed

- Man page box border alignment
- Man command scoped to Linux/HPC tools only

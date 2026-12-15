<div align="center">

# StuDev

**Official Site & Club Platform of the NJUPT CS Student Development Center · An Open-Source Spatial-Temporal Digital Campus**
*Official Site · Club Operations ｜ Spatial-Temporal Linkage · Unified Search · Digital Twin*

[![Website](https://img.shields.io/badge/Live-studev.cn-2563eb?style=flat-square)](https://studev.cn/)
[![Downloads](https://img.shields.io/github/v/release/NJUPT-CS-StuDev/studev?label=Android%20%2B%20Windows%20%2B%20CLI&style=flat-square)](https://studev.cn/download/)
[![Astro](https://img.shields.io/badge/Astro-7.4-ff5d01?style=flat-square&logo=astro&logoColor=white)](https://astro.build/)
[![React](https://img.shields.io/badge/React-19.3-087ea4?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Kotlin](https://img.shields.io/badge/Kotlin-Compose-7f52ff?style=flat-square&logo=kotlin&logoColor=white)](https://developer.android.com/compose)
[![Rust Wasm](https://img.shields.io/badge/Rust-WebAssembly_%26_JNI-000000?style=flat-square&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Twinview](https://img.shields.io/badge/3D-Twinview-396cb2?style=flat-square)](https://github.com/hicancan/twinview)
[![CI](https://github.com/NJUPT-CS-StuDev/studev/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/NJUPT-CS-StuDev/studev/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-AGPL--3.0-f59e0b?style=flat-square)](./LICENSE)

[简体中文](./README.md) · **English**

[**Live Site (studev.cn)**](https://studev.cn/) · [**Download for Android, Windows and the CLI**](https://studev.cn/download/) · [**Architecture & About**](https://studev.cn/about/) · [**Club Portal**](https://studev.cn/club/) · [**Terms of Service**](https://studev.cn/terms/) · [**Privacy Policy**](https://studev.cn/privacy/)

</div>

---

**StuDev** (**Stu**dent **Dev**elopment) is built and open-sourced by the **Student Development Center of the Schools of Computer Science, Software, and Cyberspace Security at Nanjing University of Posts and Telecommunications (NJUPT)**. It has two identities:

1. **The Center's official site and club platform**: who we are, the Study / Develop / Life / History collections, member rosters and activities across semesters, recruitment, plus member accounts, form collection and review, and an admin console—so the Center runs its day-to-day work and keeps its knowledge in one place.
2. **The digital campus the Center builds for every student**, standing on three pillars:
   - **Spatial-Temporal Linkage**: timetables, exam rooms, the academic calendar, and the 3D campus share one timeline—scrub to any moment and see which rooms are free, where the next class is, and how to walk there;
   - **Unified Search**: courses, instructors, classes, classrooms, notices, attachment full text, and study materials in a single query, with search terms never leaving the device;
   - **Digital Twin**: a spatial foundation of 3 campuses, 129 3D buildings, and 564 classrooms, shared with the companion repository [**CARBENTRA Campus (`hicancan/carbentra-campus-platform`)**](https://github.com/hicancan/carbentra-campus-platform). Together they form the spatial-temporal digital twin engineering suite for *"Carbon to the Fullest — AI-Driven Zero-Carbon Campus Energy Management System"*, a finalist flagship project in the 28th NJUPT "Innovation Cup" Extracurricular Academic and Technological Competition.

> **Why do a Digital Campus and an AIoT Zero-Carbon Energy Platform share the same spatial-temporal foundation?**
> On a university campus, lighting, HVAC, and ventilation across academic buildings account for the majority of carbon emissions—and the fundamental variable driving room-by-room energy demand is the university's live teaching schedule and classroom occupancy. Built around a shared **3D campus spatial package (3 campuses, 129 3D building models, and multi-floor classroom units) and semester timetable timeline**, the two repositories operate in tandem:
> - **For Students & Faculty (`studev`, this repository)**: Couples the 20-week academic calendar, timetables, exams, and holiday shifts with 3D building floor cutaways to deliver local-first **timetable lookup, real-time free-classroom discovery, and indoor/outdoor pedestrian navigation**;
> - **For AIoT Campus Energy Orchestration ([`carbentra-campus-platform`](https://github.com/hicancan/carbentra-campus-platform))**: Reuses the same 3D spatial baseline and class-schedule constraints alongside edge gateways, smart plugs, mmWave presence sensors, and smart lighting switches to perform **room- and circuit-level carbon accounting, load forecasting, policy evaluation, and explicit dispatch**.

<table>
  <tr>
    <td width="50%">
      <img src="./README.assets/02-timetable-week.png" alt="Classes, labs and other commitments across one week" />
<p align="center"><sub><b>Weekly timetable</b>　Course colours stay stable as you toggle layers. Open an overlap to see each event.</sub></p>
    </td>
    <td width="50%">
      <img src="./README.assets/03-timetable-term.png" alt="20-Week Term Grid with Exams and Academic Calendar" />
      <p align="center"><sub><b>Full-Term Panorama</b>: 20-week academic progression, amber exam tiles, statutory holidays, and makeup classes in one unified grid</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="./README.assets/04-map-3d.png" alt="3D Building Cutaway and Real-Time Free Classrooms" />
      <p align="center"><sub><b>3D Campus & Free Classrooms</b>: 129 3D buildings, 564 indoor classroom occupancy cutaways at any timestamp, and offline turn-by-turn routing</sub></p>
    </td>
    <td width="50%">
      <img src="./README.assets/05-search-wasm.png" alt="Zero-Backend WebAssembly Full-Text Search" />
      <p align="center"><sub><b>Client-Side Wasm Search</b>: Rust + WebAssembly BM25 engine fetching content-addressed shards on demand via HTTP Range</sub></p>
    </td>
  </tr>
</table>

---

## Why StuDev?

Across most universities, everyday academic and campus life is fragmented across disconnected legacy portals: checking timetables or exam rooms requires navigating nested HTML tables, finding an empty study room means walking floor by floor, locating syllabus attachments requires digging through dozens of departmental websites, and student organization knowledge disappears into chat logs every time leadership rotates.

StuDev answers with its two identities—the Center's official site and club platform, and a single **Campus Spatial-Temporal Domain Model**:

1. **The Center's Official Site & Collaboration Platform, Passed Down Every Year**: Study guides, engineering postmortems, community essays, and leadership archives are maintained as strongly typed Markdown collections inside the repository, turning student contributions into permanent, searchable institutional memory. Member accounts, sign-ups, and form review run on the same platform, so club business no longer scatters across group chats and cloud drives.
2. **Local imports.** Guests can use public services and import their own timetable and exams. Signed-in users can turn on schedule sync for courses, exams, to-dos and timetable preferences. Original files stay on the device.
3. **One Unified Timeline Across the Term**: Lectures, final exams, practical weeks, public holidays, makeup days, sports meets, university anniversaries, and morning exercises are projected onto a single continuous timeline—scalable across **Day, Week, and 20-Week Term** views and exportable to native system calendars in one tap.
4. **Real-Time Spatial-Temporal Cutaways**: Dragging the time scrubber to any minute of the day immediately updates 3D floor cutaways across campus buildings, highlighting available classrooms in emerald green alongside seat capacities and free-until timestamps, paired with an on-device Rust routing engine for indoor-outdoor pedestrian navigation.

---

## Product Tour

### 1. Official Site & Club Platform (`/club/` · `/forms/` · `/account/`)

- **Four Editorial Collections**: Spanning **Study** (Party Member Scientist profiles, calculus & frontier mathematics), **Develop** (architecture notes & open-source engineering), **Life** (volunteer teaching chronicles & campus humanities), and **History** (semester timelines & member rosters), with build-time dual-theme Mermaid SVG compilation, MathJax SVG equations, and per-page WenKai font subsetting.
- **Zero-Trust Club Operations**: Authenticated club workflows and volunteer errata submissions backed by `scrypt` password hashing, `RFC 6238` TOTP two-factor authentication (`AES-256-GCM` identity-bound encryption), single-use rotating refresh tokens, and presigned object-storage uploads.

![Club Portal](./README.assets/06-club-portal.png)

### 2. Spatial-Temporal Linkage: Timetables, Exams & Full-Term Calendar (`/`)

Choose a class or open an instructor, course or classroom schedule from search. Switch terms in the weekly view to jump to the first week of the next term. Select 今天 to return to the current week.

- **Course colours** use the whole timetable. Courses on the same day get priority for distinct hues, labs share their parent course’s colour, and filtering leaves all other colours in place.
- **Schedule layers** share their visibility and order across day, week and term views. Exams come first by default, followed by labs, morning exercise, classes and tasks. The calendar marks other events on the same date with dots. Open an overlap in the weekly view to pin an individual occurrence.
- **Morning exercise** uses the same calendar. Choose dates, hours and a target for each term, with school notices as optional defaults. The progress bar separates completed sessions, credits, planned sessions and sessions still to schedule. Scheduled sessions count as completed after their end time. Select the date to correct the record.
- **Personal schedule.** In the timetable, open 日程管理 and choose a personal exam export (.xlsx, .txt or .dbf) or a timetable exported with 输出PDF (grid or list). Review the term, rows and changes before saving. Files stay on this device. Mark the last class from a specific meeting to hide later meetings of that teaching section. Undo restores the current public schedule.
- **Exam checks.** Some public schedules omit class details. Confirm your own time and room in the [registrar’s system](http://jwglxt.njupt.edu.cn/) and check the [latest announcements](https://jwc.njupt.edu.cn/1594/list.htm).

### 3. Digital Twin: 3D Campus Map, Free Classrooms & Walking Navigation (`/map/`)

A full-scale digital twin rendered by the in-house twinview engine, built from 129 hand-modeled Blender 3D buildings, and the spatial topology of 564 classrooms.
- **World** opens the 3D map. Select the experimental block view from the map to load it on demand.
- **Indoor Floor Cutaways at Any Timestamp**: Scrub the `07:00–22:00` time ruler to inspect floor-by-floor room availability in 3D, with exact seat counts and next-occupied times.
- **On-Device Pedestrian Routing & Voice Guidance**: Powered by [`wayfind`](https://github.com/hicancan/wayfind), a stateless Rust routing kernel running via WebAssembly on Web and CMake/JNI on Android, supporting cross-building, cross-floor pathfinding, off-route recalculation, and background voice prompts.

### 4. Unified Search: Zero-Backend WebAssembly Full-Text Search (`/search/`)

Driven by [`wasm-search`](https://github.com/hicancan/wasm-search), a custom Rust full-text search engine running entirely on the client.

- **Unified Multi-Source Ranking**: One query simultaneously searches courses, instructors, classes, live classroom availability, official notices, deep text inside Word/Excel/PDF attachments, past exam archives, and student survival guides.
- **Content-Addressed Range Fetching**: Tokenization, synonym expansion, and BM25 ranking execute in local memory via WebAssembly, fetching only the required inverted-index byte ranges from static CDN storage. Search queries never leave the device.

---

## System Architecture
The [21-repository architecture](6.0.0.md) keeps independently useful engines and frameworks separate. Four entry points share [StuDev’s Rust core](core/). The graphical clients combine [Linen UI](https://github.com/hicancan/linen-ui) with [product design](design/README.md). See [architecture](ARCHITECTURE.md) for data ownership.
See [Architecture](ARCHITECTURE.md) and the [design guide](design/README.md) for details.

```mermaid
flowchart TB
    upstream["Map · campus facts · knowledge"] --> data["Published campus data and search index"]
    data --> rules["StuDev domain logic · Rust"]
    files["Personal files on this device"] --> rules
    rules --> clients["Web · Android · Windows"]
    rules --> tools["CLI and MCP · campus and accounts"]
    ui["Linen UI · product design"] --> clients
    clients <-->|Opt-in schedule sync| platform["StuDev platform · accounts, forms, sync"]
    framework["Collect Kit · collection rules"] --> platform
    tools -->|Authorized operations| platform
```

### Technology Stack

| Layer | Technologies | Engineering Role |
| :--- | :--- | :--- |
| **Web** | Astro · React · TypeScript | Static pages, interactive campus views and offline resources |
| **Android Surface** | Kotlin · Jetpack Compose · Material 3 · Glance Widget | 100% native declarative UI, home-screen next-lesson widget, incremental sync with Android `CalendarContract` |
| **Windows** | C# · .NET · WinUI | Desktop timetable, map, search, widgets and updates |
| **3D GIS & Map** | Twinview · Wayfind · Blender · QGIS | 117 detailed Xianlin buildings, indoor floors and rooms, timeline-linked cutaway coloring |
| **On-Device Compute** | Rust · WebAssembly · Android NDK (CMake / JNI) | [`wasm-search`](https://github.com/hicancan/wasm-search) client-side BM25 search & [`wayfind`](https://github.com/hicancan/wayfind) offline pedestrian routing |
| **Platform** | EdgeOne Cloud Functions · Blob · object storage | Accounts, collections, attachment access and private sync |
| **Publishing Pipeline** | docstream · Shiki · `subset-font` | Articles drawn as HTML at build time by docstream, the kernel the AI answers, the knowledge board and the blog share: formulas and Mermaid diagrams as SVG in the colour of the text, per-page glyph extraction into lightweight WOFF2 subsets |

### Ownership and data boundaries

1. [core](./core/) calculates teaching dates, room availability, meetings and overlaps, and reconciles registrar files locally. CLI and MCP also use its public queries. Only the public timetable affects room occupancy.
2. The clients share [reference cases](./scripts/parity/) for calendar rules, meetings, navigation and reminders. A last-class marker includes the selected meeting and respects the term and teaching section.
3. [Collect Kit](https://github.com/hicancan/collect-kit) owns reusable collection rules. [StuDev](./server/) supplies identity, permissions, storage and the HTTP API. The [CLI and MCP interface](./cli/) share one command table and use the same authorized application API.
4. Maintainers and scheduled jobs build [studev-ops](./ops/) separately for recovery and storage operations. The product archives exclude it.

---

## Repository Layout

```text
studev/
├── web/
│   ├── campus/            # Campus services, data access and interactions
│   │   ├── timetable/     # Day, week, term, exams, tasks and personal schedule
│   │   ├── map/           # Twinview 3D building/floor cutaways, free-room timeline & routing
│   │   ├── search/        # Wasm full-text search client & multi-facet filters
│   │   └── world/         # Campus data, bindings and shared state
│   ├── platform/          # Web identity, collections and sync client
│   ├── site/              # Static publishing layout, dual-theme Mermaid, per-page font subsetting
│   ├── content/           # Markdown collections for Study, Develop, Life, History & About
│   └── pages/             # Astro routes (including /terms/ and /privacy/)
├── android/               # Native Android app (Kotlin, Compose, Twinview, Rust JNI, Widget)
├── windows/               # Windows app and native parity tests
├── core/                  # Rust domain logic for WASM, native libraries and the CLI
├── cli/                   # CLI and MCP command table
├── ops/                   # Backup, verification, recovery and migration
├── server/                # Authorized services, shared contracts and tests
├── scripts/               # Publishing, cross-client replays and packaging
├── design/                # Shared text and design tokens
├── campus.config.ts       # Search synonyms, notice categories & study room type rules
└── product.json           # Origins and release metadata
```

---

## Bring StuDev to Your University

**StuDev is architected from the ground up as a reusable, general-purpose open-source digital campus blueprint for universities everywhere.**

Start with one term, a timetable and a room ID. Verify the same room appears in the schedule, map and search before adding more campuses or accounts. Check local calendar rules, export formats and authentication separately.

1. **Populate the Standardized Facts Contract ([`web/campus/world/facts.ts`](./web/campus/world/facts.ts))**
   Convert your university's public term calendar (`TeachingTerm`), bell schedule (`TeachingPeriod`), class meetings (`TeachingMeeting`), exam schedule (`Exam`), and room directory (`Room`) into the static JSON schema defined in `facts.ts` to immediately power both the Web and Android clients.
2. **Customize Declarative Campus & Search Configs ([`product.json`](./product.json) & [`campus.config.ts`](./campus.config.ts))**
   - Update [`product.json`](./product.json) with your institution name, domain, campus list, and center coordinates (`campus.centre`);
   - Configure campus-specific synonyms, bulletin categories, and study room types in [`campus.config.ts`](./campus.config.ts);
   - Compile your search shards and GeoJSON pedestrian graph using [`wasm-search`](https://github.com/hicancan/wasm-search) and [`wayfind`](https://github.com/hicancan/wayfind).
3. **Sync Cross-Platform Design Tokens ([`design/tokens.json`](./design/tokens.json))**
   Adjust brand and semantic palettes in [`design/tokens.json`](./design/tokens.json) to automatically regenerate both Web CSS variables and Android Compose `Tokens.kt`.

**We warmly welcome student developers, university tech clubs, and open-source contributors everywhere to fork StuDev, adapt it for your campus, or contribute upstream!**

---

## Independent Data and Application Releases

`studev.cn` serves the application and account API; `data.studev.cn` serves public campus data.
Both origins come from `product.json`. Web uses the build snapshot and offline update manifest.
Native clients read compatible snapshots from the configured data origin. The snapshot selects independently versioned map, facts, knowledge and search resources.
Data updates do not rebuild the website or require a new native application.

Upstream releases trigger the independent data workflow: read map / data / knowledge, compile changed inputs,
validate, then publish data. Application builds use `npm run data:pull` to consume an already published snapshot;
they do not select upstream releases or advance the data pointer. The free hosting platform currently uploads a
complete deployment archive. Reusing compilation output and client caches does not imply per-file incremental upload.
Exams expose current arrangements, changes, class impact and official sources, without archiving old originals for users.

## Native packages and CLI

[GitHub Releases](https://github.com/NJUPT-CS-StuDev/studev/releases) hosts the signed APK,
portable Windows archive, full update package and native [CLI](cli/README.md) archives.
Verify the download against `SHA256SUMS` before extracting it. The same CLI executable
provides both MCP transports. See the [release procedure](6.0.0.md#正式交付的先后约束).

## Development & Verification

Use Node.js 24, Rust stable, Python 3 and zstd. Android needs JDK 21 and the Android SDK/NDK. Build Windows on Windows with .NET 10 and the MSVC toolchain.

```powershell
rustup target add wasm32-unknown-unknown
npm ci
npm run data:pull
npm run core
npm run typecheck
npm run test:campus
npm run test:platform
npm run build
npm run test:site
cargo test --locked --manifest-path core/Cargo.toml
cargo test --locked --manifest-path cli/Cargo.toml

# Development server
npm run dev -- --background
```

---

## Disclaimer, Filings & License

- **Non-Official Disclaimer**: **StuDev is an independent student-run open-source project and is not an official administrative or academic system of Nanjing University of Posts and Telecommunications (NJUPT).** All timetables, exam rooms, calendar dates, and classroom states are compiled from publicly released university teaching schedules for personal study reference only. **Always refer to official notices from the Academic Affairs Office and your school for authoritative schedule or exam changes.**
- **Notice & Takedown**: For errata or removal requests, please contact `studev@hicancan.top`.
- **Filings**: Website [苏ICP备2026038426号-3](https://beian.miit.gov.cn/) · Android app [苏ICP备2026038426号-2A](https://beian.miit.gov.cn/) · [苏公网安备32011302323512号](https://beian.mps.gov.cn/#/query/webSearch?code=32011302323512) · [Terms of Service](https://studev.cn/terms/) · [Privacy Policy](https://studev.cn/privacy/)
- **License**: Licensed under the [GNU Affero General Public License v3.0](./LICENSE) (`AGPL-3.0`).
  Copyright © 2026 StuDev Studio.

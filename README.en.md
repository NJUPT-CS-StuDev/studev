<div align="center">

# StuDev

**Official Site & Club Platform of the NJUPT CS Student Development Center · An Open-Source Spatial-Temporal Digital Campus**
*Official Site · Club Operations ｜ Spatial-Temporal Linkage · Unified Search · Digital Twin*

[![Website](https://img.shields.io/badge/Live-studev.cn-2563eb?style=flat-square)](https://studev.cn/)
[![Downloads](https://img.shields.io/github/v/release/NJUPT-CS-StuDev/studev?label=Android%20%2B%20Windows&style=flat-square)](https://studev.cn/download/)
[![Astro](https://img.shields.io/badge/Astro-7.4-ff5d01?style=flat-square&logo=astro&logoColor=white)](https://astro.build/)
[![React](https://img.shields.io/badge/React-19.3-087ea4?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Kotlin](https://img.shields.io/badge/Kotlin-Compose-7f52ff?style=flat-square&logo=kotlin&logoColor=white)](https://developer.android.com/compose)
[![Rust Wasm](https://img.shields.io/badge/Rust-WebAssembly_%26_JNI-000000?style=flat-square&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Twinview](https://img.shields.io/badge/3D-Twinview-396cb2?style=flat-square)](https://github.com/hicancan/twinview)
[![CI](https://github.com/NJUPT-CS-StuDev/studev/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/NJUPT-CS-StuDev/studev/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-AGPL--3.0-f59e0b?style=flat-square)](./LICENSE)

[简体中文](./README.md) · **English**

[**Live Site (studev.cn)**](https://studev.cn/) · [**Download for Android and Windows**](https://studev.cn/download/) · [**Architecture & About**](https://studev.cn/about/) · [**Club Portal**](https://studev.cn/club/) · [**Terms of Service**](https://studev.cn/terms/) · [**Privacy Policy**](https://studev.cn/privacy/)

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
      <img src="./README.assets/02-timetable-week.png" alt="Weekly Timetable with Odd/Even Week Split" />
      <p align="center"><sub><b>Weekly Timetable</b>: Collision-free 12-tone color wheel, 50/50 odd-even week split, and in-place off-week course preview</sub></p>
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
2. **Local imports.** Guests can use public services and import their own timetable and exams. Signed-in users can sync preferences and tasks. Sharing an imported schedule across devices requires a separate opt-in for that term.
3. **One Unified Timeline Across the Term**: Lectures, final exams, practical weeks, public holidays, makeup days, sports meets, university anniversaries, and morning exercises are projected onto a single continuous timeline—scalable across **Day, Week, and 20-Week Term** views and exportable to native system calendars in one tap.
4. **Real-Time Spatial-Temporal Cutaways**: Dragging the time scrubber to any minute of the day immediately updates 3D floor cutaways across campus buildings, highlighting available classrooms in emerald green alongside seat capacities and free-until timestamps, paired with an on-device Rust routing engine for indoor-outdoor pedestrian navigation.

---

## Product Tour

### 1. Official Site & Club Platform (`/club/` · `/forms/` · `/account/`)

- **Four Editorial Collections**: Spanning **Study** (Party Member Scientist profiles, calculus & frontier mathematics), **Develop** (architecture notes & open-source engineering), **Life** (volunteer teaching chronicles & campus humanities), and **History** (semester timelines & member rosters), with build-time dual-theme Mermaid SVG compilation, MathJax SVG equations, and per-page WenKai font subsetting.
- **Zero-Trust Club Operations**: Authenticated club workflows and volunteer errata submissions backed by `scrypt` password hashing, `RFC 6238` TOTP two-factor authentication (`AES-256-GCM` identity-bound encryption), single-use rotating refresh tokens, and presigned object-storage uploads.

![Club Portal](./README.assets/06-club-portal.png)

### 2. Spatial-Temporal Linkage: Timetables, Exams & Full-Term Calendar (`/`)

Enter a class code—or jump directly from search to any instructor, course, or classroom schedule—to switch seamlessly between **Day, Week, and Term** views.

- **Collision-Free 12-Tone Palette**: Courses within a timetable are jointly assigned hues spaced 30° apart around the color wheel, guaranteeing adjacent same-day courses never collide and reusing hues only across courses that never meet on the same day.
- **Odd/Even Split & In-Place Off-Week Lessons**: Odd-week and even-week courses share a 50/50 split cell; courses within their active week span that do not meet in the current week remain in place in muted gray—tapping jumps straight to the next active week.
- **Personal schedule.** In the timetable, open 我的日程 and choose a personal exam export (.xlsx) or a supported timetable (.pdf or .xlsx). Review the term, rows and changes before saving. Files stay on this device. Mark the last class from a specific meeting to hide later meetings of that teaching section. Undo restores the current public schedule.
- **Exam checks.** Compare your personal exam list with the class reference. Ambiguous or changed public records need review. Check the university portal and current notices before every exam.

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

The diagram below shows the current implementation. The [6.0.0 plan for 21 repositories](6.0.0.md) calls for renaming Colligo to `collect-kit` and creating a separate `linen-ui` repository. The plan, [architecture](ARCHITECTURE.md) and [interface design](design/README.md) are available in Chinese.

```mermaid
flowchart TB
    upstream["Map · campus facts · knowledge"] --> data["Published campus data and search index"]
    data --> rules["Local schedule rules · Rust"]
    files["Personal files on this device"] --> rules
    rules --> clients["Web · Android · Windows"]
    data --> clients
    clients <-->|Opt-in schedule sync| platform["StuDev platform · accounts, forms, sync"]
    framework["Colligo · collection rules"] --> platform
    tools["CLI and MCP · one command table"] --> platform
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

1. [schedule](./schedule/) builds for WebAssembly, Android and Windows. It reads personal files and compares them with the public release. Class and exam choices affect the student’s own calendar only. Occupancy uses the public schedule.
2. The clients share [reference cases](./src/campus/world/parity/) for calendar rules, meetings, navigation and reminders. A last-class marker includes the selected meeting and respects the term and teaching section.
3. [Colligo](https://github.com/hicancan/colligo) owns reusable collection rules. [StuDev](./src/platform/) supplies identity, permissions, storage and the HTTP API. The [CLI and MCP interface](./cli/) share one command table and read the authorized export through that API.

---

## Repository Layout

```text
studev/
├── src/
│   ├── campus/            # Campus spatial-temporal core (Timetable, Map, Search, Me panel)
│   │   ├── timetable/     # Day / Week / Term views, 12-tone color allocator & ICS export
│   │   ├── map/           # Twinview 3D building/floor cutaways, free-room timeline & routing
│   │   ├── search/        # Wasm full-text search client & multi-facet filters
│   │   └── world/         # Public data, time rules and cross-client reference cases
│   ├── platform/          # Identity, collections and sync
│   ├── site/              # Static publishing layout, dual-theme Mermaid, per-page font subsetting
│   ├── content/           # Markdown collections for Study, Develop, Life, History & About
│   └── pages/             # Astro routes (including /terms/ and /privacy/)
├── android/               # Native Android app (Kotlin, Compose, Twinview, Rust JNI, Widget)
├── windows/               # Windows app and native parity tests
├── schedule/              # Shared Rust import and reconciliation library
├── cli/                   # CLI and MCP server
├── design/                # Shared text and design tokens
├── campus.config.ts       # Search synonyms, notice categories & study room type rules
└── product.json           # Origins and release metadata
```

---

## Bring StuDev to Your University

**StuDev is architected from the ground up as a reusable, general-purpose open-source digital campus blueprint for universities everywhere.**

Every university shares the same fundamental spatial-temporal primitives: academic calendars, daily period bells, odd/even week schedules, final exam rosters, multi-floor classroom buildings, and departmental bulletins. StuDev cleanly decouples its **universal spatial-temporal engine** from **institution-specific data and configuration**:

1. **Populate the Standardized Facts Contract ([`src/campus/world/facts.ts`](./src/campus/world/facts.ts))**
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
Both origins are configured in `product.json`. All three clients discover the data entry through the application's
`app-release.json`. The public snapshot selects independently versioned map, facts, knowledge and search resources.
Data updates do not rebuild the website or require a new native application.

Upstream releases trigger the independent data workflow: read map / data / knowledge, compile changed inputs,
validate, then publish data. Application builds use `npm run data:pull` to consume an already published snapshot;
they do not select upstream releases or advance the data pointer. The free hosting platform currently uploads a
complete deployment archive. Reusing compilation output and client caches does not imply per-file incremental upload.
Exams expose current arrangements, changes, class impact and official sources, without archiving old originals for users.

## Development & Verification

Use Node.js 24, Rust stable, Python 3 and zstd. Android needs JDK 21 and the Android SDK/NDK. Build Windows on Windows with .NET 10 and the MSVC toolchain.

```powershell
rustup target add wasm32-unknown-unknown
npm ci
npm run data:pull
npm run schedule
npm run typecheck
npm run test:campus
npm run test:platform
npm run build
npm run test:site
cargo test --locked --manifest-path schedule/Cargo.toml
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

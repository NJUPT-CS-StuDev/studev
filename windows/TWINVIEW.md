# Windows campus renderer

The native board is the existing WinUI layout over a DX12 SwapChainPanel. The
retained Twinview session owns scene rendering, camera and pointer gestures,
floor picking, route drawing and label depth. WinUI still owns the overlay
buttons, labels, time ruler, room detail sheet and route selection.

`kernels.ps1` packages the DLL from the immutable Twinview revision in
`twinview.rev`, using a local clone of `hicancan/twinview`. Fetch that revision
into the clone before building. The `-TwinviewCheckout` option accepts a
separate engineering checkout for testing, not a package pin. Kernel assets
and generated bindings are not tracked.

`campus.ps1` requires a v5 receipt with the current search, Twinview and
Wayfind graph/2 formats. It checks both Twinview digests before bundling
the versioned map, places, graph, floor model and room directory. The
singular `model.json` remains the shared floor plan. Room availability
by date remains on-demand; missing dates are not counted as free.

Windows 5 only discovers `campus-release-v5.json`. The receipt and every
bundled campus asset use v5-specific paths. A complete offline snapshot
can come from the `campus-v5` cache or the bundled campus ZIP; otherwise
the app needs the v5 data service. `wayfind.rev` pins the graph/2 library.

## Local acceptance

Run `scripts/smoke/windows-twinview.ps1` against an extracted local portable
package. Supply `-Exe`, `-Places` (the matching public entities JSON), `-Out`
and `-HomeDir`. Make a disposable data home containing an empty
`.twinview-smoke-home` marker. Never point the test at the ordinary app data
directory. To test an offline upgrade, clone the previous release cache into the
disposable home before launching a complete v5 bundle. It must remain
untouched; without a complete v5 snapshot, offline startup cannot use it.

The test uses its own non-input desktop and never changes the foreground
desktop. Its optional trace records the selected adapter and submitted
frames. The `twinview-*.png` files capture the current GPU map viewport
without the WinUI panels, on demand. A black window capture from an isolated
desktop is not evidence about visible shell styling. No check here installs
or uploads a package.

## Walking on the same map

Zoom toward supported ground and back out using the ordinary map controls.
At eye height, focus the map and use WASD or arrows to walk, Shift to move
faster, and the standard controller sticks to move and look. Q/E and Page
Down/Page Up request the previous/next floor through usable stairs or lifts.
The existing floor panel follows committed support. A wall, unsupported
floor, or disconnected passage cannot become walkable from a UI selection.

A selected Wayfind walking path can begin following when the viewer is close
to its actual origin on the correct support. Choosing a route does not move
the viewer to its start. Camera fitting, cycling routes, and the existing floor
inspection controls retain their normal behavior. Walking uses the same
normalized public entities, floor model, graph/2, and packed Twinview scene
that the map already loads.

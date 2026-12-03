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

`campus.ps1` checks both published Twinview digests before bundling the
versioned map, entities, graph, floor model and room directory. An older
startup-only academic snapshot still works; a same-device upgrade can use
the new packaged map without replacing the already selected academic
snapshot. Per-date availability remains on-demand and missing dates are not
counted as free. The floor model is still a shared data contract. Removing
the old Windows renderer does not remove it from the data release.

Windows 5 reads the versioned `campus-release-v5.json` entry and uses a separate
`campus-v5` cache. It does not follow the global app receipt's legacy campus
entry, nor modify an old device's cached release. Its `wayfind.rev` pins the
graph/2 library; the old 4.5 release continues to use its own Wayfind 0.3.1
and graph/1 data. The two must not be swapped independently.

## Local acceptance

Run `scripts/smoke/windows-twinview.ps1` against an extracted local portable
package. Supply `-Exe`, `-Places` (the matching public entities JSON), `-Out`
and `-HomeDir`. Make a disposable data home containing an empty
`.twinview-smoke-home` marker. Never point the test at the ordinary app data
directory. To test an offline upgrade, place only the old release receipt in
the disposable home before launching a new bundle.

The test uses its own non-input desktop and never changes the foreground
desktop. Its optional trace records the selected adapter and submitted
frames. The `twinview-*.png` files capture the current GPU map viewport
without the WinUI panels, on demand. A black window capture from an isolated
desktop is not evidence about visible shell styling. No check here installs
or uploads a package.

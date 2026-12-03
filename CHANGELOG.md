# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2026-12-03

### Added

- `drag_limit` and `follow_ms` options.

### Changed

- The view and bubble follow the finger on a spring instead of exactly, and a long drag moves
  the view less and less, up to `drag_limit`.
- A fast swipe is one motion: past `swipe_amount` on release, it switches views even if the
  bubble hadn't caught up, and the slide carries on from where the view was, at its speed.
- `view_fade` is now the fade at `drag_limit`, and defaults to `0.5`.
- On a fast swipe the bubble still pops out and lights up before it fades.
- Past `swipe_amount` the bubble swells a little, slowly at first, up to 120%.
- Slightly brighter `bubble_active_color` (`#3e4149`) and a slightly bouncier wobble.

## [0.3.0] - 2026-11-25

### Changed

- Letting go now slides the old view out and the new one in, with the header staying put. Taps on
  the page wait until the slide is done; a new swipe doesn't.
- The bubble's goo is now drawn as one shape instead of with blur filters, so the first swipe
  after the app loads no longer lags.

### Removed

- The bubble is no longer built ahead of the first swipe; drawing it without blur made that
  warm-up unnecessary.
- The shadow under the bubble and its `shadow_color` option (it was invisible on dark themes).

## [0.2.0] - 2026-10-15

### Added

- `opacity` option for the whole bubble (default `0.75`).
- `shadow_color` and `view_fade` options, so every color and opacity is configurable.

### Changed

- Softer default look: darker grey bubble (`#272a2f`, `#383b42` once the swipe will navigate)
  at 75% opacity, instead of turning the theme's primary color.

## [0.1.1] - 2026-10-15

### Fixed

- Stutter on the first swipe after the app or page loads.

## [0.1.0] - 2026-10-15

### Added

- Touch swipe navigation between dashboard views, enabled per dashboard with `animated_swipe_nav`.
- Liquid bubble feedback that is pulled out of the screen edge, shows the destination view's
  icon, and snaps free with a bounce once the swipe will navigate.
- Options: `enable`, `wrap`, `swipe_amount`, `skip_tabs`, `skip_subviews`, `skip_hidden`,
  `liquid`, `haptics` and colors.
- Right-to-left language support and reduced-motion support.

[Unreleased]: https://github.com/kyler-frazier/hass-animated-swipe-navigation/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/kyler-frazier/hass-animated-swipe-navigation/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/kyler-frazier/hass-animated-swipe-navigation/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/kyler-frazier/hass-animated-swipe-navigation/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/kyler-frazier/hass-animated-swipe-navigation/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/kyler-frazier/hass-animated-swipe-navigation/releases/tag/v0.1.0

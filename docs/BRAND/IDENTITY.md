# RUNNER brand system

## Core palette

| Token      | Hex        | Role                                                                 |
| ---------- | ---------- | -------------------------------------------------------------------- |
| Warm Ivory | `#FEFAE0`  | Primary app canvas and light surfaces                                |
| Deep Olive | `#283618`  | Primary text, high-emphasis actions and brand anchor                 |
| Sage Olive | `#606C38`  | Secondary emphasis, active controls and positive operational states  |

## Supporting UI values

- Raised surface: `#EAE5CA`
- Soft surface: `#F5F0D8`
- Standard border: `#C8C9AD`
- Strong border: `#AEB594`
- Error: `#A33C32`
- Warning: `#805B16`

Supporting values exist only to maintain readable hierarchy and clear
operational states. They do not replace the three core brand colors.

## Usage rules

1. Use Warm Ivory as the default app canvas; avoid returning to a dark,
   near-black shell.
2. Use Deep Olive for primary typography and high-contrast controls.
3. Use Sage Olive for secondary emphasis, active states and positive states.
   Do not rely on color alone to communicate mission status.
4. Keep error and warning states semantically distinct from the brand palette.
5. Preserve the supplied Runner artwork without redrawing, distorting or adding
   effects. The supplied CorelDRAW SVGs are the master logo assets; use the
   in-app mark and app icon artwork as supplied when preparing platform-specific
   raster exports.
6. Keep layouts restrained: strong typography, generous spacing, clear status
   hierarchy and no decorative gradients unless explicitly approved as part of
   the identity.

## Implementation

The React Native app shell now uses the light appearance. The home,
authentication, mission, custody, map, outbox and operations screens have been
migrated to the earth-and-olive palette. Shared design tokens live in
`src/ui/theme/runner-design-system.ts`.

Platform launcher icons are a separate deliverable. Expo's native launcher icon
should be generated from the supplied app-icon SVG as a high-resolution PNG for
Android and iOS. Do not substitute a recreated symbol or alter the master
artwork.

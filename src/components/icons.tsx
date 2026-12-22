import type { ReactNode } from 'react'

export type IconName =
  | 'receipt'
  | 'camera'
  | 'image'
  | 'trash'
  | 'chevron-up'
  | 'chevron-down'
  | 'chevron-left'
  | 'swap'
  | 'menu'
  | 'close'
  | 'warning'
  | 'express-arrow'
  | 'search'
  | 'rotate'
  | 'backup'
  | 'file'
  | 'edit'
  | 'plus'
  | 'meal'

/*
 * Several of these glyphs are Feather Icons — MIT, Copyright (c) 2013-2023 Cole Bemis,
 * https://github.com/feathericons/feather. Each was compared against upstream `icons/*.svg`:
 *
 *   camera, trash, swap (Feather `repeat`), search  path data identical
 *   rotate     Feather `rotate-cw`, identical
 *   image      Feather `image`, identical but for a dropped `ry` on the rect
 *   warning    Feather `alert-triangle`, identical (the `L` after the moveto is implicit here)
 *   backup     Feather `download`: the arrow is identical, the tray is redrawn
 *   file       Feather `file-text`: frame and fold identical, the two body lines run in the
 *              opposite direction and the short `10 9 9 9 8 9` polyline is dropped
 *   edit       Feather `edit`: identical, with the closing `9.5-9.5` segment replaced by `z`
 *
 * The wrapper <svg> below follows Feather's convention too: 24x24 viewBox, no fill,
 * currentColor stroke at width 2, round caps and joins.
 *
 * Nothing else here is claimed as Feather's. `receipt`, `express-arrow` and `meal` are original.
 * `menu`, `close`, `plus` and the three chevrons do share coordinates with Feather's `menu`, `x` and
 * chevrons, but two or three straight strokes on a 24-unit grid is geometry rather than
 * expression — there is no meaningfully different way to draw them at this size, so there is
 * nothing there for anyone to own and no attribution is claimed for them.
 *
 * The MIT licence text and the notice this satisfies are in THIRD_PARTY_NOTICES.md.
 */
const PATHS: Record<IconName, ReactNode> = {
  receipt: (
    <>
      <path d="M7 3h10a1 1 0 0 1 1 1v17l-2.4-1.8-2.4 1.8-1.2-.9-1.2.9-2.4-1.8L6 21V4a1 1 0 0 1 1-1z" />
      <line x1="9" y1="8" x2="15" y2="8" />
      <line x1="9" y1="12" x2="13" y2="12" />
    </>
  ),
  camera: (
    <>
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <polyline points="21 15 16 10 5 21" />
    </>
  ),
  trash: (
    <>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </>
  ),
  // A fork and a knife.
  meal: (
    <>
      <path d="M4 3v5a3 3 0 0 0 6 0V3" />
      <line x1="7" y1="3" x2="7" y2="21" />
      <path d="M18 21V3c-3 2-4 5-4 10h4" />
    </>
  ),
  'chevron-up': <polyline points="18 15 12 9 6 15" />,
  'chevron-down': <polyline points="6 9 12 15 18 9" />,
  'chevron-left': <polyline points="15 18 9 12 15 6" />,
  swap: (
    <>
      <polyline points="17 1 21 5 17 9" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <polyline points="7 23 3 19 7 15" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </>
  ),
  menu: (
    <>
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </>
  ),
  close: (
    <>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </>
  ),
  warning: (
    <>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </>
  ),
  // A forward-aiming arrow with trailing speed lines — the "express" mark.
  'express-arrow': (
    <>
      <line x1="4" y1="12" x2="19" y2="12" />
      <polyline points="13 6 19 12 13 18" />
      <line x1="1" y1="7" x2="6" y2="7" />
      <line x1="1" y1="17" x2="6" y2="17" />
    </>
  ),
  rotate: (
    <>
      <polyline points="23 4 23 10 17 10" />
      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </>
  ),
  backup: (
    <>
      <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </>
  ),
  file: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="8" y1="13" x2="16" y2="13" />
      <line x1="8" y1="17" x2="16" y2="17" />
    </>
  ),
  edit: (
    <>
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4z" />
    </>
  ),
  plus: (
    <>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </>
  ),
}

export default function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  )
}

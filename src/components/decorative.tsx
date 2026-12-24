import Icon from './icons'
import { currentSeason, type Season } from '../season'

// A rightward-arrow section divider, built from the app's own express-arrow
// glyph — used to break up multi-section drawer menus.
export function ArrowDivider() {
  return (
    <div className="drawer-arrow-divider" aria-hidden="true">
      <span className="drawer-arrow-divider-line" />
      <span className="drawer-arrow-icon">
        <Icon name="express-arrow" size={16} />
      </span>
      <span className="drawer-arrow-divider-line" />
    </div>
  )
}

/*
 * The glyphs that travel along the header. They are drawn on the same terms as
 * the app's own icons (icons.tsx): a 24-unit grid, outlines in currentColor
 * with round caps and joins, so the header reads as one family with its
 * buttons. Each main shape also carries a faint fill (BODY), which gives the
 * small drawings some weight against the green. The row moves to the right, so
 * anything with a front faces right.
 *
 * All of them are original drawings for this app, not taken from an icon set.
 */
const BODY = { fill: 'currentColor', fillOpacity: 0.22 }

const TRAVEL_GLYPHS = {
  // An airliner seen from above, flying right and climbing a little.
  plane: (
    <path
      {...BODY}
      transform="rotate(72 12 12)"
      d="M12 2.2c1 0 1.6 1 1.6 2.4v4.2l7.4 5V16l-7.4-2.2v4l2.2 1.7v1.7l-3.8-.9-3.8.9v-1.7l2.2-1.7v-4L3 16v-2.2l7.4-5V4.6c0-1.4.6-2.4 1.6-2.4z"
    />
  ),
  // A cup with a handle and two lines of steam: meals.
  coffee: (
    <>
      <path {...BODY} d="M4 10h12v4a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" />
      <path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16" />
      <path d="M8 3.5c-.8.8-.8 1.7 0 2.5M12 3.5c-.8.8-.8 1.7 0 2.5" />
    </>
  ),
  // A fuel pump with its hose: fuel.
  fuel: (
    <>
      <path {...BODY} d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16" />
      <line x1="3" y1="21" x2="15" y2="21" />
      <path d="M7 7h4" />
      <path d="M14 11h1.5a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 0 3 0V8.5L17.5 6" />
    </>
  ),
  // A car in profile, facing right: ground transport, mileage, parking.
  car: (
    <>
      <path
        {...BODY}
        d="M5 17H3.2A1.2 1.2 0 0 1 2 15.8v-2.9c0-.9.6-1.6 1.5-1.8l2.7-.6 2.3-3c.5-.6 1.2-1 2-1h3.2c.8 0 1.5.3 2 .9l2.8 3.2 2 .5c.9.2 1.5 1 1.5 1.9v2.8A1.2 1.2 0 0 1 20.8 17H19M9 17h6"
      />
      <path d="M6.2 10.5h12.3M12 6.5v4" />
      <circle cx="7" cy="17" r="2" />
      <circle cx="17" cy="17" r="2" />
    </>
  ),
  // A bed with a pillow: lodging.
  bed: (
    <>
      <path d="M3 5v14M21 19v-3" />
      <path {...BODY} d="M10.5 16V9.5H18a3 3 0 0 1 3 3V16z" />
      <path d="M3 16h7.5" />
      <circle cx="6.8" cy="11.8" r="1.9" />
    </>
  ),
  // A suitcase with its handle and two straps: the trip itself.
  suitcase: (
    <>
      <rect {...BODY} x="3" y="8" width="18" height="12" rx="2" />
      <path d="M9 8V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V8" />
      <path d="M7.5 8v12M16.5 8v12" />
    </>
  ),
}

/*
 * Holiday glyphs, drawn on the same terms as the travel ones, for the
 * seasons in src/season.ts. Also original drawings.
 */
const HOLIDAY_GLYPHS = {
  // A simple leaf on a short stem: autumn.
  leaf: (
    <>
      <path {...BODY} d="M5 19C5 10.5 10 5 19 5c0 9-5.5 14-14 14z" />
      <path d="M5 19l8-8" />
    </>
  ),
  // An acorn: a domed cap with a stalk over the nut.
  acorn: (
    <>
      <path {...BODY} d="M5.5 10.5c0-3.1 2.9-5 6.5-5s6.5 1.9 6.5 5z" />
      <path d="M12 5.5V3" />
      <path d="M7 10.5c0 4.6 2.2 8.5 5 9.5 2.8-1 5-4.9 5-9.5" />
    </>
  ),
  // A pumpkin with its ribs and a curled stalk.
  pumpkin: (
    <>
      <path {...BODY} d="M12 7.5c-4.4 0-7.5 2.8-7.5 6.3S7.6 20 12 20s7.5-2.7 7.5-6.2S16.4 7.5 12 7.5z" />
      <path d="M12 7.5c-1.8 1.4-2.6 3.7-2.6 6.3S10.2 18.6 12 20M12 7.5c1.8 1.4 2.6 3.7 2.6 6.3S13.8 18.6 12 20" />
      <path d="M12 7.5V5c0-.9.7-1.6 1.8-1.9" />
    </>
  ),
  // A six-armed snowflake.
  snowflake: (
    <>
      <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" />
      <path d="M9.8 4.4L12 6l2.2-1.6M9.8 19.6L12 18l2.2 1.6" />
      <path d="M4.3 10.2l2.5-.6.4-2.6M19.7 13.8l-2.5.6-.4 2.6M4.3 13.8l2.5.6.4 2.6M19.7 10.2l-2.5-.6-.4-2.6" />
    </>
  ),
  // A fir tree in three tiers, on a trunk.
  tree: (
    <>
      <path {...BODY} d="M12 3l4.5 5.5h-2.7l3.7 4.8h-2.8l4.3 5.2H5l4.3-5.2H6.5l3.7-4.8H7.5z" />
      <path d="M12 18.5V21" />
    </>
  ),
  // A wrapped box with a bow.
  gift: (
    <>
      <rect {...BODY} x="4" y="10" width="16" height="10" rx="1" />
      <rect x="3" y="7" width="18" height="3" rx="1" />
      <path d="M12 7v13" />
      <path d="M12 7c-1.4-2.8-4.8-3-4.4-.7.2 1 2.4.7 4.4.7zM12 7c1.4-2.8 4.8-3 4.4-.7-.2 1-2.4.7-4.4.7z" />
    </>
  ),
  // A five-pointed star.
  star: <path {...BODY} d="M12 3.2l2.6 5.5 6 .8-4.4 4.1 1.1 6L12 16.7l-5.3 2.9 1.1-6-4.4-4.1 6-.8z" />,
  // A bauble on its cap and hook.
  ornament: (
    <>
      <circle {...BODY} cx="12" cy="14.5" r="6" />
      <path d="M10.2 6h3.6v2.6h-3.6z" />
      <path d="M12 6V4.6c0-.8.6-1.4 1.4-1.4" />
      <path d="M6.3 13c3.6 1.4 7.8 1.4 11.4 0" />
    </>
  ),
}

type TravelGlyph = keyof typeof TRAVEL_GLYPHS
type GlyphName = TravelGlyph | keyof typeof HOLIDAY_GLYPHS

const GLYPHS: Record<GlyphName, React.ReactNode> = { ...TRAVEL_GLYPHS, ...HOLIDAY_GLYPHS }

function Glyph({ name }: { name: GlyphName }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {GLYPHS[name]}
    </svg>
  )
}

// The order the glyphs travel in. The row is drawn twice, end to end, and
// moves by exactly one copy before it repeats, so it never jumps. Six of them
// at the spacing in styles.css are wider than the widest gap a header leaves.
const ROW: GlyphName[] = ['plane', 'coffee', 'car', 'bed', 'fuel', 'suitcase']

// In season the row carries the season's glyphs, with a plane still among
// them: it is a travel app.
const SEASON_ROW: Record<NonNullable<Season>, GlyphName[]> = {
  harvest: ['leaf', 'pumpkin', 'plane', 'acorn', 'leaf', 'suitcase'],
  winter: ['snowflake', 'tree', 'plane', 'gift', 'ornament', 'star'],
}

// Glyphs travelling along the green header: travel expenses, or the season's
// own for those who turned the holiday decorations on, with snow falling
// behind the whole header in winter. This is an item in the header's row, put
// between the title and the buttons, so it takes the space they leave and the
// glyphs never pass behind either. Purely decorative, and hidden for reduced
// motion.
export function HeaderPlanes({ season = currentSeason() }: { season?: Season }) {
  const row = season ? SEASON_ROW[season] : ROW
  return (
    <>
      {season === 'winter' && (
        <span className="topbar-snow-layer" aria-hidden="true">
          <span className="topbar-snow" />
        </span>
      )}
      <div className="topbar-planes" aria-hidden="true">
        <div className="topbar-planes-row">
          {[...row, ...row].map((glyph, i) => (
            <span key={i} className="topbar-plane" data-glyph={glyph}>
              <Glyph name={glyph} />
            </span>
          ))}
        </div>
      </div>
    </>
  )
}

const GREETINGS: Record<NonNullable<Season>, { glyph: GlyphName; text: string }> = {
  harvest: { glyph: 'leaf', text: 'Happy Thanksgiving, and safe travels this holiday.' },
  winter: { glyph: 'star', text: 'Happy holidays, and safe travels into the new year.' },
}

// A one-line seasonal note at the top of the reports screen. Nothing outside
// the season, or with the decorations off.
export function SeasonGreeting({ season = currentSeason() }: { season?: Season }) {
  if (!season) return null
  const { glyph, text } = GREETINGS[season]
  return (
    <p className="season-greeting">
      <span className="season-greeting-glyph" aria-hidden="true">
        <Glyph name={glyph} />
      </span>
      {text}
    </p>
  )
}

import React from 'react';

// Hand-drawn style line illustrations for the plan finder and the homepage
// sections. Everything is drawn in the theme blue (see plan-finder.css), so
// these follow --primary-color rather than carrying colors of their own.
//
// Stroked shapes carry pathLength=1 so the stylesheet can "draw" them in with
// a single dash offset, whatever their real length.

export type IllustrationName =
  | 'rings'
  | 'will'
  | 'house'
  | 'shield'
  | 'coins'
  | 'rattle'
  | 'heart'
  | 'people'
  | 'lock'
  | 'scales'
  | 'store'
  | 'book'
  | 'chat'
  | 'clipboard'
  | 'signpost'
  | 'seal';

const L = { pathLength: 1 };

const DRAWINGS: Record<IllustrationName, React.ReactNode> = {
  rings: (
    <>
      <ellipse className="ill-wash" cx="60" cy="100" rx="36" ry="6" />
      <circle className="ill-soft" cx="72" cy="72" r="20" />
      <g className="ill-ink">
        <circle {...L} cx="48" cy="68" r="22" />
        <circle {...L} cx="48" cy="68" r="16" />
        <circle {...L} cx="72" cy="72" r="20" />
        <circle {...L} cx="72" cy="72" r="14" />
        <path {...L} className="ill-fill" d="M41 40 L48 31 L55 40 L48 47 Z" />
        <path {...L} d="M41 40 H55" />
        <path {...L} className="ill-accent-line" d="M66 30 V38 M62 34 H70" />
      </g>
    </>
  ),
  will: (
    <>
      <path className="ill-wash" d="M34 30 H82 L96 44 V106 H34 Z" />
      <g className="ill-ink">
        <path {...L} className="ill-fill" d="M26 22 H76 L90 36 V98 H26 Z" />
        <path {...L} d="M76 22 V36 H90" />
        <path {...L} d="M36 46 H66 M36 56 H80 M36 66 H80 M36 76 H62" />
        <path {...L} className="ill-accent-line" d="M36 88 c4 -6 8 -6 10 0 s6 6 10 0 s6 -6 10 0" />
        <path {...L} className="ill-soft" d="M104 26 C88 38 78 58 74 84 C86 68 98 50 104 26 Z" />
        <path {...L} d="M104 26 L70 94" />
      </g>
    </>
  ),
  house: (
    <>
      <ellipse className="ill-wash" cx="60" cy="100" rx="44" ry="6" />
      <g className="ill-ink">
        <path {...L} className="ill-fill" d="M30 56 L60 30 L90 56 V98 H30 Z" />
        <path {...L} d="M20 62 L60 26 L100 62" />
        <path {...L} d="M78 40 V28 H86 V47" />
        <rect {...L} className="ill-accent" x="52" y="72" width="16" height="26" rx="2" />
        <rect {...L} className="ill-soft" x="35" y="64" width="12" height="12" />
        <rect {...L} className="ill-soft" x="73" y="64" width="12" height="12" />
        <path {...L} d="M41 64 V76 M35 70 H47 M79 64 V76 M73 70 H85" />
      </g>
    </>
  ),
  shield: (
    <>
      <ellipse className="ill-wash" cx="60" cy="108" rx="30" ry="5" />
      <g className="ill-ink">
        <path {...L} className="ill-fill" d="M60 18 L94 31 V58 C94 81 79 95 60 104 C41 95 26 81 26 58 V31 Z" />
        <path className="ill-wash" d="M60 28 L86 38 V58 C86 76 75 87 60 94 Z" />
        <path {...L} className="ill-accent-line thick" d="M45 60 L56 71 L77 47" />
      </g>
    </>
  ),
  coins: (
    <>
      <ellipse className="ill-wash" cx="62" cy="98" rx="42" ry="6" />
      <g className="ill-ink">
        <path {...L} className="ill-fill" d="M26 54 V86 A22 7 0 0 0 70 86 V54 Z" />
        <ellipse {...L} className="ill-fill" cx="48" cy="54" rx="22" ry="7" />
        <path {...L} d="M26 62 A22 7 0 0 0 70 62 M26 70 A22 7 0 0 0 70 70 M26 78 A22 7 0 0 0 70 78" />
        <circle {...L} className="ill-soft" cx="86" cy="74" r="17" />
        <circle {...L} cx="86" cy="74" r="12" />
        <path {...L} className="ill-accent-line" d="M90 68 c-2 -3 -9 -3 -9 1.5 s9 3 9 7.5 s-7 4.5 -9 1.5 M86 63 V85" />
      </g>
    </>
  ),
  rattle: (
    <>
      <ellipse className="ill-wash" cx="58" cy="104" rx="38" ry="5" />
      <g className="ill-ink">
        <path {...L} d="M54 60 L30 88 M61 66 L37 94" />
        <circle {...L} className="ill-fill" cx="31" cy="94" r="8" />
        <circle {...L} className="ill-fill" cx="70" cy="44" r="23" />
        <circle className="ill-soft" cx="70" cy="44" r="12" />
        <circle {...L} className="ill-accent" cx="64" cy="40" r="2.5" />
        <circle {...L} className="ill-accent" cx="76" cy="47" r="2.5" />
        <path {...L} className="ill-accent-line thick" d="M50 58 L62 70" />
        <path {...L} className="ill-accent-line" d="M100 22 L105 17 M102 34 H109 M90 14 V8" />
      </g>
    </>
  ),
  heart: (
    <>
      <path className="ill-wash" d="M66 102 C36 82 26 66 26 52 C26 38 36 30 48 30 C56 30 62 34 66 42 C70 34 76 30 84 30 C96 30 106 38 106 52 C106 66 96 82 66 102 Z" />
      <g className="ill-ink">
        <path {...L} className="ill-fill" d="M60 96 C30 76 20 60 20 46 C20 32 30 24 42 24 C50 24 56 28 60 36 C64 28 70 24 78 24 C90 24 100 32 100 46 C100 60 90 76 60 96 Z" />
        <path {...L} className="ill-accent-line thick" d="M28 56 H44 L50 44 L58 72 L66 38 L72 56 H92" />
      </g>
    </>
  ),
  people: (
    <>
      <ellipse className="ill-wash" cx="60" cy="100" rx="46" ry="5" />
      <g className="ill-ink">
        <path {...L} className="ill-fill" d="M22 98 V78 C22 62 32 54 44 54 C56 54 66 62 66 78 V98" />
        <circle {...L} className="ill-fill" cx="44" cy="36" r="12" />
        <path {...L} className="ill-soft" d="M66 98 V86 C66 76 73 70 82 70 C91 70 98 76 98 86 V98" />
        <circle {...L} className="ill-fill" cx="82" cy="57" r="9" />
        <path {...L} className="ill-accent-line" d="M58 76 C66 70 74 74 78 80" />
        <path {...L} d="M16 98 H104" />
      </g>
    </>
  ),
  lock: (
    <>
      <rect className="ill-wash" x="36" y="60" width="60" height="46" rx="8" />
      <g className="ill-ink">
        <path {...L} d="M42 54 V40 C42 28 50 20 60 20 C70 20 78 28 78 40 V54" />
        <rect {...L} className="ill-fill" x="30" y="54" width="60" height="46" rx="8" />
        <circle className="ill-accent" cx="60" cy="72" r="6" />
        <path {...L} className="ill-accent-line thick" d="M60 76 V88" />
      </g>
    </>
  ),
  scales: (
    <>
      <ellipse className="ill-wash" cx="60" cy="102" rx="36" ry="5" />
      <g className="ill-ink">
        <path {...L} d="M60 26 V96 M40 98 H80 M24 38 H96" />
        <circle {...L} className="ill-accent" cx="60" cy="26" r="4" />
        <path {...L} d="M24 38 L14 66 M24 38 L34 66 M96 38 L86 66 M96 38 L106 66" />
        <path {...L} className="ill-soft" d="M12 66 H36 C36 74 30 78 24 78 C18 78 12 74 12 66 Z" />
        <path {...L} className="ill-soft" d="M84 66 H108 C108 74 102 78 96 78 C90 78 84 74 84 66 Z" />
      </g>
    </>
  ),
  store: (
    <>
      <ellipse className="ill-wash" cx="60" cy="100" rx="48" ry="5" />
      <g className="ill-ink">
        <rect {...L} className="ill-fill" x="26" y="48" width="68" height="50" />
        <path {...L} className="ill-soft" d="M20 44 L28 24 H92 L100 44 Z" />
        <path {...L} d="M20 44 c0 7 13.3 7 13.3 0 c0 7 13.3 7 13.3 0 c0 7 13.3 7 13.3 0 c0 7 13.3 7 13.3 0 c0 7 13.3 7 13.3 0 c0 7 13.3 7 13.3 0" />
        <path {...L} d="M46.6 24 L44 44 M60 24 V44 M73.3 24 L76 44" />
        <rect {...L} className="ill-accent" x="34" y="66" width="16" height="32" rx="2" />
        <rect {...L} className="ill-soft" x="58" y="62" width="28" height="20" />
        <path {...L} d="M14 98 H106" />
      </g>
    </>
  ),
  book: (
    <>
      <path className="ill-wash" d="M26 98 C40 92 52 92 66 100 C80 92 92 92 106 98 V40 H26 Z" />
      <g className="ill-ink">
        <path {...L} className="ill-fill" d="M60 34 C48 26 32 26 20 30 V90 C32 86 48 86 60 94 Z" />
        <path {...L} className="ill-fill" d="M60 34 C72 26 88 26 100 30 V90 C88 86 72 86 60 94 Z" />
        <path {...L} d="M30 44 C38 42 44 42 50 44 M30 54 C38 52 44 52 50 54 M30 64 C38 62 44 62 50 64 M70 54 C76 52 82 52 90 54 M70 64 C76 62 82 62 90 64" />
        <path {...L} className="ill-accent" d="M76 28 V50 L80 46 L84 50 V28" />
      </g>
    </>
  ),
  chat: (
    <>
      <g className="ill-ink">
        <path {...L} className="ill-soft" d="M70 72 H94 Q100 72 100 78 V92 Q100 98 94 98 H92 V106 L84 98 H70 Q64 98 64 92 V78 Q64 72 70 72 Z" />
        <path {...L} className="ill-fill" d="M22 30 Q22 22 30 22 H78 Q86 22 86 30 V58 Q86 66 78 66 H44 L30 80 V66 Q22 66 22 58 Z" />
        <circle className="ill-accent" cx="40" cy="44" r="3.5" />
        <circle className="ill-accent" cx="54" cy="44" r="3.5" />
        <circle className="ill-accent" cx="68" cy="44" r="3.5" />
      </g>
    </>
  ),
  clipboard: (
    <>
      <rect className="ill-wash" x="36" y="30" width="60" height="76" rx="6" />
      <g className="ill-ink">
        <rect {...L} className="ill-fill" x="30" y="24" width="60" height="76" rx="6" />
        <rect {...L} className="ill-soft" x="46" y="17" width="28" height="13" rx="4" />
        <path {...L} className="ill-accent-line" d="M39 48 l5 5 l9 -10 M39 66 l5 5 l9 -10" />
        <path {...L} d="M60 48 H80 M60 66 H80 M60 84 H80" />
        <rect {...L} x="40" y="78" width="12" height="12" rx="2" />
      </g>
    </>
  ),
  signpost: (
    <>
      <ellipse className="ill-wash" cx="60" cy="102" rx="34" ry="5" />
      <g className="ill-ink">
        <path {...L} d="M60 18 V100" />
        <path {...L} className="ill-fill" d="M60 28 H92 L100 37 L92 46 H60 Z" />
        <path {...L} className="ill-soft" d="M60 54 H28 L20 63 L28 72 H60 Z" />
        <path {...L} className="ill-accent-line" d="M70 37 H86" />
        <path {...L} d="M34 63 H50" />
      </g>
    </>
  ),
  seal: (
    <>
      <path className="ill-wash" d="M36 28 H86 L98 40 V106 H36 Z" />
      <g className="ill-ink">
        <path {...L} className="ill-fill" d="M28 20 H80 L92 32 V100 H28 Z" />
        <path {...L} d="M80 20 V32 H92" />
        <path {...L} d="M38 44 H70 M38 54 H82 M38 64 H62" />
        <path {...L} className="ill-accent" d="M68 88 L63 108 L70 103 L75 110 L78 92 Z" />
        <circle {...L} className="ill-soft" cx="74" cy="82" r="12" />
        <path {...L} className="ill-accent-line" d="M69 82 l4 4 l7 -8" />
      </g>
    </>
  ),
};

interface IllustrationProps {
  name: IllustrationName;
  className?: string;
  /** Draw the strokes in on mount. Off for icons that should sit still. */
  animate?: boolean;
}

export const Illustration: React.FC<IllustrationProps> = ({ name, className = '', animate = true }) => (
  <svg
    className={`ill ${animate ? 'ill-draw' : ''} ${className}`}
    viewBox="0 0 120 120"
    aria-hidden="true"
    focusable="false"
  >
    {DRAWINGS[name]}
  </svg>
);

type ChevronDirection = 'left' | 'right' | 'down' | 'up';

const ROTATION: Record<ChevronDirection, number> = { right: 0, down: 90, left: 180, up: 270 };

/** Thin inline chevron, sized to the surrounding text. */
export const Chevron: React.FC<{ dir?: ChevronDirection; className?: string }> = ({ dir = 'right', className = '' }) => (
  <svg
    className={`gx-chevron ${className}`}
    viewBox="0 0 16 16"
    aria-hidden="true"
    focusable="false"
    style={{ transform: `rotate(${ROTATION[dir]}deg)` }}
  >
    <path d="M6 3 L11 8 L6 13" />
  </svg>
);

/** The tall, hairline chevron used to page through the plan finder. */
export const TallChevron: React.FC<{ dir: 'left' | 'right' }> = ({ dir }) => (
  <svg className="pf-tall-chevron" viewBox="0 0 24 48" aria-hidden="true" focusable="false">
    <path d={dir === 'right' ? 'M5 4 L19 24 L5 44' : 'M19 4 L5 24 L19 44'} />
  </svg>
);

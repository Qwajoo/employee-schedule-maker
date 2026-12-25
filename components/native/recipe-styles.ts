// The site's own visual recipe, written by the design stage and owned by the
// site's engineer from then on. PageRenderer links it in every page's <head>.
// The page's geometry is the platform's layout kit (app/frame.css); the site's
// look is this recipe and the styles its engineer writes. Rules that fetch,
// execute or cover the page are not allowed in it.
export const recipeStyles: string = ":root{--background:#FFD95A;--surface:#FFFFFF;--text:#1F2B3B;--accent:#2B4C7E;--on-accent:#FFFFFF;--secondary:#0F766E;--line:#2B4C7E33;--radius:14px;--radius-inner:8px;--grid-cell:#FFF3C4;} body{background:var(--background);color:var(--text);font-family:'Onest',system-ui,sans-serif;} h1,h2,h3{font-family:'Anybody','Onest',system-ui,sans-serif;font-weight:700;letter-spacing:-0.01em;} .esm-card{background:var(--surface);border-radius:var(--radius);} .esm-shift-cell{background:var(--grid-cell);} .esm-solved{background:var(--background);box-shadow:inset 0 -0.18em 0 0 #FFD95A;} a,button{transition:background-color .15s ease,color .15s ease,transform .15s ease;} @media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important;}}";

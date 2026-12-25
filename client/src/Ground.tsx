import { memo } from 'react'

export const Ground = memo(function Ground() {
  return (
    <svg aria-hidden="true" className="ground" viewBox="0 0 570 214" fill="none">
      <defs>
        <pattern id="crowd" width="16" height="9" patternUnits="userSpaceOnUse">
          <path d="M1 2h3m5 0h3M5 7h2m5 0h3" stroke="#6ca2a4" strokeWidth="2" />
          <path d="M8 6h2" stroke="#e6efbe" strokeWidth="2" />
        </pattern>
        <pattern id="lamps" width="7" height="7" patternUnits="userSpaceOnUse">
          <rect width="5" height="5" rx="1" fill="#f7ffd3" />
        </pattern>
        <g id="tower">
          <path
            d="M-9 110L-5 18H5l4 92M-5 23l11 12-12 13 13 14-14 14 15 14-16 14M6 23L-6 35 6 48-7 62 7 76-8 90l16 14"
            stroke="#719ca1"
            strokeWidth="2"
          />
          <rect
            x="-31"
            y="-10"
            width="62"
            height="34"
            rx="3"
            stroke="#8eb7bc"
            fill="url(#lamps)"
            strokeWidth="3"
          />
        </g>
        <linearGradient id="fade">
          <stop stopColor="#082934" />
          <stop offset="1" stopColor="#082934" stopOpacity="0" />
        </linearGradient>
      </defs>
      <circle cx="379" cy="76" r="51" fill="#ffe69a" />
      <path
        d="M0 144L82 98l25 6 80-41 30 13 35-8 70 31 46-25 20 6 58-30 79 39 45-23v148H0Z"
        fill="#11414c"
      />
      <path d="M80 144L207 93l31 9 36-25 76 33 74-30 48 12 98-40v162H80Z" fill="#195665" />
      <g stroke="#53858c" strokeWidth="2">
        <path d="M214 38h52m-32 8h52m143-21h39m-22 6h41" />
      </g>
      <use href="#tower" transform="translate(174 49) rotate(-9) scale(.78)" />
      <use href="#tower" transform="translate(505 40) rotate(10)" />
      <path d="M20 145Q295 75 570 112V214H20Z" fill="#102f40" />
      <path d="M22 150Q295 81 570 118v63H22Z" fill="url(#crowd)" opacity=".72" />
      <path d="M20 145Q295 75 570 112" stroke="#96bcc3" strokeWidth="3" />
      <path d="M20 163Q295 93 570 130" stroke="#0c3845" strokeWidth="6" />
      <path d="M20 163Q295 93 570 130" stroke="#67a8af" />
      <ellipse cx="374" cy="232" rx="327" ry="88" fill="#156557" stroke="#062f3b" strokeWidth="8" />
      <ellipse cx="374" cy="232" rx="288" ry="78" stroke="#aadd9b" strokeWidth="2" />
      <ellipse cx="374" cy="228" rx="214" ry="61" fill="#1c765b" />
      <ellipse
        cx="374"
        cy="225"
        rx="157"
        ry="43"
        fill="#238562"
        stroke="#b0db8b"
        strokeDasharray="6 6"
        strokeWidth="1.5"
      />
      <path d="M321 214l52-23h37l-42 23" fill="#d7c587" />
      <path
        d="M355 196h55m-79 13h57m-3-18v-10m5 10v-10m5 10v-10m-11 0h12"
        stroke="#fffadf"
        strokeWidth="2"
      />
      <path d="M0 0h145v214H0z" fill="url(#fade)" />
    </svg>
  )
})

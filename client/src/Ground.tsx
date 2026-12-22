export function Ground() {
  return (
    <svg
      aria-hidden="true"
      className="absolute inset-x-0 bottom-0 w-full"
      viewBox="0 0 440 145"
      fill="none"
    >
      <defs>
        <pattern id="seats" width="8" height="6" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1" fill="#9ad0a2" opacity=".45" />
        </pattern>
        <pattern id="lights" width="5" height="5" patternUnits="userSpaceOnUse">
          <rect x="1" y="1" width="3" height="3" fill="#ebffcc" />
        </pattern>
      </defs>
      <circle cx="366" cy="58" r="25" fill="#d9f9a3" />
      <path d="M250 83l44-23 14 9 45-15 21 8 66-23v80H250z" fill="#217261" />
      <g stroke="#79a796" strokeWidth="2">
        <path d="M303 90V47m108 40V31" />
        <rect
          transform="rotate(-9 303 42)"
          x="288"
          y="32"
          width="30"
          height="15"
          fill="url(#lights)"
        />
        <rect
          transform="rotate(10 411 26)"
          x="396"
          y="16"
          width="30"
          height="15"
          fill="url(#lights)"
        />
      </g>
      <path d="M219 96Q306 60 440 79v66H219z" fill="#0c4139" />
      <path d="M219 96Q306 60 440 79v35H219z" fill="url(#seats)" />
      <ellipse cx="368" cy="145" rx="164" ry="46" fill="#34805a" stroke="#80bb84" strokeWidth="3" />
      <ellipse cx="368" cy="145" rx="141" ry="38" stroke="#d7f9a7" opacity=".8" />
      <ellipse cx="368" cy="145" rx="79" ry="24" stroke="#d7f9a7" strokeDasharray="4 4" />
      <path d="M326 145l26-15h23l-17 15" fill="#dccda2" />
      <path d="M360 133v-9m4 9v-9m4 9v-9" stroke="#fff9e8" strokeWidth="2" />
    </svg>
  )
}

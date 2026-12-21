<template>
  <svg viewBox="0 0 540 180" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="pond-fins" x1="0" x2="1" y1="0" y2=".6">
        <stop stop-color="#f8c478" />
        <stop offset="1" stop-color="#ff7b44" />
      </linearGradient>
      <linearGradient id="pond-scales" x1=".2" x2=".9" y1="0" y2=".5">
        <stop stop-color="#fff9dc" />
        <stop offset="1" stop-color="#fffdf5" />
      </linearGradient>
      <g id="pond-koi">
        <path
          d="M8 11C-18 18 -15 41 -28 48C-9 48 10 36 16 20C-1 52 23 64 21 75C41 50 25 23 21 9"
          fill="url(#pond-fins)"
        />
        <path
          d="M11 15Q-1 38 -15 42M15 12Q9 38 22 63"
          stroke="#ffdfa8"
          stroke-width="2"
        />
        <path
          d="M62 -8Q46 -40 75 -47Q74 -24 89 -17M70 24Q80 53 56 51Q67 35 49 18"
          fill="url(#pond-fins)"
        />
        <path
          d="M10 14C23 -2 43 -27 78 -25C103 -25 121 -11 119 5C117 26 98 33 78 31C48 29 24 9 14 21Z"
          fill="url(#pond-scales)"
        />
        <path
          d="M40 -13Q63 -31 91 -23C72 -12 88 -3 70 4C52 7 55 -9 40 -13ZM98 -14C104 -20 121 -2 119 6C116 5 107 13 96 7Q86 -3 98 -14ZM18 6C28 -3 32 13 42 10Q57 11 57 26Q32 13 15 19Z"
          fill="#ff8948"
        />
        <path d="M39 4Q29 -13 54 -24Q53 -9 67 -7" fill="#ffb05a" />
        <circle cx="104" cy="-8" r="4" fill="#fff" />
        <circle cx="105" cy="-8" r="2.6" fill="#203f44" />
        <circle cx="105" cy="17" r="3" fill="#203f44" />
        <path
          d="M117 6Q130 4 130 -4M116 10Q128 11 129 19"
          stroke="#f59a50"
          stroke-width="1.7"
          stroke-linecap="round"
        />
      </g>
      <g id="pond-leaf">
        <path d="M1 0L41 -12A44 26 -9 1 0 44 -6Z" fill="currentColor" />
        <path
          d="M0 0L-31 -11M0 0L-27 20M0 0L21 15M0 0L6 -21"
          stroke="#e4ffda"
          stroke-opacity=".36"
          stroke-width="1.4"
        />
      </g>
    </defs>
    <path
      d="M86 187C183 151 143 77 254 64C359 48 367 -30 530 -23L572 200"
      fill="#37bb9d"
      fill-opacity=".08"
    />
    <g stroke="#fff" stroke-width="1.7" opacity=".8">
      <ellipse
        cx="283"
        cy="95"
        rx="203"
        ry="69"
        transform="rotate(-12 283 95)"
      />
      <ellipse
        cx="283"
        cy="95"
        rx="166"
        ry="55"
        transform="rotate(-12 283 95)"
      />
      <ellipse cx="454" cy="26" rx="46" ry="18" />
      <ellipse cx="454" cy="26" rx="62" ry="26" />
    </g>
    <use
      href="#pond-leaf"
      color="#83c9a7"
      transform="translate(428 12) rotate(22) scale(1.45)"
    />
    <use
      href="#pond-leaf"
      color="#41a88b"
      transform="translate(493 19) rotate(158)"
    />
    <use
      href="#pond-leaf"
      color="#8dceb1"
      transform="translate(133 168) rotate(-28)"
    />
    <use
      href="#pond-leaf"
      color="#399d88"
      transform="translate(53 179) scale(1.23)"
    />
    <use
      href="#pond-leaf"
      color="#5cb894"
      transform="translate(542 152) rotate(210) scale(1.38)"
    />
    <use
      href="#pond-koi"
      transform="translate(161 94) rotate(-30) scale(1.29)"
    />
    <use
      href="#pond-koi"
      transform="translate(406 104) rotate(165) scale(.77)"
    />
    <g fill="#fff6e2">
      <path
        d="M451 34Q426 38 418 20Q438 17 451 34M451 34Q430 26 448 2Q464 23 451 34M451 34Q461 12 482 17Q477 37 451 34"
      />
      <circle cx="450" cy="31" r="6" fill="#ffb253" />
    </g>
    <g fill="#fff" opacity=".84">
      <circle cx="331" cy="16" r="5" />
      <circle cx="343" cy="26" r="3" />
      <circle cx="291" cy="144" r="4" />
      <circle cx="272" cy="152" r="6" />
      <circle cx="146" cy="45" r="4" />
      <circle cx="350" cy="72" r="7" />
    </g>
  </svg>
</template>

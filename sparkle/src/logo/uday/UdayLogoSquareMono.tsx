import type { SVGProps } from "react";
import * as React from "react";

const SvgUdayLogoSquareMono = (props: SVGProps<SVGSVGElement>) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="1em"
    height="1em"
    fill="none"
    viewBox="0 0 1024 1024"
    {...props}
  >
    <mask
      id="uday-cut-sqm"
      maskUnits="userSpaceOnUse"
      x="0"
      y="0"
      width="1024"
      height="1024"
    >
      <rect width="1024" height="1024" fill="white" />
      <path
        d="M364 573H660"
        stroke="black"
        stroke-width="58"
        stroke-linecap="round"
      />
      <path
        d="M427 650H597"
        stroke="black"
        stroke-width="46"
        stroke-linecap="round"
      />
    </mask>
    <g mask="url(#uday-cut-sqm)">
      <path d="M497 202H527V270H497V202Z" fill="currentColor" />
      <path d="M343 279L365 257L415 307L393 329L343 279Z" fill="currentColor" />
      <path d="M659 257L681 279L631 329L609 307L659 257Z" fill="currentColor" />
      <path
        d="M286 536C286 409 384 312 512 312C640 312 738 409 738 536H286Z"
        fill="currentColor"
      />
      <path
        d="M240 552H382V598C382 675 433 727 512 727C591 727 642 675 642 598V552H784V603C784 759 673 864 512 864C351 864 240 759 240 603V552Z"
        fill="currentColor"
      />
    </g>
  </svg>
);
export default SvgUdayLogoSquareMono;

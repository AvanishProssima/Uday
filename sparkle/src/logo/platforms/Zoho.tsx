import type { SVGProps } from "react";
import * as React from "react";

// Simplified geometric Z mark in Zoho brand red (#E42527) — stands in for
// the official wordmark on the sign-in screen. Swap for the official asset
// if brand review requires it.
const SvgZoho = (props: SVGProps<SVGSVGElement>) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="1em"
    height="1em"
    fill="none"
    viewBox="0 0 24 24"
    {...props}
  >
    <path fill="#E42527" d="M4 4h16v3.6l-8.4 8.8H20V20H4v-3.6l8.4-8.8H4V4z" />
  </svg>
);
export default SvgZoho;

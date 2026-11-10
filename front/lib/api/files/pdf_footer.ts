// 16x16 inline version of public/static/landing/logos/uday/Uday_LogoSquare.svg.
// Inlined to avoid bundler-dependent __dirname / cwd path resolution across
// front (Next.js standalone) and front-api (esbuild bundle).
// 16x16 inline version of public/static/landing/logos/uday/Uday_LogoSquare.svg.
// Inlined to avoid bundler-dependent __dirname / cwd path resolution across
// front (Next.js standalone) and front-api (esbuild bundle).
const logoSvg = `<svg width="16" height="16" viewBox="0 0 1024 1024" fill="none" xmlns="http://www.w3.org/2000/svg">
<rect width="1024" height="1024" rx="236" fill="#0A66C2"/>
<path d="M286 536C286 409 384 312 512 312C640 312 738 409 738 536H286Z" fill="#FFFFFF"/>
<path d="M497 202H527V270H497V202Z" fill="#FFFFFF"/>
<path d="M343 279L365 257L415 307L393 329L343 279Z" fill="#FFFFFF"/>
<path d="M659 257L681 279L631 329L609 307L659 257Z" fill="#FFFFFF"/>
<path d="M240 552H382V598C382 675 433 727 512 727C591 727 642 675 642 598V552H784V603C784 759 673 864 512 864C351 864 240 759 240 603V552Z" fill="#FFFFFF"/>
<path d="M364 573H660" stroke="#0A66C2" stroke-width="58" stroke-linecap="round"/>
<path d="M427 650H597" stroke="#0A66C2" stroke-width="46" stroke-linecap="round"/>
</svg>`;

export const PDF_FOOTER_HTML = `<!DOCTYPE html>
<html>
<head>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      font-size: 10px;
      color: #6B7280;
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      display: flex;
      justify-content: center;
      align-items: center;
      -webkit-print-color-adjust: exact;
    }
    .footer-content {
      display: flex;
      align-items: center;
      gap: 6px;
    }
  </style>
</head>
<body>
  <div class="footer-content">
    ${logoSvg}
    <span>Created with Uday</span>
  </div>
</body>
</html>`;

"use client";

import { appendUTMParams } from "@app/lib/utils/utm";
import type { RegularButtonProps } from "@uday-tt/sparkle";
import { Button } from "@uday-tt/sparkle";

interface UTMButtonProps extends Omit<RegularButtonProps, "href"> {
  href?: string;
}

const UTMButton = ({ href, ...props }: UTMButtonProps) => {
  const finalHref =
    href && !href.startsWith("http") && !href.startsWith("mailto:")
      ? appendUTMParams(href)
      : href;

  return <Button href={finalHref} {...props} />;
};

export default UTMButton;

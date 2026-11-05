import {
  UdayLogoSquare,
  UdayLogoSquareGray,
  UdayLogoSquareMono,
  UdayLogoSquareMonoWhite,
} from "@sparkle/logo/uday";
import React from "react";

type SpinnerBrandSizeType = (typeof SPINNER_BRAND_SIZES)[number];
const SPINNER_BRAND_SIZES = ["xs", "sm", "md", "lg", "xl", "2xl"] as const;

type SpinnerBrandVariantType = (typeof SPINNER_BRAND_VARIANTS)[number];
const SPINNER_BRAND_VARIANTS = [
  "mono",
  "mono-white",
  "colored",
  "colored-gray",
] as const;

export interface SpinnerBrandProps {
  size?: SpinnerBrandSizeType;
  variant?: SpinnerBrandVariantType;
  speed?: number;
}

const pxSizeClasses: Record<SpinnerBrandSizeType, number> = {
  xs: 16,
  sm: 20,
  md: 24,
  lg: 32,
  xl: 128,
  "2xl": 192,
};

const SpinnerBrand: React.FC<SpinnerBrandProps> = ({
  size = "md",
  variant = "mono",
  speed = 0.4,
}) => {
  const fullSize = pxSizeClasses[size];
  const Logo =
    variant === "colored"
      ? UdayLogoSquare
      : variant === "colored-gray"
        ? UdayLogoSquareGray
        : variant === "mono-white"
          ? UdayLogoSquareMonoWhite
          : UdayLogoSquareMono;

  return (
    <div
      className="animate-spin"
      style={{
        width: `${fullSize}px`,
        height: `${fullSize}px`,
        animationDuration: `${1 / Math.max(speed, 0.01)}s`,
      }}
    >
      <Logo width={fullSize} height={fullSize} />
    </div>
  );
};

export { SpinnerBrand };

import type { Meta, StoryObj } from "@storybook/react";
import React from "react";

import { Div3D, Hover3D } from "..";
import {
  UdayLogo,
  UdayLogoGray,
  UdayLogoLayer1,
  UdayLogoLayer2,
  UdayLogoSquare,
  UdayLogoSquareGray,
  UdayLogoSquareLayer1,
  UdayLogoSquareLayer2,
  UdayLogoSquareWhite,
  UdayLogoWhite,
} from "../logo/uday";

const meta = {
  title: "Assets/Logo",
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component: `The Uday logo assets (\`@sparkle/logo/uday\`): wordmark and square marks, including white, gray, and layered variants for 3D/parallax treatments. Import the variant that suits the background and context rather than recreating the mark. Reach for **UdayLogoWhite** / **UdayLogoSquareWhite** on dark surfaces.`,
      },
    },
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const gridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))",
  gap: "48px 16px",
};
const itemStyle = {
  marginTop: "12px",
  textOverflow: "ellipsis",
  overflow: "hidden",
  whiteSpace: "nowrap",
  textAlign: "left",
  width: "100%",
};

export const UdayLogos: Story = {
  render: () => (
    <>
      <div style={gridStyle}>
        <div className="p-6">
          <UdayLogo className="h-8 w-32" />
          <div style={itemStyle as React.CSSProperties} className="text-sm">
            UdayLogo
          </div>
        </div>
        <div className="p-6">
          <UdayLogoGray className="h-8 w-32" />
          <div style={itemStyle as React.CSSProperties} className="text-sm">
            UdayLogoGray
          </div>
        </div>
        <div className="bg-primary-800 p-6">
          <UdayLogoWhite className="h-8 w-32" />
          <div
            style={itemStyle as React.CSSProperties}
            className="text-sm text-white"
          >
            UdayLogoWhite
          </div>
        </div>
      </div>

      <div style={gridStyle}>
        <div className="p-6">
          <UdayLogoSquare className="h-16 w-16" />
          <div style={itemStyle as React.CSSProperties} className="text-sm">
            UdayLogoSquare
          </div>
        </div>
        <div className="p-6">
          <UdayLogoSquareGray className="h-16 w-16" />
          <div style={itemStyle as React.CSSProperties} className="text-sm">
            UdayLogoSquareGray
          </div>
        </div>
        <div className="bg-primary-800 p-6">
          <UdayLogoSquareWhite className="h-16 w-16" />
          <div
            style={itemStyle as React.CSSProperties}
            className="text-sm text-white"
          >
            UdayLogoWhite
          </div>
        </div>
      </div>

      <div style={gridStyle}>
        <div className="p-6">
          <Hover3D className="relative h-8 w-32">
            <Div3D depth={0} className="h-8 w-32">
              <UdayLogoLayer1 className="h-8 w-32" />
            </Div3D>
            <Div3D depth={25} className="absolute top-0">
              <UdayLogoLayer2 className="h-8 w-32" />
            </Div3D>
          </Hover3D>
          <div style={itemStyle as React.CSSProperties} className="text-sm">
            Horizontal Hover3D
          </div>
        </div>
        <div className="p-6">
          <Hover3D className="relative h-16 w-16">
            <Div3D depth={0} className="h-16 w-16">
              <UdayLogoSquareLayer1 className="h-16 w-16" />
            </Div3D>
            <Div3D depth={25} className="absolute top-0">
              <UdayLogoSquareLayer2 className="h-16 w-16" />
            </Div3D>
          </Hover3D>
          <div style={itemStyle as React.CSSProperties} className="text-sm">
            Square Hover3D
          </div>
        </div>
      </div>
    </>
  ),
};

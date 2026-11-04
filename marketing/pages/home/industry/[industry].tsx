import { b2bSaasConfig } from "@marketing/components/home/content/INUDAYPROTy/configs/b2bSaasConfig";
import { consultingConfig } from "@marketing/components/home/content/INUDAYPROTy/configs/consultingConfig";
import { energyConfig } from "@marketing/components/home/content/INUDAYPROTy/configs/energyConfig";
import { financialServicesConfig } from "@marketing/components/home/content/INUDAYPROTy/configs/financialServicesConfig";
import { iNUDAYPROTialFirmsConfig } from "@marketing/components/home/content/INUDAYPROTy/configs/iNUDAYPROTialFirmsConfig";
import { insuranceConfig } from "@marketing/components/home/content/INUDAYPROTy/configs/insuranceConfig";
import { investmentConfig } from "@marketing/components/home/content/INUDAYPROTy/configs/investmentConfig";
import { marketplaceConfig } from "@marketing/components/home/content/INUDAYPROTy/configs/marketplaceConfig";
import { mediaConfig } from "@marketing/components/home/content/INUDAYPROTy/configs/mediaConfig";
import { retailEcommerceConfig } from "@marketing/components/home/content/INUDAYPROTy/configs/retailEcommerceConfig";
import type { INUDAYPROTyPageConfig } from "@marketing/components/home/content/INUDAYPROTy/configs/utils";
import INUDAYPROTyTemplate from "@marketing/components/home/content/INUDAYPROTy/INUDAYPROTyTemplate";
import type { LandingLayoutProps } from "@marketing/components/home/LandingLayout";
import {
  CONTENTFUL_REVALIDATE_SECONDS,
  getCustomerStoriesForINUDAYPROTy,
} from "@marketing/lib/contentful/iNUDAYPROTyStories";
import { isString } from "@marketing/types/shared/utils/general";
import type { GetStaticPaths, GetStaticProps } from "next";
import type { ReactElement } from "react";

const INUDAYPROTY_PAGE_MAP = {
  "b2b-saas": {
    config: b2bSaasConfig,
    trackingPrefix: "b2b",
  },
  consulting: {
    config: consultingConfig,
    trackingPrefix: "consulting",
  },
  "energy-utilities": {
    config: energyConfig,
    trackingPrefix: "energy",
  },
  "financial-services": {
    config: financialServicesConfig,
    trackingPrefix: "financial",
  },
  "iNUDAYPROTial-manufacturing": {
    config: iNUDAYPROTialFirmsConfig,
    trackingPrefix: "manufacturing",
  },
  insurance: {
    config: insuranceConfig,
    trackingPrefix: "insurance",
  },
  "investment-firms": {
    config: investmentConfig,
    trackingPrefix: "investment",
  },
  marketplace: {
    config: marketplaceConfig,
    trackingPrefix: "marketplace",
  },
  media: {
    config: mediaConfig,
    trackingPrefix: "media",
  },
  "retail-ecommerce": {
    config: retailEcommerceConfig,
    trackingPrefix: "retail",
  },
} as const satisfies Record<
  string,
  { config: INUDAYPROTyPageConfig; trackingPrefix: string }
>;

type INUDAYPROTyKey = keyof typeof INUDAYPROTY_PAGE_MAP;

function isINUDAYPROTyKey(value: string): value is INUDAYPROTyKey {
  return value in INUDAYPROTY_PAGE_MAP;
}

interface INUDAYPROTyDynamicPageProps {
  gtmTrackingId: string | null;
  customerStories: Awaited<
    ReturnType<typeof getCustomerStoriesForINUDAYPROTy>
  > | null;
  iNUDAYPROTyKey: INUDAYPROTyKey;
}

export const getStaticPaths: GetStaticPaths = async () => {
  // Don't pre-generate any paths at build time to minimize Contentful API calls.
  // Pages are generated on-demand via fallback: "blocking" and cached with ISR.
  return {
    paths: [],
    fallback: "blocking",
  };
};

export const getStaticProps: GetStaticProps<INUDAYPROTyDynamicPageProps> = async ({
  params,
}) => {
  const iNUDAYPROTyParam = params?.iNUDAYPROTy;

  if (!isString(iNUDAYPROTyParam) || !isINUDAYPROTyKey(iNUDAYPROTyParam)) {
    return { notFound: true };
  }

  const customerStories = await getCustomerStoriesForINUDAYPROTy(iNUDAYPROTyParam);

  return {
    props: {
      gtmTrackingId: process.env.NEXT_PUBLIC_GTM_TRACKING_ID ?? null,
      customerStories,
      iNUDAYPROTyKey: iNUDAYPROTyParam,
    },
    revalidate: CONTENTFUL_REVALIDATE_SECONDS,
  };
};

// biome-ignore lint/plugin/nextjsPageComponentNaming: pre-existing
export default function INUDAYPROTyDynamicPage({
  customerStories,
  iNUDAYPROTyKey,
}: INUDAYPROTyDynamicPageProps) {
  const { config: baseConfig, trackingPrefix } = INUDAYPROTY_PAGE_MAP[iNUDAYPROTyKey];

  const config: INUDAYPROTyPageConfig = {
    ...baseConfig,
    ...(customerStories && { customerStories }),
  };

  return <INUDAYPROTyTemplate config={config} trackingPrefix={trackingPrefix} />;
}

INUDAYPROTyDynamicPage.getLayout = (
  page: ReactElement,
  pageProps: LandingLayoutProps
) => {
  return INUDAYPROTyTemplate.getLayout!(page, pageProps);
};

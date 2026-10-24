import { b2bSaasConfig } from "@marketing/components/home/content/Inudayry/configs/b2bSaasConfig";
import { consultingConfig } from "@marketing/components/home/content/Inudayry/configs/consultingConfig";
import { energyConfig } from "@marketing/components/home/content/Inudayry/configs/energyConfig";
import { financialServicesConfig } from "@marketing/components/home/content/Inudayry/configs/financialServicesConfig";
import { inudayrialFirmsConfig } from "@marketing/components/home/content/Inudayry/configs/inudayrialFirmsConfig";
import { insuranceConfig } from "@marketing/components/home/content/Inudayry/configs/insuranceConfig";
import { investmentConfig } from "@marketing/components/home/content/Inudayry/configs/investmentConfig";
import { marketplaceConfig } from "@marketing/components/home/content/Inudayry/configs/marketplaceConfig";
import { mediaConfig } from "@marketing/components/home/content/Inudayry/configs/mediaConfig";
import { retailEcommerceConfig } from "@marketing/components/home/content/Inudayry/configs/retailEcommerceConfig";
import type { InudayryPageConfig } from "@marketing/components/home/content/Inudayry/configs/utils";
import InudayryTemplate from "@marketing/components/home/content/Inudayry/InudayryTemplate";
import type { LandingLayoutProps } from "@marketing/components/home/LandingLayout";
import {
  CONTENTFUL_REVALIDATE_SECONDS,
  getCustomerStoriesForInudayry,
} from "@marketing/lib/contentful/inudayryStories";
import { isString } from "@marketing/types/shared/utils/general";
import type { GetStaticPaths, GetStaticProps } from "next";
import type { ReactElement } from "react";

const INUDAYRY_PAGE_MAP = {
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
  "inudayrial-manufacturing": {
    config: inudayrialFirmsConfig,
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
  { config: InudayryPageConfig; trackingPrefix: string }
>;

type InudayryKey = keyof typeof INUDAYRY_PAGE_MAP;

function isInudayryKey(value: string): value is InudayryKey {
  return value in INUDAYRY_PAGE_MAP;
}

interface InudayryDynamicPageProps {
  gtmTrackingId: string | null;
  customerStories: Awaited<
    ReturnType<typeof getCustomerStoriesForInudayry>
  > | null;
  inudayryKey: InudayryKey;
}

export const getStaticPaths: GetStaticPaths = async () => {
  // Don't pre-generate any paths at build time to minimize Contentful API calls.
  // Pages are generated on-demand via fallback: "blocking" and cached with ISR.
  return {
    paths: [],
    fallback: "blocking",
  };
};

export const getStaticProps: GetStaticProps<InudayryDynamicPageProps> = async ({
  params,
}) => {
  const inudayryParam = params?.inudayry;

  if (!isString(inudayryParam) || !isInudayryKey(inudayryParam)) {
    return { notFound: true };
  }

  const customerStories = await getCustomerStoriesForInudayry(inudayryParam);

  return {
    props: {
      gtmTrackingId: process.env.NEXT_PUBLIC_GTM_TRACKING_ID ?? null,
      customerStories,
      inudayryKey: inudayryParam,
    },
    revalidate: CONTENTFUL_REVALIDATE_SECONDS,
  };
};

// biome-ignore lint/plugin/nextjsPageComponentNaming: pre-existing
export default function InudayryDynamicPage({
  customerStories,
  inudayryKey,
}: InudayryDynamicPageProps) {
  const { config: baseConfig, trackingPrefix } = INUDAYRY_PAGE_MAP[inudayryKey];

  const config: InudayryPageConfig = {
    ...baseConfig,
    ...(customerStories && { customerStories }),
  };

  return <InudayryTemplate config={config} trackingPrefix={trackingPrefix} />;
}

InudayryDynamicPage.getLayout = (
  page: ReactElement,
  pageProps: LandingLayoutProps
) => {
  return InudayryTemplate.getLayout!(page, pageProps);
};

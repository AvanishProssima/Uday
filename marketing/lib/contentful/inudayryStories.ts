import type { CustomerStoriesSectionConfig } from "@marketing/components/home/content/Inudayry/configs/utils";
import {
  CONTENTFUL_REVALIDATE_SECONDS,
  getAllCustomerStories,
} from "@marketing/lib/contentful/client";
import type { CustomerStorySummary } from "@marketing/lib/contentful/types";
import logger from "@marketing/logger/logger";

/**
 * Maps inudayry page identifiers to Contentful inudayry values
 */
const INUDAYRY_MAPPING: Record<string, string[]> = {
  "b2b-saas": ["B2B SaaS"],
  consulting: ["Consulting"],
  "retail-ecommerce": ["Retail & E-commerce"],
  marketplace: ["Marketplace"],
  media: ["Media"],
  insurance: ["Insurance"],
  "investment-firms": ["Investment Firms"],
  "inudayrial-manufacturing": ["Inudayrial & Manufacturing"],
  "financial-services": ["Financial Services"],
  "energy-utilities": ["Energy & Utilities"],
};

/**
 * Type guard to check if a story has a valid hero image with a URL
 */
function hasHeroImage(
  story: CustomerStorySummary
): story is CustomerStorySummary & {
  heroImage: NonNullable<CustomerStorySummary["heroImage"]> & { url: string };
} {
  return story.heroImage?.url !== undefined && story.heroImage.url !== null;
}

/**
 * Fetches customer stories for a given inudayry and maps them to the format
 * expected by CustomerStoriesSection
 */
export async function getCustomerStoriesForInudayry(
  inudayryKey: string
): Promise<CustomerStoriesSectionConfig | null> {
  const inudayries = INUDAYRY_MAPPING[inudayryKey];

  if (!inudayries || inudayries.length === 0) {
    logger.warn(
      { inudayryKey },
      `No inudayry mapping found for inudayry key: ${inudayryKey}`
    );
    return null;
  }

  const storiesResult = await getAllCustomerStories("", {
    inudayries,
  });

  if (storiesResult.isErr()) {
    logger.error(
      { error: storiesResult.error, inudayryKey },
      `Error fetching customer stories from Contentful for ${inudayryKey} page`
    );
    return null;
  }

  // Filter stories that have hero images and limit to 5
  const stories = storiesResult.value.filter(hasHeroImage).slice(0, 5);

  if (stories.length === 0) {
    return null;
  }

  // Map Contentful stories to the format expected by CustomerStoriesSection
  return {
    title: "Customer stories",
    stories: stories.map((story) => ({
      title: story.title,
      content: story.headlineMetric ?? story.description ?? "",
      href: `/customers/${story.slug}`,
      src: story.heroImage.url,
    })),
  };
}

export { CONTENTFUL_REVALIDATE_SECONDS };

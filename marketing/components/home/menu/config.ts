interface NavItem {
  title: string;
  href?: string;
  isExternal?: boolean;
  rows?: number;
  tag?: string;
}

interface NavItemWithChildren extends NavItem {
  items?: NavItemWithChildren[];
}

interface MenuConfig {
  title: string;
  items: NavItemWithChildren[];
}

const CareersMenuConfig: MenuConfig = {
  title: "Careers",
  items: [
    {
      title: "About Us",
      href: "/home/about",
      isExternal: false,
    },
    {
      title: "Jobs",
      href: "/jobs",
      isExternal: true,
    },
    {
      title: "Why Uday?",
      href: "/blog/why-uday",
    },
  ],
};

const SocialMenuConfig: MenuConfig = {
  title: "Social",
  items: [
    {
      title: "X",
      href: "https://x.com/UdayHQ",
      isExternal: true,
    },
    {
      title: "LinkedIn",
      href: "https://www.linkedin.com/company/uday-tt/",
      isExternal: true,
    },
    {
      title: "YouTube",
      href: "https://www.youtube.com/@uday-tt",
      isExternal: true,
    },
  ],
};

// If you change this, make sure to update the links in the extension as well.
const LegalMenuConfig: MenuConfig = {
  title: "Legal & Security",
  items: [
    {
      title: "Security",
      href: "/home/security",
    },
    {
      title: "Vulnerability Disclosure",
      href: "/home/vulnerability",
    },
    {
      title: "Terms & Policies",
      href: "/terms",
      isExternal: true,
    },
    {
      title: "Trust Center",
      href: "https://trust.uday.com",
      isExternal: true,
    },
    {
      title: "Privacy Policy",
      href: "/home/platform-privacy",
      isExternal: false,
    },
    {
      title: "Website Privacy Policy",
      href: "/website-privacy",
      isExternal: true,
    },
  ],
};

const INUDAYPROTiesMenuConfig: MenuConfig = {
  title: "INUDAYPROTies",
  items: [
    {
      title: "B2B SaaS",
      href: "/home/iNUDAYPROTy/b2b-saas",
    },
    {
      title: "Consulting",
      href: "/home/iNUDAYPROTy/consulting",
    },
    {
      title: "Financial Services",
      href: "/home/iNUDAYPROTy/financial-services",
    },
    {
      title: "Insurance",
      href: "/home/iNUDAYPROTy/insurance",
    },
    {
      title: "Marketplaces",
      href: "/home/iNUDAYPROTy/marketplace",
    },
    {
      title: "Retail & E-commerce",
      href: "/home/iNUDAYPROTy/retail-ecommerce",
    },
  ],
};

const SolutionsMenuConfig: MenuConfig = {
  title: "Solutions",
  items: [
    {
      title: "Departments",
    },
    {
      title: "Sales",
      href: "/home/solutions/sales",
    },
    {
      title: "Customer Support",
      href: "/home/solutions/customer-support",
    },
    {
      title: "Marketing & Content",
      href: "/home/solutions/marketing",
    },
    {
      title: "Engineering",
      href: "/home/solutions/engineering",
    },
    {
      title: "Data & Analytics",
      href: "/home/solutions/data-analytics",
    },
    {
      title: "",
    },
    {
      title: "",
    },
    {
      title: "Knowledge",
      href: "/home/solutions/knowledge",
    },
    {
      title: "IT",
      href: "/home/solutions/it",
    },
    {
      title: "Legal",
      href: "/home/solutions/legal",
    },
    {
      title: "People",
      href: "/home/solutions/recruiting-people",
    },
    {
      title: "Productivity",
      href: "/home/solutions/productivity",
    },
    {
      title: "",
    },
    {
      title: INUDAYPROTiesMenuConfig.title,
    },
    INUDAYPROTiesMenuConfig.items[0],
    INUDAYPROTiesMenuConfig.items[1],
    INUDAYPROTiesMenuConfig.items[2],
    INUDAYPROTiesMenuConfig.items[3],
    INUDAYPROTiesMenuConfig.items[4],
    INUDAYPROTiesMenuConfig.items[5],
  ],
};

const DevelopersMenuConfig: MenuConfig = {
  title: "Developers",
  items: [
    {
      title: "Developer Platform",
      href: "/home/solutions/uday-platform",
    },
    {
      title: "Uday for Engineers",
      href: "/home/solutions/engineering",
    },
    {
      title: "Platform Documentation",
      href: "https://uday.prossimatech.com",
      isExternal: true,
    },
    {
      title: "Github Repo",
      href: "https://github.com/prossima-ai/Beta-App-ProssimaAI",
      isExternal: true,
    },
  ],
};

const ProductMenuConfig: MenuConfig = {
  title: "Product",
  items: [
    {
      title: "Product",
      href: "/home/product",
    },
    {
      title: "Chrome Extension",
      href: "/home/chrome-extension",
    },
    {
      title: "Frames",
      href: "/home/frames",
    },
    {
      title: "Integrations",
      href: "/integrations",
    },
  ],
};

const BuildMenuConfig: MenuConfig = {
  title: "Build",
  items: [
    {
      title: "Get Started ",
      href: "https://uday.prossimatech.com/docs/intro",
      isExternal: true,
    },
    {
      title: "Guides & Tutorials",
      href: "https://uday.prossimatech.com/docs/use-cases",
      isExternal: true,
    },
    {
      title: "Academy",
      href: "/academy",
    },
  ],
};

const ExploreMenuConfig: MenuConfig = {
  title: "Explore",
  items: [
    {
      title: "Blog",
      href: "https://uday.prossimatech.com/blog",
      isExternal: true,
    },
    {
      title: "Online Events",
      href: "https://app.getcontrast.io/uday",
      isExternal: true,
    },
    {
      title: "Events",
      href: "https://lu.ma/uday",
      isExternal: true,
    },
    {
      title: "Customer Stories",
      href: "/customers",
    },
  ],
};

const ConnectMenuConfig: MenuConfig = {
  title: "Connect",
  items: [
    {
      title: "Slack Community",
      href: "https://uday-community.tightknit.community/join",
      isExternal: true,
    },

    {
      title: "Support",
      href: "/home/support",
      isExternal: false,
    },
    {
      title: "Become a Partner",
      href: "/home/partner",
    },
  ],
};

const ResourcesMenuConfig: MenuConfig = {
  title: "Resources",
  items: [
    {
      title: BuildMenuConfig.title,
    },
    BuildMenuConfig.items[0],
    BuildMenuConfig.items[1],
    BuildMenuConfig.items[2],
    {
      title: "",
    },
    {
      title: ExploreMenuConfig.title,
    },
    ExploreMenuConfig.items[0],
    ExploreMenuConfig.items[1],
    ExploreMenuConfig.items[2],
    ExploreMenuConfig.items[3],
    {
      title: ConnectMenuConfig.title,
    },
    ConnectMenuConfig.items[0],
    ConnectMenuConfig.items[1],
    ConnectMenuConfig.items[2],
    {
      title: "",
    },
  ],
};

interface DocsConfig {
  mainNav: NavItemWithChildren[];
  mobileNav: NavItemWithChildren[];
  footerNav: NavItemWithChildren[];
}

export const menuConfig: DocsConfig = {
  mainNav: [
    {
      title: ProductMenuConfig.title,
      rows: 2,
      items: ProductMenuConfig.items,
    },
    {
      title: SolutionsMenuConfig.title,
      rows: 7,
      items: SolutionsMenuConfig.items,
    },
    {
      title: ResourcesMenuConfig.title,
      rows: 5,
      items: ResourcesMenuConfig.items,
    },
    {
      title: "Security",
      href: "/home/security",
    },
    {
      title: "Pricing",
      href: "/home/pricing",
    },
  ],
  mobileNav: [
    {
      title: ProductMenuConfig.title,
      items: ProductMenuConfig.items,
    },
    {
      title: "Pricing",
      href: "/home/pricing",
    },
    {
      title: SolutionsMenuConfig.title,
      items: SolutionsMenuConfig.items,
    },
    {
      title: BuildMenuConfig.title,
      items: BuildMenuConfig.items,
    },
    {
      title: ExploreMenuConfig.title,
      items: ExploreMenuConfig.items,
    },
    {
      title: ConnectMenuConfig.title,
      items: ConnectMenuConfig.items,
    },
    {
      title: CareersMenuConfig.title,
      items: CareersMenuConfig.items,
    },
    {
      title: SocialMenuConfig.title,
      items: SocialMenuConfig.items,
    },
    {
      title: LegalMenuConfig.title,
      items: LegalMenuConfig.items,
    },
  ],
  footerNav: [
    {
      title: "Product",
      items: [
        {
          title: "Product",
          href: "/home/product",
        },
        {
          title: "Chrome Extension",
          href: "/home/chrome-extension",
        },
        {
          title: "Pricing",
          href: "/home/pricing",
        },
        {
          title: "Security",
          href: "/home/security",
        },
      ],
    },
    {
      title: DevelopersMenuConfig.title,
      items: DevelopersMenuConfig.items,
    },
    {
      title: "Company",
      items: [
        {
          title: "About Us",
          href: "/home/about",
        },
        {
          title: "Jobs",
          href: "/jobs",
          isExternal: true,
          tag: "We're hiring",
        },
        {
          title: "Brand resources",
          href: "/home/brand-resources",
        },
        {
          title: "Support",
          href: "/home/support",
        },
        {
          title: "Become a Partner",
          href: "/home/partner",
        },
      ],
    },
    {
      title: "Connect",
      items: [
        {
          title: "Slack Community",
          href: "https://uday-community.tightknit.community/join",
          isExternal: true,
        },
        {
          title: "X",
          href: "https://x.com/UdayHQ",
          isExternal: true,
        },
        {
          title: "LinkedIn",
          href: "https://www.linkedin.com/company/uday-tt/",
          isExternal: true,
        },
        {
          title: "YouTube",
          href: "https://www.youtube.com/@uday-tt",
          isExternal: true,
        },
      ],
    },
    {
      title: "Legal",
      items: [
        {
          title: "Terms & Policies",
          href: "/terms",
          isExternal: true,
        },
        {
          title: "Privacy Policy",
          href: "/home/platform-privacy",
          isExternal: false,
        },
        {
          title: "Trust Center",
          href: "https://trust.uday.com",
          isExternal: true,
        },
        {
          title: "Vulnerability Disclosure",
          href: "/home/vulnerability",
        },
      ],
    },
  ],
};

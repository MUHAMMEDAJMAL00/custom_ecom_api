"use strict";

// Home page sections each layout template renders (screen 21). Classic is MySkin's
// home page (keys from MySkin migration 20240127, with brand-neutral copy); Minimal is
// the short layout. A shop gets its template's sections when it is created and when
// it switches template; sections of the other template are kept, just not rendered.

const CLASSIC = [
  { section_key: "deals", name: "Limited Time Deals", title: "Limited Time Deals", cta_label: "View All", link_url: "#value" },
  { section_key: "packs", name: "Gift Packs", title: "Gift Packs", cta_label: "View All" },
  { section_key: "brands", name: "Big Brands", title: "Big Brands, Irresistible Prices" },
  { section_key: "hot_offers", name: "Hottest Offers", eyebrow: "This Season's", title: "Hottest Offers" },
  { section_key: "value", name: "Better Value", title: "More To Love, Better Value", subtitle: "Cards below are shown when set; otherwise the newest products are shown." },
  { section_key: "luxe", name: "Premium Picks", title: "Premium Picks", subtitle: "Hand-picked favourites" },
  { section_key: "perks", name: "Perks", title: "Perks" },
  { section_key: "stories", name: "Spotlight Stories", title: "Spotlight Stories" },
  { section_key: "trending", name: "Trending Banner", title: "Trending Now" },
  { section_key: "connect", name: "Connect With Us", title: "Connect With Us" },
];

const MINIMAL = [
  { section_key: "hero", name: "Hero", title: "Welcome", subtitle: "Discover our latest collection", cta_label: "Shop now", link_url: "/catalog/search" },
  { section_key: "featured", name: "Featured Products", title: "Featured" },
  { section_key: "categories", name: "Shop by Category", title: "Shop by Category" },
  { section_key: "newsletter", name: "Newsletter", title: "Stay in the loop", subtitle: "News and offers, no spam." },
];

const TEMPLATE_SECTIONS = { classic: CLASSIC, minimal: MINIMAL };

const sectionsFor = (template) =>
  (TEMPLATE_SECTIONS[template] || CLASSIC).map((s, i) => ({ ...s, sort_order: i + 1 }));

module.exports = { TEMPLATE_SECTIONS, sectionsFor };

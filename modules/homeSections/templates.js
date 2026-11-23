"use strict";

const { resolveLayout } = require("../../config/layouts");

// Home page sections each layout template renders (screen 21). Classic is MySkin's
// home page (brand-neutral copy); Minimal is the short layout; Electro is the
// electronics store layout; Fashion is the apparel/dresses store layout. A shop gets its
// template's sections when it is created and when it switches template; sections of the
// other templates are kept, just not rendered.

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
  { section_key: "offers", name: "Offer strips (under the hero)" },
  { section_key: "categories", name: "Shop By Category", title: "Shop By Category", cta_label: "View All" },
  { section_key: "newsletter", name: "Newsletter (footer)", subtitle: "Get the latest updates & offers. Subscribe to our newsletter.", cta_label: "Subscribe" },
  { section_key: "announcement", name: "Announcement bar", title: "Free Shipping on orders above ₹999", cta_label: "Track Order", link_url: "/my-orders" },
  { section_key: "footer", name: "Footer", subtitle: "Thoughtfully chosen products, delivered to your door." },
];

const MINIMAL = [
  { section_key: "hero", name: "Hero fallback", title: "Welcome", subtitle: "Discover our latest collection", cta_label: "Shop now", link_url: "/catalog/search" },
  { section_key: "featured", name: "Featured Products", title: "Featured" },
  { section_key: "categories", name: "Shop by Category", eyebrow: "The edit", title: "Shop by Category", cta_label: "All categories" },
  { section_key: "new_arrivals", name: "New Arrivals", eyebrow: "Just landed", title: "New Arrivals", cta_label: "View all" },
  { section_key: "deals", name: "Curated Picks", title: "Curated Picks", cta_label: "View All" },
  { section_key: "most_loved", name: "Most Loved", eyebrow: "Loved by you", title: "Most Loved", subtitle: "Top-rated favourites, refreshed with every new arrival", cta_label: "Shop all" },
  { section_key: "brands", name: "Our Brands", title: "Our brands" },
  { section_key: "perks", name: "Perks", title: "Why shop with us" },
  { section_key: "newsletter", name: "Newsletter", eyebrow: "The list", title: "Stay in the loop", subtitle: "News and offers, no spam.", cta_label: "Subscribe" },
  // Site-wide copy (every page): the bar above the header and the footer texts
  { section_key: "announcement", name: "Announcement bar", title: "Free shipping over ₹999  ·  Easy 7-day returns", cta_label: "Track order", link_url: "/my-orders" },
  { section_key: "footer", name: "Footer", eyebrow: "Considered essentials", subtitle: "Fewer, better things — chosen for the everyday and made to be kept.", highlight: "Mon–Sat, 10am – 7pm", cta_label: "Secure checkout · Easy 7-day returns" },
];

// Electro (electronics & electrical): reuses Classic section keys so the shop admin's
// Home Sections screen edits them the same way — deals = promo tiles beside the hero,
// perks = service strip, value = deal-of-the-day product row, hot_offers = wide promo
// band, brands = brand strip.
const ELECTRO = [
  { section_key: "deals", name: "Promo tiles", title: "Top Offers", cta_label: "Shop now" },
  { section_key: "perks", name: "Service strip", title: "Why shop with us" },
  { section_key: "value", name: "Deals of the day", title: "Deals of the Day", subtitle: "Limited-time prices on popular products", cta_label: "View all" },
  { section_key: "hot_offers", name: "Promo band", eyebrow: "Upgrade your home", title: "Smart Home Week", highlight: "Up to 40% OFF on smart devices", cta_label: "Shop smart home" },
  { section_key: "brands", name: "Top brands", title: "Shop by Brand", cta_label: "Shop now" },
  { section_key: "categories", name: "Shop by Category", title: "Shop by Category", cta_label: "All products" },
  { section_key: "category_rows", name: "Category product rows", title: "Category rows", cta_label: "View all" },
  { section_key: "hero", name: "Hero fallback", eyebrow: "New launches", title: "Smart tech for every home", subtitle: "Phones, appliances and accessories with genuine warranty.", cta_label: "Shop now", link_url: "/catalog" },
  { section_key: "newsletter", name: "Newsletter band (footer)", title: "Get deals in your inbox", subtitle: "New launches and price drops, no spam.", cta_label: "Subscribe" },
  { section_key: "announcement", name: "Announcement bar", title: "Free delivery on orders above ₹999", cta_label: "Track order", link_url: "/my-orders" },
  { section_key: "footer", name: "Footer", subtitle: "Electronics and electrical products with genuine warranty and fast delivery.", cta_label: "Cards · UPI · Net banking · Wallets" },
];

// Fashion (apparel & dresses): reuses Classic section keys, same reason as Electro —
// deals = new-arrival tiles beside the hero, perks = size & returns strip, value = style
// of the week product row, hot_offers = season sale promo band, brands = shop-by-label strip.
const FASHION = [
  { section_key: "deals", name: "New arrivals", title: "Just Dropped", cta_label: "Shop now" },
  { section_key: "perks", name: "Size & care strip", title: "Why shop with us" },
  { section_key: "categories", name: "Category strip", title: "Shop by Category", cta_label: "All products" },
  { section_key: "value", name: "Style of the week", title: "Style of the Week", subtitle: "Hand-picked looks, updated weekly", cta_label: "View all" },
  { section_key: "hot_offers", name: "Season sale band", eyebrow: "Limited time", title: "End of Season Sale", highlight: "Up to 50% OFF on dresses", cta_label: "Shop the sale" },
  { section_key: "brands", name: "Shop by label", title: "Shop by Label", cta_label: "All labels" },
  { section_key: "category_rows", name: "Shop the edit (tabs)", title: "Shop the edit", cta_label: "View all" },
  { section_key: "hero", name: "Hero fallback", eyebrow: "New season", title: "Dresses for every occasion", subtitle: "From everyday casuals to evening wear, curated for you.", cta_label: "Shop now", link_url: "/catalog" },
  { section_key: "newsletter", name: "Newsletter band (footer)", title: "Get style updates in your inbox", subtitle: "New arrivals and offers, no spam.", cta_label: "Subscribe" },
  { section_key: "announcement", name: "Announcement bar", title: "Free delivery on orders above ₹999", cta_label: "Track order", link_url: "/my-orders" },
  { section_key: "footer", name: "Footer", subtitle: "Dresses and apparel with easy returns and fast delivery.", cta_label: "Cards · UPI · Net banking · Wallets" },
];

// Home & Living: one section per block of the page, so every text, photo and product
// pick is managed in Website → Home Sections. Announcement, footer and newsletter are
// site-wide (every page) and reach the storefront through the bootstrap call.
const HOME_LIVING = [
  { section_key: "hero", name: "Hero fallback", eyebrow: "Home & Living", title: null, subtitle: null, highlight: "Explore all", cta_label: "Shop New Arrivals", link_url: "/catalog" },
  { section_key: "new_arrivals", name: "Our Newest In", eyebrow: "Just arrived", title: "Our Newest In", cta_label: "Shop now" },
  { section_key: "most_loved", name: "Bestsellers", eyebrow: "Most loved", title: "Shop Our Bestsellers", cta_label: "Add to cart" },
  { section_key: "looks", name: "Shop The Look", eyebrow: "Room inspiration", title: "Shop The Look", subtitle: "Every piece in this room, ready to take home. Tap a marker or choose below.", cta_label: "Explore all furniture", link_url: "/catalog" },
  { section_key: "categories", name: "Shop By Category", eyebrow: "Shop the edit", title: "Shop By Category", subtitle: "Every room, every detail — find your starting point.", cta_label: "All categories", link_url: "/catalog" },
  { section_key: "decor_band", name: "Décor band", eyebrow: "The décor edit", title: "Artful Decor |", highlight: "Chic Accessories", subtitle: "From bold statement pieces to subtle accents, our collection brings warmth and character to every corner of your home.", cta_label: "Explore Home Accessories" },
  { section_key: "consult", name: "Styling help", eyebrow: "Design services", title: "Need Help Styling Your Space?", subtitle: "Tell us about your room and we'll help you pick the right size, colour and finish.\nFrom compact flats to family homes, we'll help you make a space that feels like you.", cta_label: "Talk to our team" },
  { section_key: "gallery", name: "Get Inspired", eyebrow: "The journal", title: "Get Inspired", subtitle: "Timeless pieces, crafted for the way you live", cta_label: "Explore all", link_url: "/catalog" },
  { section_key: "newsletter", name: "Newsletter (footer)", eyebrow: "The newsletter", title: "Considered living, delivered quietly.", subtitle: "New collections, styling notes and private offers — no noise.", highlight: "No spam. Unsubscribe anytime.", cta_label: "Subscribe" },
  { section_key: "announcement", name: "Announcement bar", title: "Free delivery on orders above ₹999", cta_label: "Track order", link_url: "/my-orders" },
  { section_key: "footer", name: "Footer", eyebrow: "Furniture & décor for considered living", title: "Free delivery over ₹1,999", subtitle: "Timeless, thoughtfully crafted furniture and décor for every room.", highlight: "Mon–Sat, 10am – 7pm", cta_label: "Thoughtfully made · Delivered with care" },
];

// Defaults earlier versions of the layouts created. A row still equal to one of these
// was never edited, so it may take the current layout's copy.
const LEGACY_DEFAULTS = [
  { section_key: "deals", title: "Room Inspiration", cta_label: "View All" },
  { section_key: "deals", title: "Fresh Picks", cta_label: "View All" },
];

const TEMPLATE_SECTIONS = {
  classic: CLASSIC,
  minimal: MINIMAL,
  electro: ELECTRO,
  fashion: FASHION,
  default: CLASSIC,
  "home-living": HOME_LIVING,
  grocery: [
    { section_key: "hero", name: "Hero fallback", eyebrow: "Farm to doorstep", title: "Fresh groceries, delivered with care.", subtitle: "Fruits and vegetables sourced from local farms, delivered to your home in two hours.", cta_label: "Shop fresh", highlight: "Explore the market", link_url: "/catalog" },
    { section_key: "hero_badges", name: "Hero badges", title: "100%", subtitle: "farm fresh", highlight: "2-hour delivery" },
    { section_key: "trust", name: "Trust line (hero)", eyebrow: "4.8", title: "loved by local homes", subtitle: "Fresh stock every morning · No minimum order" },
    { section_key: "featured", name: "Today's pick", eyebrow: "Today's pick", title: "Today's Pick", subtitle: "A fresh favourite, picked daily", cta_label: "Shop now" },
    { section_key: "perks", name: "Service strip", title: "Why shop with us" },
    { section_key: "categories", name: "Fresh departments", eyebrow: "Shop the aisles", title: "Fresh departments", cta_label: "All categories", link_url: "/catalog" },
    { section_key: "deals", name: "Shop by department", eyebrow: "From the farm", title: "Shop by department", cta_label: "View all" },
    { section_key: "new_arrivals", name: "Fresh picks", eyebrow: "Picked today", title: "Fresh picks", cta_label: "View all" },
    { section_key: "newsletter", name: "Newsletter (footer)", title: "Stay in the loop", subtitle: "Seasonal produce, new arrivals and quiet offers.", cta_label: "Subscribe" },
    { section_key: "announcement", name: "Announcement bar", title: "Free delivery over ₹499", subtitle: "Farm-sourced produce · delivered in 2 hours", highlight: "Delivering to your door", cta_label: "Track order", link_url: "/my-orders" },
    { section_key: "footer", name: "Footer", eyebrow: "Fresh, every day", subtitle: "Farm-sourced produce and everyday essentials, delivered with care.", cta_label: "Free delivery over ₹499 · 2-hr delivery" },
  ],
};

// Optional sections every layout can show (they replace the old promotional layouts).
// Created switched off; the shop turns them on in Website → Home Sections. They render
// after the layout's own sections, in this order.
const ADDON_SECTIONS = [
  { section_key: "sale_banner", name: "Sale banner", eyebrow: "Mega Sale", title: "Big Sale. Bigger Savings.", highlight: "Up to 70% OFF", cta_label: "Shop the sale", link_url: "/catalog" },
  { section_key: "promo_banners", name: "Promo banner grid", title: "Offers for you", cta_label: "Shop now" },
  { section_key: "deal_countdown", name: "Deal of the day", title: "Deal of the Day", subtitle: "Today's best prices — ends at midnight", cta_label: "View all deals", link_url: "/catalog" },
  { section_key: "flash_sale", name: "Flash sale countdown", eyebrow: "Limited time offer", title: "Flash Sale", highlight: "Flat 50% OFF", subtitle: "Hurry, the offer ends tonight.", cta_label: "Shop now", link_url: "/catalog" },
  { section_key: "category_showcase", name: "Category showcase", title: "Shop by Category", subtitle: "Explore our top categories" },
  { section_key: "brand_showcase", name: "Brand showcase", title: "Top Brands Under One Roof", subtitle: "Shop the brands you love" },
].map((s) => ({ ...s, is_active: 0 }));
const ADDON_KEYS = ADDON_SECTIONS.map((s) => s.section_key);

/** The layout's own sections, then the optional sections. */
const sectionsFor = (template) => {
  const own = TEMPLATE_SECTIONS[resolveLayout(template)] || CLASSIC;
  return [...own, ...ADDON_SECTIONS].map((s, i) => ({ ...s, sort_order: i + 1 }));
};

module.exports = { TEMPLATE_SECTIONS, ADDON_SECTIONS, ADDON_KEYS, LEGACY_DEFAULTS, sectionsFor };

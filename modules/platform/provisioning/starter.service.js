"use strict";

const { Category, Banner } = require("../../../database/index");
const settingsService = require("../../settings/settings.service");
const { ensureTemplateSections } = require("../../homeSections/homeSections.service");

// Starter content for a new shop (task1.md §11 step 11): the template's home
// sections, one category, one hero banner, and legal page text. Safe to run again:
// it only adds what is missing and never overwrites the shop's own edits.

const STARTER_CATEGORY = { name: "New Arrivals", slug: "new-arrivals", sort_order: 1 };

function legalPages(shopName, email) {
  const contact = email ? ` Contact us at ${email}.` : "";
  return {
    about: { title: "About us", body: `${shopName} is an online shop. Tell your customers your story here.${contact}` },
    terms: { title: "Terms and conditions", body: `These terms apply to every purchase from ${shopName}. Replace this text with your own terms.` },
    privacy: { title: "Privacy policy", body: `${shopName} uses your details only to process your orders.${contact} Replace this text with your own policy.` },
    refund: { title: "Refund policy", body: `Returns and refunds at ${shopName}. Replace this text with your own policy.${contact}` },
  };
}

/**
 * Every info page the storefront footers link to, with starter text. A shop's own saved
 * page always wins; these only fill pages the shop has not written yet, so a footer link
 * never ends on "page not found".
 */
function defaultPages(shopName, email, phone) {
  const reach = [email && `email ${email}`, phone && `call ${phone}`].filter(Boolean).join(" or ");
  return {
    ...legalPages(shopName, email),
    contact: { title: "Contact us", body: `Questions about an order or a product? ${reach ? `Please ${reach}.` : "Please get in touch."} We reply within one working day.` },
    shipping: { title: "Shipping & delivery", body: `${shopName} ships across the country. Delivery times and charges are shown at checkout. Replace this text with your own shipping policy.` },
    returns: { title: "Returns & refunds", body: `Changed your mind? Returns at ${shopName} are easy. Replace this text with your own returns policy.${email ? ` Contact us at ${email}.` : ""}` },
  };
}

async function seedStarterContent(tenant) {
  await ensureTemplateSections(tenant.id, tenant.layout_template);

  const [category] = await Category.findOrCreate({
    where: { tenant_id: tenant.id, slug: STARTER_CATEGORY.slug },
    defaults: { ...STARTER_CATEGORY, tenant_id: tenant.id },
  });

  if (!(await Banner.count({ where: { tenant_id: tenant.id } }))) {
    await Banner.create({
      tenant_id: tenant.id,
      placement: "home_hero",
      eyebrow: "Welcome",
      title: `Welcome to ${tenant.name}`,
      text: "Fresh picks, every week.",
      cta_label: "Shop now",
      category_id: category.id,
      sort_order: 1,
    });
  }

  const legal = await settingsService.getSetting(tenant.id, "legal");
  if (!Object.keys(legal).length) await settingsService.putSetting(tenant.id, "legal", legalPages(tenant.name, tenant.email));
}

module.exports = { seedStarterContent, defaultPages };

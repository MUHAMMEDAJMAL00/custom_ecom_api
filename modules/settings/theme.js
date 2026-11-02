"use strict";

// Storefront look (colours, page/header background, button shape/style). Copied from
// MySkin modules/homeSections/theme.js; stored per tenant in tenant_settings.theme
// instead of one global app_config row.

const Joi = require("joi");

const hex = Joi.string().trim().pattern(/^#[0-9a-fA-F]{6}$/)
  .messages({ "string.pattern.base": "Colours must look like #c8102e" });

const DEFAULT_THEME = {
  primary: "#c8102e", // buttons, links, prices, badges
  primary_dark: "#8b0a1e", // hover, gradient end, headings on banners
  tint: "#f9e4e7", // soft fills (active menu items, chips)
  soft: "#fdf4f5", // lightest background tint
  background: "#ffffff", // page background
  text: "#2a1a20", // main text
  header: "#ffffff", // header bar background
  footer: "#1b1d24", // footer background
  button_shape: "pill", // pill | rounded | square
  button_style: "gradient", // gradient | solid | outline
};

const schema = Joi.object({
  primary: hex.required(),
  primary_dark: hex.required(),
  tint: hex.required(),
  soft: hex.required(),
  background: hex.required(),
  text: hex.required(),
  header: hex.required(),
  footer: hex.required(),
  button_shape: Joi.string().valid("pill", "rounded", "square").required(),
  button_style: Joi.string().valid("gradient", "solid", "outline").required(),
});

module.exports = { DEFAULT_THEME, schema };

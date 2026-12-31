// Employee Schedule Maker: the site's own Waffo (Pancake) payment layer.
// Preview charges with the test keys (PAYMENT_TEST_*), production with the live
// keys (PAYMENT_*). The environment — never a sniffed key prefix — picks the pair,
// so production can only ever charge with live credentials once the owner binds
// them. While the keys are not bound, selling stays off everywhere.
import { WaffoPancake, verifyWebhook } from "@waffo/pancake-ts";

const PLAN_PRODUCT_VARS = {
  pro: "WAFFO_PRODUCT_PRO",
  "pro-annual": "WAFFO_PRODUCT_PRO_ANNUAL",
};

// Resolve the Waffo bindings this Worker runs with. keysBound gates every paid
// action: /api/pay/status, /api/pay/plan (selling), checkout and portal.
export function resolveWaffo(env) {
  const isProduction = env.SHIPSITE_ENVIRONMENT === "production";
  const merchantId = isProduction ? env.PAYMENT_MERCHANT_ID : env.PAYMENT_TEST_MERCHANT_ID;
  const privateKey = isProduction ? env.PAYMENT_PRIVATE_KEY : env.PAYMENT_TEST_PRIVATE_KEY;
  const storeId = env.WAFFO_STORE_ID || "";
  const products = {
    pro: env[PLAN_PRODUCT_VARS.pro] || "",
    "pro-annual": env[PLAN_PRODUCT_VARS["pro-annual"]] || "",
  };
  return {
    environment: isProduction ? "production" : "preview",
    // The mode is read from the key pair the checkout charges with.
    mode: isProduction ? "live" : "test",
    merchantId,
    privateKey,
    storeId,
    products,
    project: env.SHIPSITE_PROJECT_ID || "",
    keysBound: Boolean(merchantId && privateKey && storeId),
  };
}

export function productForTier(waffo, tier) {
  const varName = PLAN_PRODUCT_VARS[tier];
  const productId = varName ? waffo.products[tier] : "";
  return { varName: varName || "", productId };
}

export function createWaffoClient(waffo) {
  if (!waffo.keysBound) {
    throw new Error("waffo_keys_not_bound");
  }
  return new WaffoPancake({
    merchantId: waffo.merchantId,
    privateKey: waffo.privateKey,
    environment: waffo.mode === "live" ? "prod" : "test",
  });
}

// Verify the signed webhook. This runs BEFORE any key, payload or database
// check: a missing or invalid signature is a hard 400 to the provider, never a
// 503. Returns the parsed event, or null when the signature does not verify.
export function verifyWaffoWebhook(rawBody, signatureHeader) {
  if (typeof rawBody !== "string" || !rawBody || !signatureHeader) {
    return null;
  }
  try {
    const event = verifyWebhook(rawBody, signatureHeader);
    return event && typeof event === "object" ? event : null;
  } catch (err) {
    console.warn("waffo_webhook_signature_invalid", err && err.message);
    return null;
  }
}

// Our unique merchant reference, persisted on the order before the buyer is
// redirected and sent to Waffo as orderMerchantExternalId, so the signed
// webhook and the hosted-session lookup can always be joined back to this
// exact order without trusting metadata survival or a success URL.
export function generateMerchantReference() {
  const random = crypto.randomUUID().replace(/-/g, "");
  return `esm_${Date.now().toString(36)}_${random.slice(0, 24)}`;
}

import { verifierConnexion } from "./wacrm.ts";

const envFor = (values: Record<string, string>) => (name: string) => values[name] ?? "";

Deno.test("WhatsApp diagnostic confirms Meta token and phone number without sending", async () => {
  let requestUrl = "";
  let authorization = "";
  const result = await verifierConnexion(envFor({
    WHATSAPP_TOKEN: "secret-token-value",
    WHATSAPP_PHONE_NUMBER_ID: "1234567890",
    WHATSAPP_GRAPH_VERSION: "v27.0",
  }), async (input, init) => {
    requestUrl = String(input);
    authorization = new Headers(init?.headers).get("authorization") ?? "";
    return new Response(JSON.stringify({
      id: "1234567890",
      display_phone_number: "+2250700000000",
      verified_name: "SANIX AFRICA",
      quality_rating: "GREEN",
    }), { status: 200, headers: { "content-type": "application/json" } });
  });
  if (!result.valid || result.http_status !== 200) throw new Error("A valid token should be confirmed");
  if (!requestUrl.includes("/v27.0/1234567890?fields=")) throw new Error("The read-only phone-number endpoint should be used");
  if (authorization !== "Bearer secret-token-value") throw new Error("The token must be sent only in the Authorization header");
  if (JSON.stringify(result).includes("secret-token-value")) throw new Error("The token must never be returned");
});

Deno.test("WhatsApp diagnostic reports invalid tokens without exposing credentials", async () => {
  const result = await verifierConnexion(envFor({
    WHATSAPP_TOKEN: "secret-token-value",
    WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  }), async () => new Response(JSON.stringify({
    error: { message: "Invalid OAuth access token", code: 190, error_subcode: 463 },
  }), { status: 401, headers: { "content-type": "application/json" } }));
  if (result.valid || result.http_status !== 401 || result.error_code !== 190 || result.error_subcode !== 463) {
    throw new Error("The Meta authentication error should be reported accurately");
  }
  if (JSON.stringify(result).includes("secret-token-value")) throw new Error("The token must never be returned");
});

Deno.test("WhatsApp diagnostic does not call Meta when required secrets are missing", async () => {
  let called = false;
  const result = await verifierConnexion(envFor({}), async () => {
    called = true;
    return new Response("unexpected", { status: 200 });
  });
  if (called || result.configured || result.valid || !result.missing?.includes("WHATSAPP_TOKEN")) {
    throw new Error("Missing secrets must be reported without making a network request");
  }
});
